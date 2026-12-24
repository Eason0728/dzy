/**
 * modules/perms/lib.js — 權限設定的純函式（不碰 DOM、不碰網路，node 測試直接 import）
 * 對照後端：apps-script/platform/PermActions.gs（輸入輸出）、Perms.gs（PERM_GRANTABLE／PERM_NAMES）。
 */
'use strict';

/** 可給的 34 個功能（2026-12-22 年度計畫兩碼；順序＝畫面順序＝後端 PERM_GRANTABLE；test/perms-front.test.mjs 釘住兩邊一致。2026-10-29 補績效評核四碼、營運巡檢五碼） */
export const FEATURE_ORDER = ['audit.read.own', 'audit.read.brand', 'audit.read', 'audit.write', 'dorm.read', 'dorm.write', 'platform.staff', 'platform.users', 'platform.permmap', 'store.void', 'att.extra', 'att.void', 'payroll.write', 'cashbook.write', 'platform.bulletin', 'platform.purchase',
  'pnl.read', 'pnl.write', 'pnl.admin', 'transfer.write',
  'platform.eval-manage', 'platform.eval-brand', 'platform.eval-all', 'platform.eval-admin',
  'platform.insp-do', 'platform.insp-own', 'platform.insp-brand', 'platform.insp-all', 'platform.insp-bank',
  'platform.insp-void', 'platform.remit', 'platform.mktplan-view', 'platform.mktplan-edit', 'platform.aihelp'];   // 2026-12-22 年度計畫兩碼   // 2026-11-18 匯款清單；2026-11-02 AI 小幫手管理（鎖碼）；2026-10-30 作廢巡檢獨立權限碼

/**
 * 個別例外的功能下拉清單（2026-10-29）：以後端 permExList 回的 grantable 為準（admin＝全部、人資主管＝STORE_HR_GRANTABLE，與對照表頁一致）；
 * 後端沒回（舊後端）才退回前端的 FEATURE_ORDER／HR_EX_FEATURES。
 */
export function exFeatureList(data, isAdmin) {
  const g = data && Array.isArray(data.grantable) ? data.grantable.filter((p) => typeof p === 'string' && p !== '') : [];
  if (g.length) return g;
  return isAdmin ? FEATURE_ORDER : HR_EX_FEATURES;
}

/** 人資主管（platform.permmap 但不是 admin）在個別例外只能動的三碼（2026-10-26 加公告管理）；對照後端 STORE_HR_GRANTABLE，真正擋的是後端，前端只是不顯示選不了的 */
export const HR_EX_FEATURES = ['store.void', 'att.extra', 'att.void', 'platform.bulletin'];   // 2026-11-13 加考勤作廢

export const FEATURE_NAMES = {
  'audit.read.own': '看自己店稽核',
  'audit.read.brand': '看自己品牌稽核',
  'audit.read': '看全部店稽核',
  'audit.write': '填稽核單與門市管理',
  'dorm.read': '看宿舍清單',
  'dorm.write': '宿舍建約點交',
  'platform.staff': '同仁名單',
  'platform.users': '人員管理',
  'platform.permmap': '改權限對照表',
  'store.void': '收支作廢',
  'att.extra': '額外考勤核定',
  'att.void': '人資考勤代理',
  'payroll.write': '薪酬計算',
  'cashbook.write': '收支管理',
  'platform.bulletin': '公告管理',
  'platform.purchase': '貨單核對',
  'pnl.read': '看損益',
  'pnl.write': '填損益',
  'pnl.admin': '損益定稿與設定',
  'transfer.write': '調撥管理',
  'platform.eval-manage': '績效評核：替所屬同仁打分',
  'platform.eval-brand': '績效評核：看自己品牌各店',
  'platform.eval-all': '績效評核：看全集團',
  'platform.eval-admin': '績效評核：題目設定與定稿',
  'platform.insp-do': '營運巡檢：到店巡檢',
  'platform.insp-own': '營運巡檢：看自己店',
  'platform.insp-brand': '營運巡檢：看自己品牌各店',
  'platform.insp-all': '營運巡檢：看全集團',
  'platform.insp-bank': '營運巡檢：題目設定',
  'platform.insp-void': '營運巡檢：作廢巡檢',
  'platform.remit': '匯款清單',
  'platform.mktplan-view': '年度計畫：查看',
  'platform.mktplan-edit': '年度計畫：編輯',
  'platform.aihelp': 'AI 小幫手管理'
};

/** 其他會出現在 myPerms／異動裡的碼 */
const OTHER_NAMES = {
  'platform.permex': '個別例外', 'platform.self': '我的資料', 'platform.review': '待審核', 'platform.unitstaff': '我的單位',
  'platform.login': '登入', '*': '全部功能'
};

/**
 * 功能碼 → 中文。units（選填）＝可設「只看考勤」的門市（permExList 的 att_view_units：[{code, name}]，或 {code: name}），
 * 只用在 att.view@<單位>（2026-10-26 指定門市只看考勤）；不是物件（例如 Array.map 傳進來的 index）就忽略。
 */
export function featureName(code, units, payStores) {
  const ps = payrollStoreOf(code);
  if (ps) return `薪酬負責門市：${payrollStoreName(ps, payStores)}`;
  const u = attViewUnitOf(code);
  if (u) return `只看考勤（${attViewUnitName(u, units)}）`;
  const au = actingUnitOf(code);
  if (au) return `兼任店長（${attViewUnitName(au, units)}）`;
  const su = staffAddUnitOf(code);
  if (su) return `可新增同仁（${attViewUnitName(su, units)}）`;
  const sd = schedAdminUnitOf(code);
  if (sd) return `排班管理（${attViewUnitName(sd, units)}）`;
  return FEATURE_NAMES[code] || OTHER_NAMES[code] || code;
}

// ---- 指定門市只看考勤（att.view@<單位>，docs/att-support/spec.md §2；只有 admin 能設、只能多給、只能用個別例外） ----
export const ATT_VIEW_PREFIX = 'att.view@';
/** 功能下拉裡「指定門市只看考勤」那一項的值（不是權限碼；送出時換成 att.view@<門市>） */
export const ATT_VIEW_CHOICE = '__att_view__';
export const ATT_VIEW_CHOICE_NAME = '指定門市只看考勤';
const ATT_VIEW_RE = /^att\.view@([A-Za-z0-9_-]{1,40})$/;
/** att.view@<單位> → 單位代碼；其他 → '' */
export function attViewUnitOf(code) {
  const m = ATT_VIEW_RE.exec(String(code || ''));
  return m ? m[1] : '';
}
/** 門市代碼 → 權限碼；代碼格式不對回 '' */
export function attViewCode(unit) {
  const c = ATT_VIEW_PREFIX + String(unit || '').trim();
  return attViewUnitOf(c) ? c : '';
}
function attViewUnitName(unit, units) {
  if (!units || typeof units !== 'object') return unit;
  if (Array.isArray(units)) {
    const hit = units.find((x) => x && x.code === unit);
    return hit && hit.name ? hit.name : unit;
  }
  return units[unit] || unit;
}

