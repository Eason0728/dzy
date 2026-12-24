/**
 * modules/me/perm-block.js — 「我能用的功能」（個人帳號第二期，docs/permissions/spec.md §7.2）
 * 呼叫 myPerms：enabled:false（開關沒開）時整塊不顯示。純文字函式另外 export，node 測試直接用。
 */
'use strict';

const NAMES = {
  'audit.read.own': '看自己店稽核', 'audit.read.brand': '看自己品牌稽核', 'audit.read': '看全部店稽核',
  'audit.write': '填稽核單與門市管理', 'dorm.read': '看宿舍清單', 'dorm.write': '宿舍建約點交',
  'platform.staff': '同仁名單', 'platform.users': '人員管理', 'platform.permmap': '改權限對照表',
  'platform.permex': '個別例外', 'platform.review': '待審核', 'platform.unitstaff': '我的單位', 'platform.bulletin': '公告管理', '*': '全部功能'
};
/** 技術性的碼，不列給同仁看 */
const HIDDEN = { 'platform.login': true, 'platform.self': true };

function shortDate(d) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(d || ''));
  return m ? `${Number(m[1])}/${Number(m[2])}` : String(d || '');
}

/** 單一來源的白話。profile＝myProfile 的資料（title_name／dept_name） */
export function sourceText(src, profile) {
  profile = profile || {};
  switch (src.source) {
    case 'title': return `因為職稱：${profile.title_name || '你的職稱'}${src.brand ? `（限${src.brand_name || src.brand}）` : ''}`;   // 2026-12-25 限定品牌的規則
    case 'dept': return `因為部門：${profile.dept_name || '你的部門'}`;
    case 'exception': return src.until ? `個別例外，到 ${shortDate(src.until)}` : '個別例外';
    case 'implied': return '因為能填稽核單';
    case 'acting': return '因為兼任店長';
    case 'fin': return src.via === 'extra' ? '因為兼任財務部' : '因為財務部';   // 2026-11-17 財務部身分＝薪酬全部門市
    case 'hr': return src.via === 'extra' ? '因為兼任人資部' : '因為人資部';   // 2026-12-25 人資部、管理部（全部職稱）也是薪酬全部門市（Perms.gs PERM_PAYROLL_ALL_DEPTS）
    case 'mgmt': return src.via === 'extra' ? '因為兼任管理部' : '因為管理部';
    case 'role': return '系統角色';
    default: return String(src.source || '');
  }
}

/** 稽核範圍：'all' | 'none' | [店代碼] */
export function scopeText(scope, perms) {
  if (scope === 'all') return '全部店';
  if (Array.isArray(scope)) {
    const has = (p) => (perms || []).indexOf(p) !== -1;
    if (has('audit.read.brand')) return `自己品牌 ${scope.length} 家`;
    return scope.length ? '自己店' : '自己店（還沒對照稽核店）';
  }
  return '';
}

/** 把 myPerms 的 items 合併成「一個功能一列」：[{perm, name, texts:[來源白話]}] */
export function permLines(items, profile) {
  const order = [];
  const by = {};
  (items || []).forEach((it) => {
    if (HIDDEN[it.perm]) return;
    if (!by[it.perm]) { by[it.perm] = { perm: it.perm, name: NAMES[it.perm] || it.name_zh || it.perm, texts: [] }; order.push(it.perm); }
    const t = sourceText(it, profile);
    if (by[it.perm].texts.indexOf(t) === -1) by[it.perm].texts.push(t);
  });
  return order.map((p) => by[p]);
}

// ============================================================
// 2026-12-22 改外觀（只改畫面）：依「公告與我／人／店／錢（／系統設定）」分組的小標籤，取代每列都寫「系統角色」的長表。
// 分組＝這項功能（權限碼）掛在哪個模組：模組 manifest 的 work 欄位（platform/config.js WORK_GROUPS），只讀不改；
// 對不到模組的（例如「全部功能」）放在最後的「其他」。來源說明（因為職稱、因為兼任店長、因為財務部、個別例外…）寫在標籤小字，
// 「系統角色」只有這一個來源時不佔版面，放在 title 裡。
// ============================================================

