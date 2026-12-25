// test/e2e/eng_ext_backend.mjs —— 工程部門第二批（報修派工＋廠商）前端用的「假後端」（2026-12-26，工作包 2C）。
// 為什麼是假的：真後端（2A 共用、2B 廠商＋報修）由別的工程師同時在做，前端先照規格 5.7 的回傳形狀與 3.1／3.2 的狀態機、擋點、錯誤碼做一個放在記憶體裡的版本。
// 2I（對接包）之後：① buildFake 的回傳形狀已逐項對照真後端（EngExt／EngVendor／EngRepair.gs；test/eng-repair-wire.test.mjs 第 10 節每次都拿同一串呼叫打真假兩邊、比鍵的結構，漂移就會紅），
//   留給單元測試用（它能調時鐘、功能開關、檔案種類）；② 直接執行（e2e 用）改成跑「真的」Eng*.gs——第一批的測試後端 eng_backend.mjs 的世界本來就把第二批的 .gs 一起載進來，這裡不再攔截任何 action。
// 兩種用法：
//   ① 單元測試 import { buildFake }：fake.dispatch(action, payload, who) 回後端的 JSON；ctxOf(who) 給 ext-api 當 ctx.api（跟平台 api.call 一樣的整理）。
//   ② 直接執行 node test/e2e/eng_ext_backend.mjs：包住第一批的測試後端（eng_backend.mjs，真的 Eng*.gs＋登入與權限）；第二批的 action 也走真的 .gs，檔案讀回走 eng_backend 的記憶體檔案庫。
//      只聽 127.0.0.1（PORT 預設 8856）；全部假資料。POST /__test/today {date} 調假時鐘、POST /__ext/state {features:{repair:{live:true}}} 改功能開關（真後端：live:true 會呼叫 engExtGoLive，要先清掉測試資料）。
// who：'admin'（管，perms *）｜'eng1'、'eng2'（工，platform.eng-edit）｜'ops'（營）｜'fin'（財）｜'plain'（沒權限）。營、財、無權限第二批一律 forbidden（D1）。
'use strict';

import http from 'node:http';
import { pathToFileURL } from 'node:url';

const STATES = ['wait', 'sent', 'doing', 'check', 'closed'];
const NAME = { wait: '待處理', sent: '已派廠商', doing: '廠商處理中', check: '完工待確認', closed: '結案', void: '已作廢' };
const BACK = { sent: 'wait', doing: 'sent', check: 'doing' };
const DATE_COL = { sent: 'sent_on', doing: 'doing_on', check: 'check_on', closed: 'closed_on' };
const DEMO_SKILLS = [['s01', '水電'], ['s02', '空調'], ['s03', '冷凍冷藏'], ['s04', '排煙'], ['s05', '瓦斯'], ['s06', '消防'], ['s07', '濾水'], ['s08', '木作'], ['s09', '油漆'], ['s10', '泥作'], ['s11', '招牌'], ['s12', '設備'], ['s13', '其他']];
const WHO_NAME = { admin: '示範管理者', eng1: '示範工程師甲', eng2: '示範工程師乙' };

export const EXT_ACTIONS = ['engExtMe', 'engExtAlerts', 'engExtSetup', 'engExtGoLive', 'engExtPurge', 'engExtSettingSave',
  'engVendorList', 'engVendorGet', 'engVendorSave', 'engVendorOff', 'engVendorQuoteAdd', 'engVendorQuoteVoid',
  'engRepairList', 'engRepairGet', 'engRepairCreate', 'engRepairSave', 'engRepairStep', 'engRepairBack', 'engRepairNote', 'engRepairVoid'];

const fail = (error, message, extra) => Object.assign({ ok: false, error, message }, extra || {});
const ok = (data) => ({ ok: true, data });
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const b36 = (n) => Math.floor(Math.random() * 36 ** n).toString(36).toUpperCase().padStart(n, '0');

/**
 * 建一個假後端。opts：
 *  today()：台灣今天（YYYY-MM-DD）；now()：ISO 時間；features：{ repair:{inited,live,liveAt} }；
 *  kindOf(fileId)：檔號 → 'photo'｜'video'｜'doc'（預設都是照片）；sites：門市清單；people：{ who: '顯示名稱' }
 */