// ---- 兼任店長（store.sm@<單位>，docs/att-hr-acting/spec.md；admin 與人資主管都能設、只能多給、只能用個別例外） ----
export const ACTING_PREFIX = 'store.sm@';
/** 功能下拉裡「兼任店長」那一項的值（送出時換成 store.sm@<門市>） */
export const ACTING_CHOICE = '__acting__';
export const ACTING_CHOICE_NAME = '兼任店長';
const ACTING_RE = /^store\.sm@([A-Za-z0-9_-]{1,40})$/;
/** store.sm@<單位> → 單位代碼；其他 → '' */
export function actingUnitOf(code) {
  const m = ACTING_RE.exec(String(code || ''));
  return m ? m[1] : '';
}
/** 門市代碼 → 權限碼；代碼格式不對回 '' */
export function actingCode(unit) {
  const c = ACTING_PREFIX + String(unit || '').trim();
  return actingUnitOf(c) ? c : '';
}
// ---- 可新增同仁（staff.add@<單位>，docs/staff-add-ex；admin 與人資主管都能設、只能多給、只能用個別例外、單位要是本人所屬的店） ----
export const STAFF_ADD_PREFIX = 'staff.add@';
/** 功能下拉裡「可新增同仁」那一項的值（送出時換成 staff.add@<門市>） */
export const STAFF_ADD_CHOICE = '__staff_add__';
export const STAFF_ADD_CHOICE_NAME = '可新增同仁（限本店）';
const STAFF_ADD_RE = /^staff\.add@([A-Za-z0-9_-]{1,40})$/;
/** staff.add@<單位> → 單位代碼；其他 → '' */
export function staffAddUnitOf(code) {
  const m = STAFF_ADD_RE.exec(String(code || ''));
  return m ? m[1] : '';
}
/** 門市代碼 → 權限碼；代碼格式不對回 '' */
export function staffAddCode(unit) {
  const c = STAFF_ADD_PREFIX + String(unit || '').trim();
  return staffAddUnitOf(c) ? c : '';
}
// ---- 排班管理（指定門市）（sched.admin@<單位>，docs/sched-admin-ex；admin 與人資主管都能設、只能多給、只能用個別例外、任何一家門市、不含央廚） ----
export const SCHED_ADMIN_PREFIX = 'sched.admin@';
/** 功能下拉裡「排班管理（指定門市）」那一項的值（送出時換成 sched.admin@<門市>） */
export const SCHED_ADMIN_CHOICE = '__sched_admin__';
export const SCHED_ADMIN_CHOICE_NAME = '排班管理（指定門市）';
const SCHED_ADMIN_RE = /^sched\.admin@([A-Za-z0-9_-]{1,40})$/;
/** sched.admin@<單位> → 單位代碼；其他 → '' */
export function schedAdminUnitOf(code) {
  const m = SCHED_ADMIN_RE.exec(String(code || ''));
  return m ? m[1] : '';
}
/** 門市代碼 → 權限碼；代碼格式不對回 '' */
export function schedAdminCode(unit) {
  const c = SCHED_ADMIN_PREFIX + String(unit || '').trim();
  return schedAdminUnitOf(c) ? c : '';
}
// ---- 薪酬負責門市（payroll.store@<薪資店代碼>，docs/payroll-scope/spec.md §5；只有 admin 能設、只能多給、只能用個別例外） ----
export const PAYROLL_STORE_PREFIX = 'payroll.store@';
/** 功能下拉裡「薪酬：負責門市」那一項的值（不是權限碼；送出時換成 payroll.store@<代碼>） */
export const PAYROLL_STORE_CHOICE = '__payroll_store__';
export const PAYROLL_STORE_CHOICE_NAME = '薪酬：負責門市';
const PAYROLL_STORE_RE = /^payroll\.store@([A-Z0-9]{2,12})$/;   // 與後端 Perms.gs PERM_PAYROLL_STORE_RE 一致
/** payroll.store@<代碼> → 代碼；其他 → '' */
export function payrollStoreOf(perm) {
  const m = PAYROLL_STORE_RE.exec(String(perm || ''));
  return m ? m[1] : '';
}
/** 薪資店代碼（前後空白、大小寫都容忍）→ 權限碼；格式不對回 '' */
export function payrollStoreCode(code) {
  const c = PAYROLL_STORE_PREFIX + String(code == null ? '' : code).trim().toUpperCase();
  return payrollStoreOf(c) ? c : '';
}
function payrollStoreName(code, stores) {
  const hit = Array.isArray(stores) ? stores.find((x) => x && x.code === code) : null;
  return hit && hit.name ? `${hit.name}（${code}）` : code;
}
/** 下拉顯示：名稱（代碼），停用的加「停用」 */
/** 薪資後端門市表的 active 存字串 'true'／'false'（也可能是布林）：只有 false／'false'（不分大小寫、前後空白）算停用 */
function payrollStoreOff(v) { return String(v).trim().toLowerCase() === 'false'; }
export function payrollStoreLabel(st) {
  return `${st.name || st.code}（${st.code}）${payrollStoreOff(st.active) ? '停用' : ''}`;
}
/**
 * payroll_store_get 的回應 → [{code,name,active}]；失敗或讀不到陣列回 null。
 * 殼對代轉 ns 的包法不固定（flat：r.data.stores；上游 {ok,data} 被整包塞進來：r.data.data.stores），兩種都收。
 */
export function parsePayrollStores(r) {
  if (!r || r.ok === false) return null;
  let d = r.data;
  let arr = d && d.stores;
  if (!Array.isArray(arr) && d && d.data) { d = d.data; arr = d && d.stores; }
  if (!Array.isArray(arr)) return null;
  return arr.filter((x) => x && typeof x === 'object' && x.code).map((x) => ({ code: String(x.code), name: x.name ? String(x.name) : '', active: !payrollStoreOff(x.active) }));
}

const LADDER_FALLBACK = { store: '門市', office: '品牌辦公室', hq: '總部' };
const LADDER_ORDER = ['store', 'office', 'hq'];

// 2026-12-25 規則限定品牌：部門欄寫 brand:<品牌代碼>，只用在門市、品牌辦公室（與後端 Perms.gs PERM_RULE_BRAND_* 一致）
export const BRAND_RULE_PREFIX = 'brand:';
export const BRAND_RULE_LADDERS = ['store', 'office'];
const BRAND_RULE_RE = /^brand:([A-Za-z0-9_-]{1,40})$/;
/** 部門欄 → 限定的品牌代碼；不是限定品牌（或格式不對）→ '' */
export function ruleBrandOf(dept) {
  const m = BRAND_RULE_RE.exec(String(dept == null ? '' : dept).trim());
  return m ? m[1] : '';
}
/** 品牌代碼 → 部門欄寫法；空白＝不分品牌 */
export function brandDept(code) {
  return code ? `${BRAND_RULE_PREFIX}${code}` : '';
}
/** 品牌代碼 → 名稱（permMapGet.brands；查不到用代碼） */
export function brandName(data, code) {
  const b = ((data && data.brands) || []).find((x) => x.code === code);
  return b && b.name ? b.name : code;
}

/**
 * 一條規則的對象文字：「門市・店長」「總部・人資部・全部職稱」「總部・全部部門・執行長」。
 * 只有總部才有「部門」這一段。org＝permMapGet 回傳（titles／depts／ladders）。
 */
export function ruleTargetText(rule, org) {
  org = org || {};
  const ladders = org.ladders || [];
  const lad = ladders.find((l) => l.code === rule.ladder);
  const parts = [lad ? lad.name : (LADDER_FALLBACK[rule.ladder] || rule.ladder)];
  if (rule.ladder === 'hq') {
    if (!rule.dept) parts.push('全部部門');
    else {
      const d = (org.depts || []).find((x) => x.code === rule.dept);
      parts.push(d ? d.name : rule.dept);
    }
  }
  if (rule.title === '*') parts.push('全部職稱');
  else {
    const titles = org.titles || [];
    const t = titles.find((x) => x.code === rule.title && x.ladder === rule.ladder) || titles.find((x) => x.code === rule.title);
    parts.push(t ? t.name : rule.title);
  }
  // 2026-12-25 限定品牌：「品牌辦公室・總監（限墨竹亭）」
  const b = rule.ladder !== 'hq' ? ruleBrandOf(rule.dept) : '';
  return parts.join('・') + (b ? `（限${brandName(org, b)}）` : '');
}

function titleRank(rule, org) {
  if (rule.title === '*') return 0;
  const t = ((org && org.titles) || []).find((x) => x.code === rule.title && x.ladder === rule.ladder);
  return t && typeof t.rank === 'number' ? t.rank : 99;
}

/**
 * 對照表的列：一個功能一列＝後端 grantable（順序照 FEATURE_ORDER，後端多的接在後面；沒回才畫 FEATURE_ORDER 全部）。
 * 每列 { perm, name, locked, rules:[{rule_id, text}] }；規則依 階梯→部門→職級→編號 排。
 */
export function featureRows(data) {
  data = data || {};
  const names = data.names || {};
  const lockedSet = new Set(data.locked || []);
  // 2026-10-29：列以後端 grantable 為準（後端沒給的碼不畫），FEATURE_ORDER 只負責順序與中文名；後端多給的接在後面；舊後端沒回才畫全部
  const given = Array.isArray(data.grantable) ? data.grantable.filter((p) => typeof p === 'string' && p !== '') : [];
  const perms = given.length
    ? FEATURE_ORDER.filter((p) => given.indexOf(p) !== -1).concat(given.filter((p) => FEATURE_ORDER.indexOf(p) === -1))
    : FEATURE_ORDER.slice();
  return perms.map((perm) => {
    const rules = (data.rules || []).filter((r) => r.perm === perm).slice().sort((a, b) =>
      (LADDER_ORDER.indexOf(a.ladder) - LADDER_ORDER.indexOf(b.ladder))
      || (String(a.dept).localeCompare(String(b.dept)))
      || (titleRank(a, data) - titleRank(b, data))
      || String(a.rule_id).localeCompare(String(b.rule_id)));
    return {
      perm,
      name: FEATURE_NAMES[perm] || names[perm] || perm,
      locked: lockedSet.has(perm),
      rules: rules.map((r) => ({ rule_id: r.rule_id, text: ruleTargetText(r, data) }))
    };
  });
}