const GROUP_ORDER = ['self', 'people', 'store', 'money', 'system'];

/** 讀所有模組的 manifest（registry）與 WORK_GROUPS，算出 {權限碼: work 代碼}、{work: 組名}；讀不到回 null（畫面退回不分組） */
export async function loadWorkInfo() {
  try {
    const reg = await import('../../platform/registry.js');
    const cfg = await import('../../platform/config.js');
    const map = {};
    const put = (perm, work) => { if (perm && work && !map[perm]) map[perm] = work; };
    const mans = [];
    for (const entry of reg.MODULES) {
      try { const m = (await entry.load()).default; if (m) mans.push(m); } catch (e) { /* 單一模組讀不到就略過 */ }
    }
    mans.forEach((m) => (Array.isArray(m.requires) ? m.requires : []).forEach((p) => put(p, m.work)));
    mans.forEach((m) => (Array.isArray(m.views) ? m.views : []).forEach((v) => (Array.isArray(v.requires) ? v.requires : []).forEach((p) => put(p, m.work))));
    const names = {};
    (cfg.WORK_GROUPS || []).forEach((g) => { names[g.id] = String(g.name || g.id).split('：')[0]; });
    return { map, names };
  } catch (e) { return null; }
}

/** 一顆標籤：功能名稱＋來源小字（只有「系統角色」時不顯示小字，全部來源放 title） */
function chipHtml(l, esc) {
  const shown = l.texts.filter((t) => t !== '系統角色');
  return `<span class="me-chip" data-role="my-perm" data-perm="${esc(l.perm)}" title="${esc(l.name + '：' + l.texts.join('、'))}">${esc(l.name)}${shown.length ? `<small>${esc(shown.join('、'))}</small>` : ''}</span>`;
}

/** 組出整塊 HTML；不顯示時回 ''。work＝loadWorkInfo() 的結果（沒帶就不分組） */
export function permBlockHtml(data, profile, esc, work) {
  if (!data || data.enabled === false) return '';
  const lines = permLines(data.items, profile);
  const perms = (data.items || []).map((i) => i.perm);
  const scope = scopeText(data.audit_scope, perms);
  const groups = {};
  lines.forEach((l) => { const w = (work && work.map && work.map[l.perm]) || 'other'; (groups[w] = groups[w] || []).push(l); });
  const order = GROUP_ORDER.concat(Object.keys(groups).filter((w) => GROUP_ORDER.indexOf(w) === -1 && w !== 'other'), ['other']).filter((w) => groups[w]);
  const named = order.length > 1 || (order.length === 1 && order[0] !== 'other');
  const body = lines.length
    ? order.map((w) => `<div class="me-pg" data-role="my-perm-group" data-work="${esc(w)}">${named ? `<div class="me-pgt">${esc(w === 'other' ? '其他' : ((work && work.names && work.names[w]) || w))}</div>` : ''}<div class="me-chips">${groups[w].map((l) => chipHtml(l, esc)).join('')}</div></div>`).join('')
    : '<p class="me-note me-pf">目前沒有額外的功能。</p>';
  return `<div class="me-card" data-role="my-perms">
    <div class="me-ph2">我能用的功能${lines.length ? `　<span class="me-muted">${lines.length} 項</span>` : ''}</div>
    ${body}
    ${scope ? `<p class="me-note me-pf" data-role="my-scope">稽核範圍：${esc(scope)}</p>` : ''}
  </div>`;
}

/** 在 profile 頁補上這一塊（host＝右邊的空位）；失敗或沒開就什麼都不做 */
export async function mountPermBlock(host, ctx, profile, isAlive) {
  let r;
  try { r = await ctx.api.call('me', 'myPerms', {}); } catch (e) { return; }
  if (!r || !r.ok || r.dryrun || (isAlive && !isAlive())) return;
  const work = await loadWorkInfo();
  if (isAlive && !isAlive()) return;
  const html = permBlockHtml(r.data, profile, ctx.fmt.esc, work);
  if (!html) return;
  const old = host.querySelector('[data-role="my-perms"]');
  if (old) old.remove();
  host.insertAdjacentHTML('beforeend', html);
}