export function buildFake(opts) {
  const o = Object.assign({ today: () => '2027-01-12', now: () => new Date().toISOString(), kindOf: () => 'photo' }, opts || {});
  const S = {
    features: { repair: { inited: true, live: false, liveAt: '' }, fee: { inited: false, live: false, liveAt: '' }, equip: { inited: false, live: false, liveAt: '' } },
    skills: DEMO_SKILLS.map(([code, name]) => ({ code, name, off: false })),
    settings: { repair_slow_days: '7', fee_due_days: '15', equip_remind_days: '14' },
    settingsAt: { skills: 'v1', repair_slow_days: 'v1', fee_due_days: '', equip_cats: '', equip_remind_days: '' },
    vendors: [], repairs: [], events: [], bound: {}, purgeBatch: 0,
    sites: o.sites || [
      { site: 'U:demo-zb', name: '示範竹北店', brand: '小辛辣', kind: 'store' },
      { site: 'U:demo-xz', name: '示範新竹店', brand: '小辛辣', kind: 'store' },
      { site: 'P:EP-MJ3K2A-7Q4X', name: '示範新豐店', brand: '墨竹亭', kind: 'project', projKind: '加盟店' }
    ],
    seq: 0
  };
  if (o.features) for (const k of Object.keys(o.features)) Object.assign(S.features[k], o.features[k]);
  const nameOf = (who) => (o.people && o.people[who]) || WHO_NAME[who] || who;
  const nid = (p) => `${p}-${b36(6)}-${b36(4)}`;

  /* ── 進門：3.0 ── */
  function enter(who, feat) {
    if (!who) return fail('unauthorized', '登入過期了，請重新登入');
    if (who !== 'admin' && who !== 'eng1' && who !== 'eng2') return fail('forbidden', '這個操作只有工程部可以做');
    const f = S.features[feat];
    if (!f.inited) return fail('not_inited', '報修派工還沒初始化，請系統管理者先打開一次');
    if (who !== 'admin' && !f.live) return fail('not_open', '這個功能還在由系統管理者試用，開放後就能用');
    return null;
  }
  const test = () => !S.features.repair.live;
  const stamp = (x, who) => Object.assign(x, { test: test(), state: x.state, ver: 1, created_by: nameOf(who), created_at: o.now(), updated_by: nameOf(who), updated_at: o.now(), purged: '' });
  const bump = (x, who) => { x.ver += 1; x.updated_by = nameOf(who); x.updated_at = o.now(); };
  const siteName = (site) => { const s = S.sites.find((x) => x.site === site); return s ? s.name : '（已作廢的專案）'; };
  const vendorById = (id) => S.vendors.find((v) => v.id === id);
  const live = () => S.repairs.filter((r) => !r.purged);

  /* ── 廠商統計：4.4 ── */
  function stats(vid) {
    const rs = live().filter((r) => r.state !== 'void');
    const ev = (r) => S.events.filter((e) => e.type === 'repair_step' && e.parent_id === r.id && e.state === 'active');
    const sentTo = rs.filter((r) => ev(r).some((e) => e.to_state === 'sent' && e.vendor_id === vid));
    const days = [];
    rs.filter((r) => r.state === 'closed' && r.vendor_id === vid).forEach((r) => {
      const e = ev(r);
      // 起算＝最後一筆「待處理→已派廠商」（退回已派廠商那筆不算）；終點＝最後一筆 to=check；算出來小於 0 的不計
      const lastSent = e.filter((x) => x.from_state === 'wait' && x.to_state === 'sent').pop();
      const lastCheck = e.filter((x) => x.to_state === 'check').pop();
      if (lastSent && lastCheck) { const d = dayDiff(lastSent.on, lastCheck.on); if (d >= 0) days.push(d); }
    });
    const sentOns = sentTo.map((r) => r.sent_on).filter(Boolean).sort();
    return {
      dispatchN: sentTo.length, doneN: days.length, avgDays: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null,
      openN: rs.filter((r) => ['sent', 'doing', 'check'].includes(r.state) && r.vendor_id === vid).length, lastSentOn: sentOns.pop() || ''
    };
  }
  /** 清單一列（沒有 offReason）；資料卡的 vendor 才多 offReason（vendorFull） */
  const vendorView = (v) => ({
    id: v.id, name: v.name, contact: v.contact, phone: v.phone, skills: (v.skills || []).map((c) => ({ code: c, name: (S.skills.find((s) => s.code === c) || {}).name || c })),
    state: v.state, note: v.note, ver: v.ver, stats: stats(v.id)
  });
  const vendorFull = (v) => Object.assign(vendorView(v), { offReason: v.off_reason || '' });
  const quoteView = (x) => {
    const i = String(x.text).indexOf('\n');
    return { id: x.id, on: x.on, title: i === -1 ? x.text : x.text.slice(0, i), note: i === -1 ? '' : x.text.slice(i + 1), amount: x.amount, files: (x.files || []).map(fileView), repairId: x.ref_id || '', state: x.state, voidReason: x.void_reason || '', ver: x.ver };
  };
  /** 廠商資料卡整包（engVendorGet 的 data；寫入成功與 conflict 的 current 也是它） */
  const vendorBundle = (v) => {
    const quotes = S.events.filter((x) => x.type === 'vendor_quote' && x.parent_id === v.id && x.state === 'active' && !x.purged).map(quoteView).reverse();
    const repairs = live().filter((r) => r.state !== 'void' && S.events.some((x) => x.type === 'repair_step' && x.parent_id === r.id && x.vendor_id === v.id && x.to_state === 'sent'))
      .slice(-50).reverse().map((r) => ({ id: r.id, store: siteName(r.site), title: r.title, state: r.state, sentOn: r.sent_on, checkOn: r.check_on, days: r.state === 'closed' && r.sent_on && r.check_on ? dayDiff(r.sent_on, r.check_on) : null }));
    return { id: v.id, ver: v.ver, vendor: vendorFull(v), quotes, repairs };
  };

  /* ── 報修單的樣子 ── */
  const stationsOf = (r) => {
    const steps = S.events.filter((e) => e.type === 'repair_step' && e.parent_id === r.id && e.state === 'active');
    return STATES.map((k) => {
      if (k === 'wait') return { key: k, name: NAME[k], on: r.reported_on, at: r.created_at, by: r.created_by };
      const col = r[DATE_COL[k]];
      const last = steps.filter((e) => e.to_state === k).pop();
      return { key: k, name: NAME[k], on: col || '', at: col && last ? last.created_at : '', by: col && last ? last.created_by : '' };
    });
  };
  /** 檔案一律是物件 {id, kind, type, bytes}；type 值域 pdf／doc／photo／video（doc 且不是圖檔＝pdf；id 含 JPG／PNG 的文件＝doc） */
  const fileView = (id) => { const kind = o.kindOf(id); return { id, kind, type: kind === 'doc' ? (/JPG|PNG/i.test(id) ? 'doc' : 'pdf') : kind, bytes: 150000 }; };
  const GONE = '（找不到這家廠商）';
  function repairView(r) {
    const stepDate = r.state === 'wait' ? r.reported_on : r[DATE_COL[r.state]] || r.reported_on;
    const v = vendorById(r.vendor_id);
    const isOpen = ['wait', 'sent', 'doing', 'check'].includes(r.state);
    const sk = S.skills.find((x) => x.code === r.skill);
    return {
      id: r.id, site: r.site, store: siteName(r.site), title: r.title, detail: r.detail, skill: r.skill, urgent: r.urgent, state: r.state, stateName: NAME[r.state],
      reportedOn: r.reported_on, reporter: r.reporter, ageDays: Math.max(0, dayDiff(r.reported_on, r.state === 'closed' && r.closed_on ? r.closed_on : o.today())), stepOn: stepDate, stepDays: isOpen && stepDate ? Math.max(0, dayDiff(stepDate, o.today())) : null,
      vendor: r.vendor_id ? { id: r.vendor_id, name: v && !v.purged ? v.name : GONE } : null, photoN: (r.photos || []).length, photos: (r.photos || []).map(fileView), equip: null, voidReason: r.void_reason || '', ver: r.ver,
      skillName: sk ? sk.name : r.skill, vendorId: r.vendor_id || '', sentOn: r.sent_on || '', doingOn: r.doing_on || '', checkOn: r.check_on || '', closedOn: r.closed_on || '',
      createdBy: r.created_by, createdAt: r.created_at
    };
  }
  function repairGet(r) {
    const v = vendorById(r.vendor_id);
    const tl = S.events.filter((e) => ['repair_step', 'repair_note'].includes(e.type) && e.parent_id === r.id && e.state === 'active' && !e.purged)
      .map((e) => { const ev = vendorById(e.vendor_id); return { id: e.id, type: e.type, on: e.on, at: e.created_at, by: e.created_by, from: e.from_state, to: e.to_state, fromName: NAME[e.from_state] || '', toName: NAME[e.to_state] || '', vendorId: e.vendor_id || '', vendor: e.vendor_id ? (ev && !ev.purged ? ev.name : GONE) : '', text: e.text, files: (e.files || []).map(fileView), skip: !!e.skip }; })
      .reverse();
    return {
      id: r.id, ver: r.ver, repair: repairView(r), stations: stationsOf(r), timeline: tl,
      vendor: v && !v.purged ? { id: v.id, name: v.name, contact: v.contact, phone: v.phone, state: v.state } : (r.vendor_id ? { id: r.vendor_id, name: GONE, contact: '', phone: '', state: 'gone' } : null), docsLink: { view: 'stores', params: { id: r.site } }
    };
  }
  const row = (r) => { const x = repairView(r); ['photos', 'detail', 'reporter', 'voidReason', 'equip', 'skillName', 'vendorId', 'sentOn', 'doingOn', 'checkOn', 'closedOn', 'createdBy', 'createdAt'].forEach((k) => { delete x[k]; }); return x; };

  /* ── 檔案：照片 ≥1、每個檔不能已被綁走 ── */
  function takeFiles(ids, who, bindType, bindId, o2) {
    const list = Array.isArray(ids) ? ids : [];
    const kinds = list.map((id) => o.kindOf(id));
    if (o2 && o2.needPhoto && !kinds.includes('photo')) return fail('need_photo', '要至少附一張照片', { field: 'photos' });
    if (list.length > 12) return fail('file_invalid', '檔案太多了，最多 12 個', { field: 'photos' });
    for (const id of list) if (S.bound[id] && S.bound[id] !== bindId) return fail('file_invalid', '有檔案已經被用掉了，請重新上傳', { field: 'photos' });
    return { list, commit: () => list.forEach((id) => { S.bound[id] = bindId; void bindType; }) };
  }

  /* ── action ── */
  const H = {};
  H.engExtMe = (p, who) => {
    const e = who === 'admin' || who === 'eng1' || who === 'eng2' ? null : fail('forbidden', '這個操作只有工程部可以做');
    if (e) return e;
    const isAdmin = who === 'admin';
    const feats = {};
    for (const k of Object.keys(S.features)) { const f = S.features[k]; feats[k] = { inited: f.inited, live: f.live, liveAt: f.liveAt, open: isAdmin || f.live }; }
    return ok({
      today: o.today(), isAdmin, features: feats, sites: S.sites, skills: S.skills, equipCats: [],
      settings: { repairSlowDays: Number(S.settings.repair_slow_days), feeDueDays: Number(S.settings.fee_due_days), equipRemindDays: Number(S.settings.equip_remind_days) },
      settingsAt: Object.assign({}, S.settingsAt), limits: { partBytes: 184320, photoMax: 184320, docMax: 20971520, videoMax: 20971520 }
    });
  };
  H.engExtSetup = (p, who) => {
    if (who !== 'admin') return fail('forbidden', '這個操作只有系統管理者可以做');
    if (p.feature !== 'repair' && p.feature !== 'fee' && p.feature !== 'equip') return fail('bad_request', '功能名稱不對', { field: 'feature' });
    S.features[p.feature].inited = true;
    return ok({ feature: p.feature, created: ['eng_vendors', 'eng_repairs', 'eng_events'], seeded: ['skills'] });
  };
  H.engExtAlerts = (p, who) => {
    const e = enter(who, 'repair');
    if (e && e.error !== 'not_open' && e.error !== 'not_inited') return e;
    if (e) return ok({});
    const slow = Number(S.settings.repair_slow_days);
    const items = [];
    live().forEach((r) => {
      const name = siteName(r.site);
      const day = Math.max(1, dayDiff(r.reported_on, o.today()));
      if (r.state === 'wait') items.push({ level: r.urgent === '1' ? 'error' : 'warn', when: 'today', text: `${name}：${r.title} 還沒派廠商（第 ${day} 天）`, sub: `${r.urgent === '1' ? '影響營業・' : ''}${Number(r.reported_on.slice(5, 7))}/${Number(r.reported_on.slice(8))} 報修`, view: 'tickets', params: { id: r.id } });
      if ((r.state === 'sent' || r.state === 'doing') && dayDiff(r.sent_on, o.today()) > slow) items.push({ level: 'warn', when: 'today', text: `${name}：${r.title} 派給${(vendorById(r.vendor_id) || {}).name || ''} ${dayDiff(r.sent_on, o.today())} 天還沒修好`, sub: '派出後超過提醒天數', view: 'tickets', params: { id: r.id } });
      if (r.state === 'check') items.push({ level: 'warn', when: 'today', text: `${name}：${r.title} 等你確認`, sub: '廠商說修好了', view: 'tickets', params: { id: r.id } });
    });
    return ok({ repair: { badge: items.length, items } });
  };
  H.engExtGoLive = (p, who) => {
    if (who !== 'admin') return fail('forbidden', '這個操作只有系統管理者可以做');
    const f = S.features[p.feature];
    if (!f) return fail('bad_request', '功能名稱不對');
    if (p.confirm !== '開始正式使用') return fail('bad_request', '要輸入確認字樣', { field: 'confirm' });
    if (f.live) return ok({ feature: p.feature, live: true, liveAt: f.liveAt, already: true });
    const left = { eng_vendors: S.vendors.filter((v) => v.test && !v.purged).length, eng_repairs: S.repairs.filter((r) => r.test && !r.purged).length, eng_events: S.events.filter((e) => e.test && !e.purged).length };
    Object.keys(left).forEach((k) => { if (!left[k]) delete left[k]; });
    if (Object.keys(left).length) return fail('test_rows_left', '還有測試資料沒清掉', { tables: left });
    f.live = true; f.liveAt = o.today();
    return ok({ feature: p.feature, live: true, liveAt: f.liveAt });
  };
  H.engExtPurge = (p, who) => {
    if (who !== 'admin') return fail('forbidden', '這個操作只有系統管理者可以做');
    if (S.features[p.feature] && S.features[p.feature].live) return fail('already_live', '已經開始正式使用了');
    if (p.undo_batch) {
      const n = { eng_vendors: 0, eng_repairs: 0, eng_events: 0 };
      [['eng_vendors', S.vendors], ['eng_repairs', S.repairs], ['eng_events', S.events]].forEach(([k, arr]) => arr.forEach((x) => { if (x.purged === p.undo_batch) { x.purged = ''; n[k] += 1; } }));
      return ok({ feature: p.feature, restored: n });
    }
    if (p.confirm !== '清除測試資料') return fail('bad_request', '要輸入確認字樣', { field: 'confirm' });
    S.purgeBatch += 1;
    const batch = `FB-${S.purgeBatch}`;
    const n = { eng_vendors: 0, eng_repairs: 0, eng_events: 0 };
    [['eng_vendors', S.vendors], ['eng_repairs', S.repairs], ['eng_events', S.events]].forEach(([k, arr]) => arr.forEach((x) => { if (x.test && !x.purged) { x.purged = batch; n[k] += 1; } }));
    return ok({ feature: p.feature, batch, purged: n });
  };
  H.engExtSettingSave = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    if (!['skills', 'repair_slow_days'].includes(p.key)) return fail('bad_request', '這個設定不能改', { field: 'key' });
    if (p.expected_at !== undefined && p.expected_at !== '' && p.expected_at !== S.settingsAt[p.key]) return fail('conflict', '剛被別人改過，已更新成最新的');
    if (p.key === 'repair_slow_days') {
      const n = Number(p.value);
      if (!Number.isInteger(n) || n < 1 || n > 60) return fail('bad_request', '幾天要填 1～60 的整數', { field: 'value' });
      S.settings.repair_slow_days = String(n);
    } else {
      const list = Array.isArray(p.value) ? p.value : [];
      const next = list.map((x) => {
        const cur = x.code ? S.skills.find((s) => s.code === x.code) : null;
        return { code: cur ? cur.code : `s${String(S.skills.length + 1).padStart(2, '0')}`, name: String(x.name || '').trim(), off: !!x.off };
      });
      if (next.some((x) => !x.name)) return fail('bad_request', '類別的名稱不能空白');
      // 不可刪：舊的一定還在
      S.skills.forEach((s) => { if (!next.some((x) => x.code === s.code)) next.push(Object.assign({}, s)); });
      S.skills = next;
    }
    S.settingsAt[p.key] = `v${Date.now()}${++S.seq}`;
    return ok({ key: p.key, value: p.value, updatedAt: S.settingsAt[p.key] });
  };

  /* 廠商 */
  H.engVendorList = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    let rows = S.vendors.filter((v) => !v.purged && (p.include_off || v.state === 'active'));
    if (p.skill) rows = rows.filter((v) => (v.skills || []).includes(p.skill));
    rows = rows.slice().sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name) : a.state === 'active' ? -1 : 1));
    return ok({ rows: rows.map(vendorView) });
  };
  H.engVendorGet = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const v = vendorById(p.id);
    if (!v || v.purged) return fail('not_found', '找不到這家廠商，或它已被清除');
    return ok(vendorBundle(v));
  };
  H.engVendorSave = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const name = String(p.name || '').trim();
    if (!name || name.length > 40) return fail('bad_request', '廠商名稱要 1～40 個字', { field: 'name' });
    const skills = Array.isArray(p.skills) ? p.skills : [];
    if (skills.some((c) => !S.skills.some((s) => s.code === c))) return fail('bad_request', '專長類別不對', { field: 'skills' });
    const dup = S.vendors.find((v) => !v.purged && v.id !== p.id && v.name.replace(/\s/g, '').toLowerCase() === name.replace(/\s/g, '').toLowerCase());
    if (dup) return fail('dup_name', '已經有同名的廠商', { field: 'name' });
    let v = vendorById(p.id);
    if (!v) {
      v = stamp({ id: p.id, name, contact: p.contact || '', phone: p.phone || '', skills, note: p.note || '', off_reason: '', state: 'active' }, who);
      S.vendors.push(v);
      return ok(vendorBundle(v));
    }
    if (p.ver === undefined && v.created_by === nameOf(who)) return ok(Object.assign(vendorBundle(v), { dup: true }));   // 新增的重送（斷線重按）
    if (p.req_id && v.req_id === p.req_id) return ok(Object.assign(vendorBundle(v), { dup: true }));
    if (p.ver !== v.ver) return fail('conflict', '剛被別人改過，已更新成最新的', { current: vendorBundle(v) });
    Object.assign(v, { name, contact: p.contact || '', phone: p.phone || '', skills, note: p.note || '', req_id: p.req_id });
    bump(v, who);
    return ok(vendorBundle(v));
  };
  H.engVendorOff = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const v = vendorById(p.id);
    if (!v) return fail('not_found', '找不到這家廠商');
    if (p.ver !== v.ver) return fail('conflict', '剛被別人改過，已更新成最新的', { current: vendorBundle(v) });
    if (p.off ? v.state !== 'active' : v.state !== 'off') return fail('bad_state', p.off ? '這家廠商已經停用了' : '這家廠商沒有停用');
    v.state = p.off ? 'off' : 'active'; v.off_reason = p.off ? p.reason || '' : '';
    bump(v, who);
    return ok(vendorBundle(v));
  };
  H.engVendorQuoteAdd = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const dup = S.events.find((x) => x.id === p.id);
    const v = vendorById(p.vendor_id);
    if (!v) return fail('not_found', '找不到這家廠商，或它已被清除');
    if (dup) return ok(Object.assign(vendorBundle(v), { id: dup.id, ver: dup.ver, quote: quoteView(dup), dup: true }));
    if (p.on > o.today()) return fail('bad_date', '日期不能晚於今天', { field: 'on' });
    const title = String(p.title || '').trim();
    if (!title || title.length > 60) return fail('bad_request', '報價標題要 1～60 個字', { field: 'title' });
    if (p.amount !== undefined && p.amount !== null && (!Number.isInteger(p.amount) || p.amount < 0 || p.amount > 99999999)) return fail('amount_invalid', '金額要填整數元', { field: 'amount' });
    const t = takeFiles(p.files, who, 'vendor_quote', p.id);
    if (t.error) return t;
    const x = stamp({ id: p.id, type: 'vendor_quote', parent_id: v.id, on: p.on, text: title, amount: p.amount === undefined ? null : p.amount, files: t.list, ref_id: p.ref_id || '', state: 'active' }, who);
    t.commit();
    S.events.push(x);
    return ok(Object.assign(vendorBundle(v), { id: x.id, ver: x.ver, quote: quoteView(x) }));
  };
  H.engVendorQuoteVoid = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const x = S.events.find((y) => y.id === p.id && y.type === 'vendor_quote');
    if (!x) return fail('not_found', '找不到這筆報價');
    if (!String(p.reason || '').trim()) return fail('reason_required', '要寫原因', { field: 'reason' });
    if (p.ver !== x.ver) return fail('conflict', '剛被別人改過，已更新成最新的', { current: { id: x.id, ver: x.ver, quote: quoteView(x) } });
    if (x.state !== 'active') return fail('bad_state', '這筆報價已經作廢了');
    x.state = 'void'; x.void_reason = p.reason; bump(x, who);
    return ok(Object.assign(vendorBundle(vendorById(x.parent_id)), { id: x.id, ver: x.ver, quote: quoteView(x) }));
  };

  /* 報修 */
  H.engRepairList = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const all = live();
    const counts = { wait: 0, sent: 0, doing: 0, check: 0, closed: 0 };
    all.forEach((r) => { if (counts[r.state] !== undefined) counts[r.state] += 1; });
    const f = p.filter || 'open';
    let rows = all.filter((r) => (f === 'open' ? ['wait', 'sent', 'doing', 'check'].includes(r.state) : f === 'closed' ? r.state === 'closed' : f === 'void' ? r.state === 'void' : true));
    if (p.site) rows = rows.filter((r) => r.site === p.site);
    if (p.vendor_id) rows = rows.filter((r) => r.vendor_id === p.vendor_id);
    if (p.q) rows = rows.filter((r) => (siteName(r.site) + r.title).includes(p.q));
    rows = rows.slice().sort((a, b) => (a.reported_on === b.reported_on ? 0 : a.reported_on < b.reported_on ? -1 : 1));
    return ok({ counts, rows: rows.map(row) });
  };
  H.engRepairGet = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const r = S.repairs.find((x) => x.id === p.id && !x.purged);
    return r ? ok(repairGet(r)) : fail('not_found', '找不到這張報修單');
  };
  H.engRepairCreate = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const old = S.repairs.find((x) => x.id === p.id);
    if (old) return ok(Object.assign(repairGet(old), { dup: true }));
    if (!S.sites.some((s) => s.site === p.site)) return fail('bad_request', '要選一家店', { field: 'site' });
    const title = String(p.title || '').trim();
    if (!title || title.length > 60) return fail('bad_request', '狀況要 1～60 個字', { field: 'title' });
    if (!p.reported_on || p.reported_on > o.today()) return fail('bad_date', '門市報修日不能晚於今天', { field: 'reported_on' });
    const t = takeFiles(p.photos, who, 'repair', p.id, { needPhoto: true });
    if (t.error) return t;
    const r = stamp({ id: p.id, site: p.site, title, detail: p.detail || '', skill: p.skill || '', urgent: p.urgent === '1' ? '1' : '', reported_on: p.reported_on, reporter: p.reporter || '', equip_id: '', vendor_id: '', photos: t.list, sent_on: '', doing_on: '', check_on: '', closed_on: '', void_reason: '', state: 'wait' }, who);
    t.commit();
    S.repairs.push(r);
    return ok(repairGet(r));
  };
  const loadRepair = (p, who) => {
    const e = enter(who, 'repair'); if (e) return { err: e };
    const r = S.repairs.find((x) => x.id === p.id && !x.purged);
    if (!r) return { err: fail('not_found', '找不到這張報修單') };
    if (p.req_id && r.req_id === p.req_id) return { err: ok(repairGet(r)) };   // 同一次按下重送：回現況
    if (p.ver !== undefined && p.ver !== r.ver) return { err: fail('conflict', '剛被別人改過', { current: repairGet(r) }) };
    return { r };
  };
  const stepEvent = (r, who, x) => S.events.push(stamp(Object.assign({ id: nid('EN'), type: 'repair_step', parent_id: r.id, files: [], text: '', vendor_id: '', skip: false, state: 'active' }, x), who));
  H.engRepairSave = (p, who) => {
    const { r, err } = loadRepair(p, who); if (err) return err;
    if (!['wait', 'sent', 'doing', 'check'].includes(r.state)) return fail('bad_state', '已結案，只能補備註');
    if (p.site !== undefined && p.site !== r.site && r.state !== 'wait') return fail('bad_state', '已派廠商，不能改店，要先退回待處理', { field: 'site' });
    if (p.title !== undefined && (!String(p.title).trim() || String(p.title).length > 60)) return fail('bad_request', '狀況要 1～60 個字', { field: 'title' });
    if (p.reported_on !== undefined && p.reported_on > o.today()) return fail('bad_date', '門市報修日不能晚於今天', { field: 'reported_on' });
    ['site', 'title', 'detail', 'skill', 'urgent', 'reported_on', 'reporter'].forEach((k) => { if (p[k] !== undefined) r[k] = p[k]; });
    r.req_id = p.req_id; bump(r, who);
    return ok(repairGet(r));
  };
  H.engRepairStep = (p, who) => {
    const { r, err } = loadRepair(p, who); if (err) return err;
    const from = STATES.indexOf(r.state);
    const to = STATES.indexOf(p.to);
    if (from < 0 || r.state === 'closed') return fail('bad_state', r.state === 'closed' ? '已結案，只能補備註' : '這張報修單已作廢');
    if (to < 1 || to <= from) return fail('bad_state', '只能往後換站；要退回請用「退回上一站」', { field: 'to' });
    let vendorId = r.vendor_id;
    if (!vendorId) {
      if (!p.vendor_id) return fail('need_vendor', '請先選派工的廠商', { field: 'vendor_id' });
      vendorId = p.vendor_id;
      const vd0 = vendorById(vendorId);
      if (!vd0 || vd0.purged) return fail('bad_request', '找不到這家廠商', { field: 'vendor_id' });
      if (vd0.state !== 'active') return fail('vendor_off', '這家廠商已停用，請挑別家', { field: 'vendor_id' });
    } else if (p.vendor_id && p.vendor_id !== r.vendor_id) return fail('bad_state', '已派給廠商，要換廠商請先退回待處理', { field: 'vendor_id' });
    const on = p.on || o.today();
    const stateFloor = r.state === 'wait' ? r.reported_on : r[DATE_COL[r.state]] || r.reported_on;
    const lastEv = S.events.filter((e) => e.type === 'repair_step' && e.parent_id === r.id && e.state === 'active').map((e) => e.on).sort().pop() || '';
    const floor = lastEv > stateFloor ? lastEv : stateFloor;   // 下限＝目前這一站的日期與最近一次換站／退回的日期取較晚者（同真後端）
    if (on > o.today()) return fail('bad_date', '日期不能晚於今天', { field: 'on' });
    if (on < floor) return fail('bad_date', '日期不能早於' + (lastEv > stateFloor ? '最近一次換站或退回的日期' : '目前這一站的日期') + '，最早可填 ' + (+floor.slice(5, 7)) + '/' + (+floor.slice(8, 10)), { field: 'on' });
    const t = takeFiles(p.photos, who, 'repair_note', r.id);
    if (t.error) return t;
    r.vendor_id = vendorId;
    for (let i = from + 1; i <= to; i += 1) {
      const k = STATES[i];
      r[DATE_COL[k]] = on;
      stepEvent(r, who, { from_state: STATES[i - 1], to_state: k, on, vendor_id: k === 'sent' ? vendorId : '', skip: i !== to });
    }
    // 換站時附的備註或照片：另開一筆處理紀錄（同真後端）
    if (p.note || t.list.length) S.events.push(stamp({ id: nid('EN'), type: 'repair_note', parent_id: r.id, on, text: String(p.note || '').trim(), files: t.list, vendor_id: '', from_state: '', to_state: '', state: 'active' }, who));
    t.commit();
    r.state = p.to; r.req_id = p.req_id; bump(r, who);
    return ok(repairGet(r));
  };
  H.engRepairBack = (p, who) => {
    const { r, err } = loadRepair(p, who); if (err) return err;
    if (!BACK[r.state]) return fail('bad_state', '現在這個狀態不能退回');
    const reason = String(p.reason || '').trim();
    if (!reason || reason.length > 200) return fail('reason_required', '要寫原因', { field: 'reason' });
    const to = BACK[r.state];
    stepEvent(r, who, { from_state: r.state, to_state: to, on: o.today(), text: reason });
    r[DATE_COL[r.state]] = '';
    if (to === 'wait') r.vendor_id = '';
    r.state = to; r.req_id = p.req_id; bump(r, who);
    return ok(repairGet(r));
  };
  H.engRepairNote = (p, who) => {
    const e = enter(who, 'repair'); if (e) return e;
    const dup = S.events.find((x) => x.id === p.id);
    if (dup) { const r0 = S.repairs.find((x) => x.id === dup.parent_id); return ok(Object.assign(repairGet(r0), { dup: true })); }
    const r = S.repairs.find((x) => x.id === p.repair_id && !x.purged);
    if (!r) return fail('not_found', '找不到這張報修單');
    if (r.state === 'void') return fail('bad_state', '這張單已經作廢了');
    const text = String(p.text || '').trim();
    const files = Array.isArray(p.photos) ? p.photos : [];
    if (!text && !files.length) return fail('bad_request', '要寫一句話，或附一張照片', { field: 'text' });
    const t = takeFiles(files, who, 'repair_note', p.id);
    if (t.error) return t;
    S.events.push(stamp({ id: p.id, type: 'repair_note', parent_id: r.id, on: o.today(), text, files: t.list, vendor_id: '', from_state: '', to_state: '', state: 'active' }, who));
    t.commit();
    return ok(repairGet(r));
  };
  H.engRepairVoid = (p, who) => {
    const { r, err } = loadRepair(p, who); if (err) return err;
    if (r.state === 'closed') return fail('bad_state', '已結案不能作廢');
    if (r.state === 'void') return fail('bad_state', '已經作廢了');
    const reason = String(p.reason || '').trim();
    if (!reason || reason.length > 200) return fail('reason_required', '要寫原因', { field: 'reason' });
    stepEvent(r, who, { from_state: r.state, to_state: 'void', on: o.today(), text: reason });
    r.state = 'void'; r.void_reason = reason; r.req_id = p.req_id; bump(r, who);
    return ok(repairGet(r));
  };

  /* ── 對外 ── */
  function dispatch(action, payload, who) {
    if (!H[action]) return fail('不支援的操作', '不支援的操作');
    return JSON.parse(JSON.stringify(H[action](JSON.parse(JSON.stringify(payload || {})), who)));
  }
  /** 給 ext-api 當 ctx.api：跟平台 api.call 一樣的整理（ok:false 時 error＝代碼，其餘欄位放 data） */
  function ctxOf(who, extra) {
    const x = extra || {};
    return {
      user: { id: who, role: who === 'admin' ? 'admin' : 'staff' },
      calls: [],
      api: {
        call: async (be, action, payload) => {
          (x.calls || (x.calls = [])).push({ action, payload });
          if (x.netDown) return { ok: false, error: '連線逾時，請檢查網路' };
          if (x.dryrun && !/^(engExtMe|engExtAlerts|engVendorList|engVendorGet|engRepairList|engRepairGet)$/.test(action)) return { ok: true, dryrun: true, data: { dryRun: true, action } };
          if (x.delay) await new Promise((r) => setTimeout(r, x.delay));
          const r = dispatch(action, payload, who);
          if (r.ok === true) return { ok: true, data: r.data };
          const rest = Object.assign({}, r); delete rest.ok; delete rest.error;
          return { ok: false, error: r.error || r.message || '請求失敗', data: rest };
        }
      }
    };
  }
  return { S, dispatch, ctxOf, EXT_ACTIONS, stats };
}