/** 錯誤碼 → 中文（畫面判斷用 code；沒對到就顯示後端的 error） */
export function codeOf(res) {
  if (!res) return '';
  return res.code || (res.data && res.data.code) || '';
}

const ERROR_FIXED = {
  perm_self: '這個改動會改到你自己的權限，請系統管理員處理',
  perm_locked: '只有系統管理員能改這個功能的對象',
  perm_admin_only: '人資主管要請系統管理員設定',
  self_org_edit: '不能修改自己的單位、部門或職稱，請找人資或系統管理員',
  not_inited: '權限設定還沒初始化，請系統管理員先按「初始化」',
  no_perm: '沒有權限'
};
/** 2026-10-29：後端 permAcFail_(code, message) 的 message 經 api.js 落在 res.error（code 在 res.data.code）→ 有人話就優先顯示；
 *  error 空、或只是代碼本身（跟 code 一樣／就是已知碼）才套固定句；兩邊都沒有給通用句。 */
export function errorText(res) {
  const code = codeOf(res);
  const err = res && typeof res.error === 'string' ? res.error.trim() : '';
  if (err && err !== code && !ERROR_FIXED[err]) return err;
  return ERROR_FIXED[code] || ERROR_FIXED[err] || err || '失敗了，請稍後再試';
}

/** 異動原因類型 */
export const CAUSE_TEXT = {
  staff_edit: '改了同仁的單位／職稱',
  confirm: '後台確認同仁資料',
  perm_map: '改了權限對照表',
  perm_ex: '個別例外'
};

export function causeText(cause) {
  return CAUSE_TEXT[cause] || cause || '';
}

function permList(csv) {
  return String(csv || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** 一列權限異動的白話：{ who, causeText, added:[中文], removed:[中文], isMap, detail } */
export function auditRowView(item) {
  const isMap = item.cause === 'perm_map';
  const detail = isMap ? (item.detail || null) : null;
  return {
    who: item.name ? `${item.name}（${item.emp_no}）` : (item.emp_no || ''),
    causeText: causeText(item.cause),
    isMap,
    detail,
    added: isMap ? [] : permList(item.added).map(featureName),
    removed: isMap ? [] : permList(item.removed).map(featureName),
    summary: isMap && detail
      ? `新增 ${(detail.rules_added || []).length} 條、移除 ${(detail.rules_removed || []).length} 條規則，影響 ${detail.affected || 0} 人`
      : ''
  };
}

/** 例外清單的狀態文字與是否灰掉 */
export function exStatus(item) {
  if (item.status === 'revoked' || item.active === false) return { text: '已撤銷', dim: true, revocable: false };
  if (item.status === 'expired') return { text: '已過期', dim: true, revocable: true };
  return { text: '生效中', dim: false, revocable: true };
}

export function untilText(until) {
  return until ? `到 ${until}` : '不到期';
}

/** 例外清單排序：生效中在前，其餘（過期、撤銷）在後；各自新的在前 */
export function sortExItems(items) {
  const rank = (i) => (i.status === 'active' && i.active !== false ? 0 : (i.status === 'expired' ? 1 : 2));
  return (items || []).slice().sort((a, b) =>
    (rank(a) - rank(b)) || String(b.created_at).localeCompare(String(a.created_at)));
}

/** 從輸入的字（「DZY001」「王小明」「DZY001 王小明」）找出同仁；回 {person}|{error} */
export function resolvePerson(text, staff) {
  const t = String(text || '').trim();
  if (!t) return { error: '請選擇同仁' };
  const list = staff || [];
  const first = t.split(/\s+/)[0].toUpperCase();
  let hit = list.filter((p) => String(p.emp_no).toUpperCase() === first);
  if (hit.length === 1) return { person: hit[0] };
  hit = list.filter((p) => p.name === t);
  if (hit.length === 1) return { person: hit[0] };
  if (hit.length > 1) return { error: '有同名的同仁，請改用編號' };
  return { error: '找不到這位同仁' };
}

/** 拿掉「看全部店稽核」時，對方若同時有填單權限，畫面要提醒 */
export function removeAuditReadHint(perm, mode) {
  return perm === 'audit.read' && mode === 'remove'
    ? '提醒：如果對方有「填稽核單」的權限（區經理、區督導、品牌總監除外：他們只看得到自己品牌／負責區域），填單權限仍可看全部店；要連填單都拿掉，請另外拿掉「填稽核單與門市管理」。'
    : '';
}

/** 沒對照到稽核店的門市單位 */
export function unmappedStoreUnits(storeData) {
  const d = storeData || {};
  const mapped = {};
  (d.items || []).forEach((i) => { if (i.audit_store) mapped[i.unit] = true; });
  return (d.units || []).filter((u) => u.ladder === 'store' && !mapped[u.code]);
}

/**
 * 首頁提醒（只給 admin）。入參都是 API 的 data（可為 null＝讀不到）：
 *  - map：permMapGet；audit：permAuditList；stores：permStoreGet
 * 回 [{level,text,view}]。
 */
export function computeAlerts(input) {
  const { isAdmin, map, audit, stores } = input || {};
  if (!isAdmin) return [];
  const out = [];
  if (map && map.inited === false) {
    out.push({ level: 'warn', text: '權限設定還沒初始化', view: 'map' });
    return out;
  }
  if (audit && audit.inited !== false && Number(audit.unseen) > 0) {
    out.push({ level: 'warn', text: `有 ${audit.unseen} 筆權限異動待看`, view: 'audit' });
  }
  if (stores && stores.inited !== false) {
    const n = unmappedStoreUnits(stores).length;
    if (n > 0) out.push({ level: 'info', text: `有 ${n} 個門市單位還沒對照稽核店`, view: 'stores' });
  }
  return out;
}

// ============================================================
// 對照表改版（版本 B：先選身分、再開關功能）
// 身分鍵 key＝`ladder|dept|title`（dept 空＝不分部門；title '*'＝全部職稱），與後端 permMapGet.counts 同格式。
// ============================================================

/** 每個功能的一句白話說明（畫面用） */
export const FEATURE_DESC = {
  'audit.read.own': '看自己那家店的盤點與稽核結果',
  'audit.read.brand': '看同品牌所有店的總覽與報告',
  'audit.read': '看全公司每家店的總覽、報告、異常分析',
  'audit.write': '到店填盤點與營運稽核、管理門市清單（區經理、區督導、品牌總監只能填自己品牌／負責區域的店、不能管門市清單）',
  'dorm.read': '看宿舍合約清單',
  'dorm.write': '建立合約、退宿點交、終止',
  'platform.staff': '新增、離職、匯入同仁',
  'platform.users': '管理系統帳號（BOSS 這類）',
  'platform.permmap': '改這一頁',
  'store.void': '門市現金收支可以作廢（店長預設有；其他人要在個別例外給）',
  'att.extra': '額外核定本單位所有要考勤的人（只能在個別例外給，可設到期日）',
  'att.void': '全集團考勤跟人資主管一樣：核定工時、核准／退回／作廢加班、請假、出差、忘刷單（不含自己的、人資主管的、主管代開的）；排班管理所有門市唯讀。只能在個別例外給，可設到期日',   // 2026-11-17 Eason 由「只能作廢」放寬
  'payroll.write': '進薪酬計算：看與改全集團薪資、鎖定月份。財務部同仁（含兼任）一律自動有、不分門市、含集團總覽，這裡關不掉；其他人建議只用個別例外開給指定的人',
  'cashbook.write': '進收支管理：會計跨店查現金收支、作廢、月結鎖定、改會計科目、匯出 Excel（財務部門預設有）',
  'platform.bulletin': '進電子佈告欄的公告管理：新增、上架、下架、置頂公告與看簽名回條（總監級以上預設有）',
  'platform.purchase': '進貨單核對：核對入帳廠商貨單、看食材成本與單價報表（財務部門預設有）',
  'pnl.read': '進損益試算，只能看儀表板',
  'pnl.write': '進損益試算：看、填資料、匯入、確認為 0（財務部門預設有）',
  'pnl.admin': '損益定稿、解除定稿、改設定（只有系統管理員能開）',
  'transfer.write': '進調撥管理：看總覽（月報與卡關）、品項記憶、類別設定，產月報、改品項記憶、管理品項類別（財務部門預設有）',
  'platform.eval-manage': '進績效評核替所屬同仁打分（店長／廠長預設有）',
  'platform.eval-brand': '看自己品牌各店的績效評核結果（區經理、品牌辦公室預設有）',
  'platform.eval-all': '看全集團的績效評核結果（人資、總部主管預設有）',
  'platform.eval-admin': '績效評核的題目設定、定稿與解除定稿（人資主管預設有）',
  'platform.insp-do': '到店做營運巡檢、送出巡檢報告（督導、營運部預設有）',
  'platform.insp-own': '看自己店的營運巡檢報告（店長預設有）',
  'platform.insp-brand': '看自己品牌各店的營運巡檢報告（區經理、品牌辦公室預設有）',
  'platform.insp-all': '看全集團的營運巡檢報告（營運部、執行長以上預設有）',
  'platform.insp-bank': '設定營運巡檢題目（墨竹亭、一悟自訂題庫）',
  'platform.insp-void': '作廢巡檢報告（打錯店、測試資料），作廢後只有有這個權限的人看得到該筆與照片（營運部預設有）',
  'platform.remit': '進匯款清單：看個人代墊、單位請款的待出帳與已匯款、標記已匯款、設定廠商銀行帳戶（財務部門預設有）',
  'platform.mktplan-view': '看行銷年度計畫（各品牌全年每月主軸與每週項目、修改紀錄、匯出 CSV）（全公司預設有：門市、品牌辦公室、總部各一條「全部職稱」）',
  'platform.mktplan-edit': '改行銷年度計畫：新增計畫、編輯格子、匯入 CSV；有這個就能看（行銷部門預設有）',
  'platform.aihelp': '管理 AI 小幫手：上架知識庫、處理待回答、看用量、暫停小幫手（只有系統管理者能給）'
};

/** 總部高層（不分部門）的職稱代碼 */
const HQ_TOP_TITLES = ['ceo', 'gm', 'chair'];
/** 總監的職稱代碼 */
const HQ_HEAD_TITLE = 'hm';

export function keyOf(ladder, dept, title) {
  return `${ladder || ''}|${dept || ''}|${title || ''}`;
}
export function ruleKey(rule) {
  return keyOf(rule.ladder, rule.dept, rule.title);
}

function titleList(data, ladder) {
  return ((data && data.titles) || []).filter((t) => t.ladder === ladder).slice()
    .sort((a, b) => (a.rank || 0) - (b.rank || 0));
}

/**
 * 左側身分清單：[{ id, title, items:[{ key, ladder, dept, title, name }] }]
 * 分組：門市、品牌辦公室、總部（依部門：每部門「全部職稱」＋「總監」）、總部（高層）、其他（現有規則的目標不在以上清單，不得隱藏）。
 */
export function identityGroups(data, extraKeys) {
  data = data || {};
  const groups = [];
  const known = {};
  const mk = (ladder, dept, title, name) => { const key = keyOf(ladder, dept, title); known[key] = true; return { key, ladder, dept, title, name }; };
  // 2026-12-25 限定品牌的身分（門市、品牌辦公室）：有規則、或畫面正在看／有未儲存變更（extraKeys）的才列，排在該職稱下面
  const brandKeys = {};
  (data.rules || []).map(ruleKey).concat(extraKeys || []).forEach((k) => { brandKeys[k] = true; });
  const withBrands = (ladder, t) => {
    const out = [mk(ladder, '', t.code, t.name)];
    const codes = [];
    Object.keys(brandKeys).forEach((k) => {
      const [l, d, tt] = k.split('|');
      const b = ruleBrandOf(d);
      if (l === ladder && tt === t.code && b && codes.indexOf(b) === -1) codes.push(b);
    });
    const order = (data.brands || []).map((x) => x.code);
    codes.sort((a, c) => ((order.indexOf(a) + 1 || 99) - (order.indexOf(c) + 1 || 99)) || a.localeCompare(c));
    codes.forEach((b) => { const it = mk(ladder, brandDept(b), t.code, `${t.name}（限${brandName(data, b)}）`); it.brand = b; out.push(it); });
    return out;
  };
  const stores = [].concat(...titleList(data, 'store').map((t) => withBrands('store', t)));
  if (stores.length) groups.push({ id: 'store', title: '門市（含中央工廠）', items: stores });
  const offices = [].concat(...titleList(data, 'office').map((t) => withBrands('office', t)));
  if (offices.length) groups.push({ id: 'office', title: '品牌辦公室', items: offices });
  const hqItems = [];
  (data.depts || []).forEach((d) => {
    hqItems.push(mk('hq', d.code, '*', `${d.name}・全部職稱`));
    hqItems.push(mk('hq', d.code, HQ_HEAD_TITLE, `${d.name}・總監`));
  });
  if (hqItems.length) groups.push({ id: 'hq-dept', title: '總部（依部門）', items: hqItems });
  const tops = titleList(data, 'hq').filter((t) => HQ_TOP_TITLES.indexOf(t.code) !== -1).map((t) => mk('hq', '', t.code, t.name));
  // 2026-10-26：「總監（全部部門）」＝一條規則涵蓋每個部門的總監（公告管理預設用它，之後新增的部門也自動適用）
  const head = titleList(data, 'hq').find((t) => t.code === HQ_HEAD_TITLE);
  if (head) tops.unshift(mk('hq', '', HQ_HEAD_TITLE, `${head.name}（全部部門）`));
  if (tops.length) groups.push({ id: 'hq-top', title: '總部（不分部門）', items: tops });
  const others = [];
  const seen = {};
  (data.rules || []).forEach((r) => {
    const key = ruleKey(r);
    if (known[key] || seen[key]) return;
    seen[key] = true;
    others.push({ key, ladder: r.ladder, dept: r.dept, title: r.title, name: ruleTargetText(r, data) });
  });
  if (others.length) groups.push({ id: 'other', title: '其他', items: others });
  return groups;
}

export function identityName(data, key) {
  const g = identityGroups(data, [key]);
  for (const grp of g) for (const it of grp.items) if (it.key === key) return it.name;
  const [ladder, dept, title] = String(key).split('|');
  return ruleTargetText({ ladder, dept, title }, data);
}

/** 某身分在「畫面上的暫存狀態」下，有沒有某功能。pending＝{ 'key|perm': true|false }（只放有改的） */
export function isOn(data, pending, key, perm) {
  const pk = `${key}|${perm}`;
  if (pending && Object.prototype.hasOwnProperty.call(pending, pk)) return !!pending[pk];
  return (data.rules || []).some((r) => ruleKey(r) === key && r.perm === perm);
}

function savedOn(data, key, perm) {
  return isOn(data, null, key, perm);
}

/** 目前未儲存的變更：[{ key, perm, on }]（跟已存的狀態相同的不算） */
export function pendingChanges(data, pending) {
  const out = [];
  Object.keys(pending || {}).forEach((pk) => {
    const i = pk.lastIndexOf('|');
    const key = pk.slice(0, i);
    const perm = pk.slice(i + 1);
    const on = !!pending[pk];
    if (on !== savedOn(data, key, perm)) out.push({ key, perm, on });
  });
  return out;
}

/** 變更 → permMapSave 的 payload：開＝add 一條；關＝remove 該目標＋功能的所有規則 */
export function buildPayload(data, changes) {
  const add = [];
  const remove = [];
  (changes || []).forEach((c) => {
    const [ladder, dept, title] = c.key.split('|');
    if (c.on) add.push({ ladder, dept, title, perm: c.perm });
    else (data.rules || []).forEach((r) => { if (ruleKey(r) === c.key && r.perm === c.perm && remove.indexOf(r.rule_id) === -1) remove.push(r.rule_id); });
  });
  return { add, remove };
}

/** 其他規則有沒有「一定會命中」這個身分（含畫面暫存狀態）：回那些規則的白話名稱 */
export function alsoFrom(data, pending, key, perm) {
  const [ladder, dept, title] = key.split('|');
  const keys = {};
  (data.rules || []).forEach((r) => { keys[ruleKey(r)] = true; });
  Object.keys(pending || {}).forEach((pk) => { keys[pk.slice(0, pk.lastIndexOf('|'))] = true; });
  const out = [];
  Object.keys(keys).forEach((k) => {
    if (k === key) return;
    const [l, d, t] = k.split('|');
    if (l !== ladder) return;
    if (t !== '*' && t !== title) return;          // 目標職稱要是全部，或剛好就是這個身分的職稱
    if (title === '*' && t !== '*') return;        // 這個身分是「全部職稱」，只有同為全部職稱的規則才一定命中所有人
    if (d !== '' && d !== dept) return;            // 目標有部門就要同部門
    if (isOn(data, pending, k, perm)) out.push(identityName(data, k));
  });
  return out.sort();
}

/** 未儲存變更摘要：「店長 多了『看宿舍清單』」；多筆「…、… 等 N 項」 */
export function changeSummary(data, changes) {
  const parts = (changes || []).map((c) => `${identityName(data, c.key)} ${c.on ? '多了' : '少了'}『${featureName(c.perm)}』`);
  if (!parts.length) return '';
  if (parts.length <= 2) return parts.join('、');
  return `${parts.slice(0, 2).join('、')} 等 ${parts.length} 項`;
}

/** preview 名單：最多顯示 cap 人，其餘算「其餘 N 人」。回 { lines:[{who, text}], rest, total } */
export function previewView(people, cap) {
  const limit = cap || 30;
  const list = people || [];
  const lines = list.slice(0, limit).map((p) => {
    const bits = [];
    if ((p.added || []).length) bits.push(`多了 ${p.added.map(featureName).join('、')}`);
    if ((p.removed || []).length) bits.push(`少了 ${p.removed.map(featureName).join('、')}`);
    return { who: p.name ? `${p.name}（${p.emp_no}）` : p.emp_no, text: bits.join('；') };
  });
  return { lines, rest: Math.max(0, list.length - limit), total: list.length };
}

// ---- 搜尋同仁（permWho）的來源白話：與 modules/me/perm-block.js 的 sourceText／permLines 同義（test/perms-front.test.mjs 比對） ----
const HIDDEN_PERMS = { 'platform.login': true, 'platform.self': true };
function shortDate(d) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(d || ''));
  return m ? `${Number(m[1])}/${Number(m[2])}` : String(d || '');
}
export function sourceText(src, profile) {
  profile = profile || {};
  switch (src.source) {
    case 'title': return `因為職稱：${profile.title_name || '你的職稱'}${src.brand ? `（限${src.brand_name || src.brand}）` : ''}`;   // 2026-12-25 限定品牌的規則
    case 'dept': return `因為部門：${profile.dept_name || '你的部門'}`;
    case 'exception': return src.until ? `個別例外，到 ${shortDate(src.until)}` : '個別例外';
    case 'implied': return '因為能填稽核單';
    case 'acting': return '因為兼任店長';
    // 薪酬全部門市的部門身分（Perms.gs PERM_PAYROLL_ALL_DEPTS；財務部 2026-11-17、人資部與管理部 2026-12-25）
    case 'fin': return src.via === 'extra' ? '因為兼任財務部' : '因為財務部';
    case 'hr': return src.via === 'extra' ? '因為兼任人資部' : '因為人資部';
    case 'mgmt': return src.via === 'extra' ? '因為兼任管理部' : '因為管理部';
    case 'role': return '系統角色';
    default: return String(src.source || '');
  }
}
/** permWho 一個人的結果 → [{perm, name, texts}]（一個功能一列） */
export function whoLines(item) {
  const order = [];
  const by = {};
  (item.sources || []).forEach((s) => {
    if (HIDDEN_PERMS[s.perm]) return;
    if (!by[s.perm]) { by[s.perm] = { perm: s.perm, name: featureName(s.perm), texts: [] }; order.push(s.perm); }
    const t = sourceText(s, item);
    if (by[s.perm].texts.indexOf(t) === -1) by[s.perm].texts.push(t);
  });
  return order.map((p) => by[p]);
}