/* ═════════════ ② 直接執行：真的 Eng*.gs（第一批的測試後端世界已經把第二批的 .gs 載進來）═════════════ */
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { world: w, put, get, state } = await import('./eng_backend.mjs');
  const PORT = Number(process.env.EXT_PORT || 8856);
  // 報修派工要先初始化（管理者打開畫面時前端也會自動呼叫 engExtSetup；e2e 先備好，省一步）
  if (!process.env.ENG_NO_SETUP) {
    const r = w.post('engExtSetup', { feature: 'repair' }, w.admin);
    if (!r.ok) throw new Error('engExtSetup 失敗 ' + JSON.stringify(r));
  }
  const sendJson = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
  const count = (name) => { const sh = w.app.sheets[name]; return sh ? Math.max(0, sh._rows().length - 1) : 0; };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      let j = {};
      try { j = body ? JSON.parse(body) : {}; } catch (_) { j = {}; }
      const u = req.url.split('?')[0];
      if (req.method === 'OPTIONS') return sendJson(res, 204, {});
      if (u === '/platform/api') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(w.sb.doPost({ postData: { contents: body } }).getContent()); }
      if (u === '/platform/svc/eng-file-put') { const r = put(j); return r.status ? sendJson(res, r.status, { ok: false, error: 'rate' }) : sendJson(res, 200, r); }
      if (u === '/platform/svc/eng-file-get') return sendJson(res, 200, get(j));
      if (u === '/platform/proxy') return sendJson(res, 200, { ok: false, error: 'not_available', message: '測試後端不代轉其他系統' });
      if (u === '/__test/today') { w.setToday(j.date); state.today = j.date; return sendJson(res, 200, { ok: true }); }
      if (u === '/__test/rate') { state.rate = Number(j.n) || 0; return sendJson(res, 200, { ok: true }); }
      // 種資料用：用管理者的名義假上傳一張照片（跟 eng-world.mjs 的 upload 一樣，走真的 engFileRegister_／engFileCommit_），回檔號
      if (u === '/__ext/photo') return sendJson(res, 200, { ok: true, id: w.upload(w.sb.engEnter_(w.admin, 'edit').actor, 'photo') });
      // 第三批（加盟店費用）種資料用：假上傳一份文件（PDF）→ 回檔號；簽回報價單的 e2e 用（跟上面 /__ext/photo 同一個做法，只是檔案種類是 doc）
      if (u === '/__ext/doc') return sendJson(res, 200, { ok: true, id: w.upload(w.sb.engEnter_(w.admin, 'edit').actor, 'doc') });
      // 開放給工程部同仁：真後端要先清掉測試資料才能開始正式使用（engExtPurge → engExtGoLive）
      if (u === '/__ext/state') {
        const out = {};
        if (j.features && j.features.repair && j.features.repair.live === true) {
          out.purge = w.post('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }, w.admin);
          out.golive = w.post('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, w.admin);
        }
        if (j.features && j.features.fee && j.features.fee.live === true) {   // 第三批：費用功能同一套開法（加盟店費用）
          out.feePurge = w.post('engExtPurge', { feature: 'fee', confirm: '清除測試資料' }, w.admin);
          out.feeGolive = w.post('engExtGoLive', { feature: 'fee', confirm: '開始正式使用' }, w.admin);
        }
        if (j.features && j.features.equip && j.features.equip.live === true) {   // 第四批：設備與保養同一套開法
          out.equipPurge = w.post('engExtPurge', { feature: 'equip', confirm: '清除測試資料' }, w.admin);
          out.equipGolive = w.post('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }, w.admin);
        }
        return sendJson(res, 200, Object.assign({ ok: true }, out));
      }
      // 第四批（設備與保養）種資料用：以管理者名義初始化設備功能（e2e 要先有設備才有畫面可看；沒先打這支時前端管理者第一次打開也會自動初始化）
      if (u === '/__ext/equip-setup') return sendJson(res, 200, w.post('engExtSetup', { feature: 'equip' }, w.admin));
      // 種一台設備（真的 engEquipSave）：{ site?, cat?, name, cycle_months?, next_due?, installed_on? } → 回後端的整包；site 沒給就用第一家門市、cat 沒給用第一個啟用的類別
      if (u === '/__ext/equip') {
        const me = w.post('engExtMe', {}, w.admin);
        if (!me.ok) return sendJson(res, 200, me);
        const store = (me.data.sites || []).find((s) => s.kind === 'store');
        const cat = (me.data.equipCats || []).find((c) => !c.off);
        const id = 'EQ-E2E' + b36(4) + '-' + b36(4);
        const p = Object.assign({ id, site: store ? store.site : '', cat: cat ? cat.code : '', name: '示範設備', cycle_months: null, next_due: '' }, j);
        if (!p.id || !/^EQ-/.test(p.id)) p.id = id;
        return sendJson(res, 200, w.post('engEquipSave', p, w.admin));
      }
      if (u === '/__ext/dump') return sendJson(res, 200, { ok: true, repairs: count('eng_repairs'), vendors: count('eng_vendors'), events: count('eng_events') });
      return sendJson(res, 404, { ok: false, error: 'not_found' });
    });
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log('ACCOUNTS ' + JSON.stringify(Object.fromEntries(Object.entries(w.people).map(([k, v]) => [k, v.emp]))));
    console.log('測試後端 http://127.0.0.1:' + PORT + '/platform/api');
  });
}