/** 儲存失敗的中文（preview 與正式送出共用） */
export function saveErrorText(res) {
  return errorText(res);
}

/** 稽核範圍白話（同 modules/me/perm-block.js 的 scopeText） */
export function scopeLabel(scope, perms) {
  if (scope === 'all') return '全部店';
  if (Array.isArray(scope)) {
    const has = (p) => (perms || []).indexOf(p) !== -1;
    if (has('audit.read.brand')) return `自己品牌 ${scope.length} 家`;
    return scope.length ? '自己店' : '自己店（還沒對照稽核店）';
  }
  return '';
}

// ============================================================
// 2026-12-22 改外觀（只改畫面；第 5 批【權限設定】）：分組、摘要文字、例外清單分段、共用樣式與固定底列／「⋯」選單的量測
// ============================================================

/**
 * 功能碼 → 手機「功能」頁的工作分類（＝各模組 manifest 的 `work`，名稱取自 platform/config.js WORK_GROUPS；只讀不改）。
 * 對照：稽核四碼＝audit-stock／audit-ops（store）、宿舍＝dorm（people）、同仁名單＝staff（people）、人員管理／權限設定／小幫手管理＝system、
 * 考勤兩碼＝attendance（people）、薪酬＝payroll（people）、收支／貨單／損益／調撥／匯款＝money、績效評核＝eval（people）、營運巡檢＝inspection（store）、
 * 公告管理＝bulletin（self）、收支作廢＝門市營運 storeops（store）、年度計畫兩碼＝mktplan（store）。test/perms-ui.test.mjs 逐一比對 manifest（有 manifest requires 的碼）。
 * 對不到的碼（例如後端新增、這裡還沒登記）自成「其他」一組，不會漏掉任何開關。
 */
export const PERM_WORK = {
  'audit.read.own': 'store', 'audit.read.brand': 'store', 'audit.read': 'store', 'audit.write': 'store',
  'dorm.read': 'people', 'dorm.write': 'people',
  'platform.staff': 'people', 'platform.users': 'system', 'platform.permmap': 'system',
  'store.void': 'store', 'att.extra': 'people', 'att.void': 'people', 'payroll.write': 'people',
  'cashbook.write': 'money', 'platform.bulletin': 'self', 'platform.purchase': 'money',
  'pnl.read': 'money', 'pnl.write': 'money', 'pnl.admin': 'money', 'transfer.write': 'money',
  'platform.eval-manage': 'people', 'platform.eval-brand': 'people', 'platform.eval-all': 'people', 'platform.eval-admin': 'people',
  'platform.insp-do': 'store', 'platform.insp-own': 'store', 'platform.insp-brand': 'store', 'platform.insp-all': 'store', 'platform.insp-bank': 'store',
  'platform.insp-void': 'store', 'platform.remit': 'money', 'platform.aihelp': 'system',
  'platform.mktplan-view': 'store', 'platform.mktplan-edit': 'store'
};
/** 分組標題（短名；順序＝platform/config.js WORK_GROUPS：人、店、錢、系統設定、公告與我；最後是沒登記的「其他」） */
export const WORK_GROUP_TITLES = [
  { id: 'people', title: '人', hint: '同仁、出勤、班表' },
  { id: 'store', title: '店', hint: '營運、檢查' },
  { id: 'money', title: '錢', hint: '單據、帳' },
  { id: 'system', title: '系統設定', hint: '' },
  { id: 'self', title: '公告與我', hint: '' },
  { id: 'other', title: '其他', hint: '' }
];

/** featureRows 的結果 → [{ id, title, rows }]（沒有列的組不出現；每一列都會在某一組裡，一列不少） */
export function featureGroups(rows) {
  const by = {};
  (rows || []).forEach((r) => {
    const g = PERM_WORK[r.perm] || 'other';
    (by[g] = by[g] || []).push(r);
  });
  return WORK_GROUP_TITLES.filter((g) => by[g.id] && by[g.id].length).map((g) => ({ id: g.id, title: g.title, hint: g.hint, rows: by[g.id] }));
}

/** 這個身分目前（含畫面暫存）開了幾項 */
export function onCount(data, pending, key) {
  return featureRows(data).filter((r) => isOn(data, pending, key, r.perm)).length;
}

/**
 * 固定底列的文字（2026-12-23：只要有未存改動，一律寫出是哪個身分，因為「看名單再儲存」會一次送出所有身分的未存改動）。
 * 單一身分：「改了 1 項：店長・看宿舍清單 關 → 開」；多個身分依身分分組：「店長・看宿舍清單 關 → 開、公告管理 關 → 開；計時同仁・公告管理 關 → 開」。
 * 超過 2 項只列前 2 項，後面接「…等 N 項」（N＝全部項數）；完整清單在 full。
 * selKey＝目前選取的身分；未存改動裡有不是這個身分的項目時 others＝true、notice＝「含其他身分的改動，儲存會一起送出」。
 * 回 { count, text（整句，不含 notice）, head（改了 N 項）, detail, full, who（涉及的身分名陣列）, whoText（手機第二行：身分名或「N 個身分」）, others, notice, groups }；沒有改動 count＝0。
 */
export const BAR_NOTICE = '含其他身分的改動，儲存會一起送出';
export const BAR_SHOW = 2;
export function changeBarText(data, changes, selKey) {
  const list = changes || [];
  if (!list.length) return { count: 0, text: '', head: '', detail: '', full: '', who: [], whoText: '', others: false, notice: '', groups: [] };
  const order = [];
  const by = {};
  list.forEach((c) => {
    if (!by[c.key]) { by[c.key] = { key: c.key, name: identityName(data, c.key), items: [] }; order.push(c.key); }
    by[c.key].items.push(c);
  });
  const groups = order.map((k) => by[k]);
  const one = (c) => `${featureName(c.perm)} ${c.on ? '關 → 開' : '開 → 關'}`;
  const render = (cap) => {
    let left = cap;
    const parts = [];
    for (const g of groups) {
      if (left <= 0) break;
      const take = g.items.slice(0, left);
      left -= take.length;
      parts.push(`${g.name}・${take.map(one).join('、')}`);
    }
    return parts.join('；');
  };
  const head = `改了 ${list.length} 項`;
  const more = list.length > BAR_SHOW;
  const detail = `：${render(BAR_SHOW)}${more ? `…等 ${list.length} 項` : ''}`;
  const who = groups.map((g) => g.name);
  const others = selKey !== undefined && list.some((c) => c.key !== selKey);
  return {
    count: list.length, text: head + detail, head, detail,
    full: `${head}：${render(list.length)}`, who,
    whoText: who.length <= 2 ? who.join('、') : `${who.length} 個身分`,
    others, notice: others ? BAR_NOTICE : '', groups
  };
}

/** 今天（台北）YYYY-MM-DD */
export function taipeiToday(now) {
  const d = now instanceof Date ? now : new Date();
  try { return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }); } catch (e) { return d.toISOString().slice(0, 10); }
}
/** 到期日離今天幾天（沒有到期日回 null；今天到期＝0；已過＝負數） */
export function daysLeft(until, today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(until || ''));
  const t = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(today || taipeiToday()));
  if (!m || !t) return null;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(+t[1], +t[2] - 1, +t[3])) / 86400000);
}
/** 個別例外分段：有效＝生效中（沒撤銷、沒過期）；其餘（過期、已撤銷）另一段 */
export function exSegments(items) {
  const live = [];
  const other = [];
  sortExItems(items).forEach((x) => { (exStatus(x).dim ? other : live).push(x); });
  return { live, other };
}
/** 個別例外搜尋：姓名、編號、功能名稱（含門市）、原因都找得到；q 空＝全部 */
export function exMatches(x, q, nameOf) {
  const t = String(q || '').trim().toLowerCase();
  if (!t) return true;
  return [x.name, x.emp_no, x.note, nameOf ? nameOf(x.perm) : x.perm].some((s) => String(s || '').toLowerCase().indexOf(t) !== -1);
}

/**
 * 第 4 點：後端 permExList（permAcExAuth_）放行誰＝admin，或「在職的人資部（主要部門 hr）總監（hm）且有 platform.permmap」。
 * 前端 manifest 的分頁只能依權限碼顯示（platform.permmap），分不出「人資部總監」與「其他有 platform.permmap 的人」，
 * 所以分頁一律顯示、進去由後端判；這個函式只用在「沒有權限」畫面的說明文字與測試表。
 */
export function exAccessOf(user, profile) {
  if (user && user.role === 'admin') return { allowed: true, why: 'admin' };
  const p = profile || {};
  if (user && user.role === 'staff' && p.status === 'active' && p.dept === 'hr' && p.title === 'hm') return { allowed: true, why: 'hr-head' };
  return { allowed: false, why: 'not-hr-head' };
}
/** 「沒有權限」畫面的一句白話（後端回 no_perm 時用；其他錯誤照後端文字） */
export function noPermText(res, what) {
  const code = codeOf(res);
  if (code === 'no_perm' || (res && res.error === '沒有權限')) {
    return what === 'ex'
      ? '你的帳號可以看「對照表」，但「個別例外」只有系統管理員與人資部總監能用。要設例外請找他們；對照表分頁不受影響。'
      : '你的帳號沒有這個分頁的權限。要用請找系統管理員。';
  }
  return '';
}

// ---------------------------------------------------------------------------
// 共用樣式（掛 .pu-root；每個分頁自己放進畫面，順序：先 <style> 再內容）
// ---------------------------------------------------------------------------
const PU_H = 'var(--hairline, var(--line))';
export const PU_CSS = `
.pu-root{display:flex;flex-direction:column;gap:12px;min-width:0;padding-bottom:var(--pu-fab-h,0px)}
.pu-root *{box-sizing:border-box}
.pu-root [hidden]{display:none!important}
.pu-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.pu-tb{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pu-sp{flex:1 1 0;min-width:0}
.pu-searchw{position:relative;display:inline-flex;width:320px;max-width:100%;color:var(--muted)}
.pu-searchw svg{position:absolute;left:11px;top:50%;width:16px;height:16px;margin-top:-8px;pointer-events:none}
.pu-search{width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.pu-search::placeholder{color:var(--muted);opacity:1}
.pu-search:focus-visible,.pu-in:focus-visible,.pu-link:focus-visible,.pu-dots:focus-visible,.pu-role:focus-visible,.pu-sw:focus-visible,.pu-seg button:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.pu-btn{height:38px;white-space:nowrap}
.pu-link{appearance:none;-webkit-appearance:none;border:0;background:none;padding:6px 2px;color:var(--brand);font:inherit;font-size:calc(14.5px * var(--fz));font-weight:600;cursor:pointer;white-space:nowrap}
.pu-link:hover{text-decoration:underline}
.pu-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);min-width:0}
.pu-note{margin:0;font-size:calc(14px * var(--fz));line-height:1.6;color:var(--muted);overflow-wrap:anywhere}
.pu-empty{margin:0;padding:26px 16px;text-align:center;color:var(--muted);font-size:calc(14.5px * var(--fz))}
.pu-msg{padding:18px 16px;font-size:calc(15px * var(--fz));line-height:1.6;overflow-wrap:anywhere}
.pu-msg b{display:block;margin-bottom:4px;font-size:calc(16px * var(--fz))}
.pu-help{padding:14px 16px;border:1px solid ${PU_H};border-radius:14px;background:var(--card)}

/* ---- 兩段切換（有效／過期、已撤銷） ---- */
.pu-seg{display:inline-flex;gap:2px;padding:3px;border-radius:11px;background:color-mix(in srgb, var(--ink) 8%, transparent);max-width:100%}
.pu-seg button{appearance:none;-webkit-appearance:none;height:32px;padding:0 14px;border:0;border-radius:8px;background:transparent;color:var(--muted);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.pu-seg button.is-on{background:var(--card);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.14)}

/* ---- 「⋯」選單 ---- */
.pu-dw{position:relative;display:inline-flex;flex:0 0 auto}
.pu-dots{appearance:none;-webkit-appearance:none;display:grid;place-items:center;width:40px;height:40px;padding:0;border:0;border-radius:10px;background:transparent;color:var(--muted);font:inherit;font-size:calc(20px * var(--fz));line-height:1;letter-spacing:1px;cursor:pointer}
.pu-dots:hover,.pu-dots[aria-expanded="true"]{background:color-mix(in srgb, var(--ink) 8%, transparent);color:var(--ink)}
.pu-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:40;display:flex;flex-direction:column;min-width:150px;padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float)}
.pu-menu.is-up{top:auto;bottom:calc(100% + 4px)}
.pu-mi{appearance:none;-webkit-appearance:none;height:42px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;white-space:nowrap;cursor:pointer}
.pu-mi:hover,.pu-mi:focus-visible{background:color-mix(in srgb, var(--ink) 7%, transparent);outline:0}
.pu-mi.is-danger{color:var(--danger)}

/* ---- 欄位 ---- */
.pu-in{display:block;width:100%;min-width:0;height:40px;padding:0 11px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz))}
.pu-in.is-need{border-color:color-mix(in srgb, var(--danger) 55%, var(--line));background:var(--danger-light)}
.pu-tag{display:inline-block;padding:2px 10px;border-radius:999px;background:color-mix(in srgb, var(--ink) 8%, transparent);color:var(--muted);font-size:calc(12.5px * var(--fz));font-weight:600;line-height:1.5;white-space:nowrap}
.pu-tag.is-ok{background:var(--ok-light);color:var(--ok)}
.pu-tag.is-add{background:var(--brand-light);color:var(--brand-dark, var(--brand))}
.pu-tag.is-del{background:var(--danger-light);color:var(--danger)}
.pu-tag.is-warn{background:var(--warn-light);color:var(--warn)}
.pu-tag.is-bad{background:var(--danger-light);color:var(--danger)}

/* ---- 對照表：左身分、右開關 ---- */
.pu-grid{display:grid;grid-template-columns:280px minmax(0,1fr);gap:16px;align-items:start}
.pu-roles{padding:6px 0;max-height:calc(100vh - 210px);overflow-y:auto}
.pu-rg-t{padding:10px 16px 4px;font-size:calc(12.5px * var(--fz));font-weight:700;color:var(--muted);letter-spacing:.04em}
.pu-role{appearance:none;-webkit-appearance:none;display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:42px;padding:0 16px;border:0;border-left:3px solid transparent;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;cursor:pointer}
.pu-role small{color:var(--muted);font-size:calc(13px * var(--fz));white-space:nowrap}
.pu-role:hover{background:var(--bg)}
.pu-role.is-active{background:var(--brand-light);border-left-color:var(--brand);font-weight:700}
.pu-dirty{color:var(--brand);font-size:calc(11px * var(--fz))}
.pu-rolesel{display:none}
.pu-panel{min-width:0}
.pu-ph{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;padding:14px 16px;border-bottom:1px solid ${PU_H}}
.pu-ph b{font-size:calc(17px * var(--fz))}
.pu-ph span{color:var(--muted);font-size:calc(13.5px * var(--fz))}
.pu-gt{padding:9px 16px;background:var(--bg);color:var(--muted);font-size:calc(13px * var(--fz));font-weight:700;border-top:1px solid ${PU_H};border-bottom:1px solid ${PU_H}}
.pu-ph + .pu-gt{border-top:0}
.pu-row{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:60px;padding:10px 16px;border-bottom:1px solid ${PU_H}}
.pu-row:last-of-type{border-bottom:0}
.pu-rt{min-width:0;display:flex;flex-direction:column;gap:2px}
.pu-rt b{font-size:calc(15.5px * var(--fz));font-weight:700;overflow-wrap:anywhere}
.pu-rd{font-size:calc(13.5px * var(--fz));color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.pu-also{font-size:calc(13px * var(--fz));color:var(--warn);overflow-wrap:anywhere}
.pu-lock{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;background:var(--warn-light);color:var(--warn);font-size:calc(12px * var(--fz));font-weight:600;white-space:nowrap;vertical-align:1px}
.pu-sw{flex:0 0 auto;position:relative;width:48px;height:28px;border:0;border-radius:999px;background:var(--line);cursor:pointer;padding:0}
.pu-sw::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--card);box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}
.pu-sw.is-on{background:var(--ok)}
.pu-sw.is-on::after{left:23px}
.pu-sw.is-changed{box-shadow:0 0 0 3px var(--brand-light)}
.pu-sw:disabled{opacity:.45;cursor:not-allowed}
.pu-savebar{position:sticky;bottom:var(--pu-nav,0px);z-index:6;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:12px 16px;padding-right:calc(16px + var(--pu-fab-r,0px));border-top:1px solid var(--line);background:var(--card);border-radius:0 0 14px 14px;box-shadow:0 -6px 14px rgba(0,0,0,.05)}
.pu-bmsg{flex:1 1 220px;min-width:0;font-size:calc(14px * var(--fz));color:var(--muted);overflow:hidden;white-space:nowrap}
.pu-bmsg.is-click{cursor:pointer;border-radius:8px}
.pu-bmsg.is-click:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.pu-bmsg b{color:var(--ink)}
.pu-bl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pu-bw{display:none}
.pu-bn{margin-top:2px;white-space:normal;color:var(--warn, var(--brand));font-weight:600;line-height:1.4}
.pu-bfull{flex:1 0 100%;max-height:min(34vh, 220px);overflow:auto;padding:8px 10px;border-radius:10px;background:color-mix(in srgb, var(--ink) 5%, transparent);font-size:calc(13.5px * var(--fz));line-height:1.6}
.pu-bg{display:flex;flex-wrap:wrap;gap:2px 10px}
.pu-bg b{flex:1 0 100%;color:var(--ink)}
.pu-bg span{color:var(--muted);overflow-wrap:anywhere}
.pu-bbtn{display:flex;gap:8px;flex:0 0 auto;margin-left:auto}
.pu-who{display:flex;flex-direction:column;gap:6px}
.pu-wi{padding:12px 16px;border-top:1px solid ${PU_H};font-size:calc(14px * var(--fz))}
.pu-wl{margin:4px 0 0;padding-left:1.2em}

/* ---- 個別例外：一筆一列 ---- */
.pu-ex-form{padding:16px;display:flex;flex-direction:column;gap:12px}
.pu-ex-form .card-title{margin:0}
.pu-ex-h,.pu-ex-r{display:grid;grid-template-columns:minmax(120px,.9fr) minmax(240px,1.7fr) minmax(0,1.5fr) minmax(112px,.8fr) 44px;gap:12px;align-items:center;padding:12px 16px}
.pu-ex-h{padding-top:10px;padding-bottom:10px;background:var(--bg);color:var(--muted);font-size:calc(12.5px * var(--fz));font-weight:700;border-radius:14px 14px 0 0}
.pu-ex-r{position:relative;border-top:1px solid ${PU_H}}
.pu-ex-r:has(.pu-menu:not([hidden])){z-index:20}   /* 過期、已撤銷的列有透明度（is-dim）會自成一層，不抬高的話展開的選單會被下一列蓋住 */
.pu-c-who{display:flex;flex-direction:column;gap:2px;min-width:0}
.pu-c-who b{font-size:calc(15.5px * var(--fz));overflow-wrap:anywhere}
.pu-sub{font-size:calc(12.5px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.pu-c-perm{display:flex;align-items:center;gap:8px;min-width:0;font-size:calc(14.5px * var(--fz))}
.pu-c-perm .pu-tag{flex:0 0 auto}
.pu-c-perm > span:last-child{min-width:0;overflow-wrap:anywhere}
.pu-c-note{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere;font-size:calc(14.5px * var(--fz))}
.pu-c-until{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:calc(14px * var(--fz))}
.pu-soon{color:var(--danger);font-size:calc(12.5px * var(--fz))}
.pu-c-act{display:flex;justify-content:flex-end}
.pu-m-k{display:none}

/* ---- 店別對照：一張表 ---- */
.pu-st-h,.pu-st-r{display:grid;grid-template-columns:minmax(150px,1.2fr) minmax(220px,1.6fr) 110px 76px;gap:12px;align-items:center;padding:10px 16px}
.pu-st-h{background:var(--bg);color:var(--muted);font-size:calc(12.5px * var(--fz));font-weight:700;border-radius:14px 14px 0 0}
.pu-st-r{padding-top:12px;padding-bottom:12px;border-top:1px solid ${PU_H}}
.pu-st-n{font-weight:700;font-size:calc(15.5px * var(--fz));overflow-wrap:anywhere}
.pu-st-c{display:flex;flex-direction:column;gap:8px;min-width:0}
.pu-selw{position:relative;display:flex;min-width:0}
.pu-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.pu-selw select{appearance:none;-webkit-appearance:none;width:100%;padding-right:34px;cursor:pointer}
.pu-st-s{min-width:0}
.pu-st-a{display:flex;justify-content:flex-end}
.pu-st-r .btn{height:36px;padding:0 14px}

/* ---- 權限異動：一筆一列 ---- */
.pu-au-r{display:grid;grid-template-columns:150px minmax(0,1fr) auto;gap:6px 14px;align-items:start;padding:13px 16px;border-top:1px solid ${PU_H}}
.pu-au-r:first-of-type{border-top:0}
.pu-au-t{font-size:calc(13.5px * var(--fz));color:var(--muted);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.pu-au-b{min-width:0;display:flex;flex-direction:column;gap:4px;font-size:calc(14.5px * var(--fz));overflow-wrap:anywhere}
.pu-au-w{font-size:calc(13px * var(--fz));color:var(--muted)}
.pu-au-x{display:flex;align-items:center;gap:8px;white-space:nowrap}
.pu-au-p{grid-column:1 / -1;margin:2px 0 0;padding:10px 14px 10px 28px;border-radius:10px;background:var(--bg);font-size:calc(14px * var(--fz))}
.pu-au-p li{margin:2px 0}

@media (max-width:860px){
  .pu-grid{grid-template-columns:minmax(0,1fr)}
  .pu-roles{display:none}
  .pu-rolesel{display:block}
  .pu-searchw{width:100%}
  .pu-tb > .pu-searchw{flex:1 1 100%}
  .pu-row{min-height:64px;padding:12px 14px}
  .pu-sw{width:52px;height:30px}
  .pu-sw::after{width:24px;height:24px}
  .pu-sw.is-on::after{left:25px}
  .pu-savebar{padding-left:14px}
  .pu-bmsg{flex:1 1 100%}
  .pu-bl{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2}
  .pu-bmsg .pu-bd{display:none}
  .pu-bmsg .pu-bw{display:inline}
  .pu-ex-h,.pu-st-h{display:none}
  .pu-ex-r{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"who until" "perm perm" "note note";gap:6px 10px;padding:13px 14px}
  .pu-ex-r .pu-c-who{grid-area:who}
  .pu-ex-r .pu-c-until{grid-area:until;align-items:flex-end;text-align:right}
  .pu-ex-r .pu-c-perm{grid-area:perm}
  .pu-ex-r .pu-c-note{grid-area:note;color:var(--muted);font-size:calc(13.5px * var(--fz))}
  .pu-ex-r .pu-c-act{grid-area:until;justify-self:end;align-self:start;display:none}
  .pu-ex-r.has-act{grid-template-columns:minmax(0,1fr) auto auto;grid-template-areas:"who until act" "perm perm perm" "note note note"}
  .pu-ex-r.has-act .pu-c-act{grid-area:act;display:flex}
  .pu-st-r{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"n s" "c c" "a a";gap:8px 10px;padding:13px 14px}
  .pu-st-r .pu-st-n{grid-area:n}
  .pu-st-r .pu-st-s{grid-area:s;justify-self:end}
  .pu-st-r .pu-st-c{grid-area:c}
  .pu-st-r .pu-st-a{grid-area:a;justify-content:stretch}
  .pu-st-r .pu-st-a .btn{width:100%}
  .pu-au-r{grid-template-columns:minmax(0,1fr) auto;padding:13px 14px}
  .pu-au-r .pu-au-t{grid-column:1}
  .pu-au-r .pu-au-b{grid-column:1 / -1}
  .pu-au-r .pu-au-x{grid-column:2;grid-row:1}
}
`;

// ---------------------------------------------------------------------------
// 固定底列與「⋯」選單的量測（平台沒有給底部分頁列、小幫手浮動鈕的尺寸變數，用 JS 量實際位置；量不到就不留白）
// ---------------------------------------------------------------------------
/** 小幫手浮動鈕（平台殼 platform/helper 畫的 .aih-fab；沒有就是 null） */
function fabEl() {
  return typeof document !== 'undefined' && typeof document.querySelector === 'function' ? document.querySelector('[data-role="aih-fab"]') : null;
}
function visibleRect(node) {
  if (!node || typeof node.getBoundingClientRect !== 'function') return null;
  const r = node.getBoundingClientRect();
  if (!r || !r.width || !r.height) return null;
  return r;
}
/**
 * 量 .m-tabs（手機底部分頁列）與 .aih-fab（小幫手浮動鈕），寫到 root 的變數：
 *   --pu-nav    手機底部分頁列高度（沒有＝0px，固定底列貼在它上面）
 *   --pu-fab-h  浮動鈕佔掉的視窗底部高度（浮動鈕在分頁列範圍內時只算超出的部分；沒有浮動鈕＝0px，不留白）
 *   --pu-fab-r  每條固定底列（root 內 [data-pu-bar]）右邊要讓出的寬度（只有「貼在視窗底時會跟浮動鈕重疊」才讓；沒有＝0px）
 * 視窗大小、分頁列／浮動鈕出現或變大小時重量。回傳拆掉監聽的函式。
 */
export function puTrack(root) {
  if (typeof document === 'undefined' || !root || !root.style || typeof root.style.setProperty !== 'function') return () => {};
  const win = typeof window !== 'undefined' ? window : null;
  let raf = 0;
  let ro = null;
  let watched = [];
  function apply() {
    raf = 0;
    const tabs = visibleRect(document.querySelector('.m-tabs'));
    const nav = tabs ? tabs.height : 0;
    const vh = (win && win.innerHeight) || 0;
    root.style.setProperty('--pu-nav', Math.round(nav * 100) / 100 + 'px');
    const fab = visibleRect(fabEl());
    const covered = fab ? Math.max(0, vh - fab.top - nav) : 0;   // 浮動鈕在視窗底部佔掉的高度，扣掉分頁列本來就佔的
    root.style.setProperty('--pu-fab-h', fab ? Math.round(covered + (covered ? 12 : 0)) + 'px' : '0px');
    root.querySelectorAll('[data-pu-bar]').forEach((bar) => {
      let reserve = 0;
      const br = visibleRect(bar);
      if (fab && br) {
        const stuckBottom = vh - nav;
        const stuckTop = stuckBottom - br.height;
        const overlapY = fab.bottom > stuckTop && fab.top < stuckBottom;
        if (overlapY && fab.left < br.right) reserve = Math.max(0, br.right - fab.left + 10);
      }
      bar.style.setProperty('--pu-fab-r', Math.round(reserve) + 'px');
    });
  }
  function schedule() {
    if (raf) return;
    raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(apply) : (apply(), 0);
  }
  function watch() {
    if (typeof ResizeObserver !== 'function') return;
    if (!ro) ro = new ResizeObserver(schedule);
    watched.forEach((n) => ro.unobserve(n));
    watched = [document.querySelector('.m-tabs'), fabEl()].filter(Boolean).concat(Array.from(root.querySelectorAll('[data-pu-bar]')));
    watched.forEach((n) => ro.observe(n));
  }
  const onResize = () => { watch(); schedule(); };
  if (win) win.addEventListener('resize', onResize);
  // 小幫手按鈕是殼在背景問完狀態才加進畫面的（也可能被關掉）→ 看 body 底下有沒有增減
  let mo = null;
  if (typeof MutationObserver === 'function' && document.body) {
    mo = new MutationObserver(() => { watch(); schedule(); });
    mo.observe(document.body, { childList: true, subtree: true });
  }
  watch();
  apply();
  return function stop() {
    if (win) win.removeEventListener('resize', onResize);
    if (mo) mo.disconnect();
    if (ro) ro.disconnect();
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
  };
}

/** 「⋯」選單的 HTML：items＝[{ text, act, attrs（已跳脫的 data-… 字串）, danger }]；點「⋯」才展開（puBindMenus） */
export function puMenuHtml(label, items) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<span class="pu-dw"><button type="button" class="pu-dots" data-role="menu-btn" aria-label="${esc(label || '更多動作')}" aria-haspopup="menu" aria-expanded="false">⋯</button>`
    + `<div class="pu-menu" role="menu" hidden>${items.map((it) => `<button type="button" role="menuitem" class="pu-mi${it.danger ? ' is-danger' : ''}" data-act="${esc(it.act)}"${it.attrs ? ' ' + it.attrs : ''}>${esc(it.text)}</button>`).join('')}</div></span>`;
}
/**
 * 在 root 底下接「⋯」選單：點「⋯」開關、點別處或按 Esc 收起、點選項後收起（選項自己的 data-act 由各分頁的 click 處理）。
 * 展開時量位置：下面放不下（被手機底部分頁列、小幫手浮動鈕或視窗底蓋住）就向上展開。回傳拆掉監聽的函式。
 */
export function puBindMenus(root) {
  let openWrap = null;
  function close() {
    if (!openWrap) return;
    const m = openWrap.querySelector('.pu-menu');
    const b = openWrap.querySelector('[data-role="menu-btn"]');
    if (m) m.hidden = true;
    if (b) b.setAttribute('aria-expanded', 'false');
    openWrap = null;
  }
  function open(wrap) {
    close();
    const m = wrap.querySelector('.pu-menu');
    const b = wrap.querySelector('[data-role="menu-btn"]');
    if (!m || !b) return;
    m.hidden = false;
    m.className = 'pu-menu';
    b.setAttribute('aria-expanded', 'true');
    const br = b.getBoundingClientRect();
    const mh = m.offsetHeight || m.querySelectorAll('.pu-mi').length * 44 + 14;
    const mw = m.offsetWidth || 160;
    const vh = window.innerHeight;
    const tabs = visibleRect(document.querySelector('.m-tabs'));
    let limit = vh - (tabs ? tabs.height : 0) - 8;
    const fab = visibleRect(fabEl());
    // 選單靠右對齊「⋯」；浮動鈕若在選單正下方（水平有重疊），可用的底線就是浮動鈕上緣
    if (fab && fab.left < br.right && fab.right > br.right - mw) limit = Math.min(limit, fab.top - 8);
    if (br.bottom + 4 + mh > limit && br.top - 4 - mh >= 0) m.className = 'pu-menu is-up';
    const first = m.querySelector('.pu-mi');
    if (first && first.focus) first.focus();
    openWrap = wrap;
  }
  const onClick = (ev) => {
    const btn = ev.target.closest ? ev.target.closest('[data-role="menu-btn"]') : null;
    if (btn && root.contains(btn)) {
      const wrap = btn.parentNode;
      if (openWrap === wrap) close(); else open(wrap);
      return;
    }
    if (openWrap && !(ev.target.closest && ev.target.closest('.pu-dw') === openWrap)) close();
    else if (openWrap && ev.target.closest && ev.target.closest('.pu-mi')) close();
  };
  const onKey = (ev) => { if (ev.key === 'Escape' && openWrap) { const b = openWrap.querySelector('[data-role="menu-btn"]'); close(); if (b && b.focus) b.focus(); } };
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  return function unbind() {
    close();
    document.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKey);
  };
}
/** 搜尋框的放大鏡圖示 */
export const PU_SEARCH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
