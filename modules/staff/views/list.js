/**
 * modules/staff/views/list.js — 同仁名單（後台，docs/personnel/spec.md §6.3／§7.5）
 *
 * 2026-12-22 改外觀（只改畫面，動作與請求不變）：工具列一排（搜尋、品牌、單位、新增）、黃色待確認卡、
 * 篩選標籤、一列一人（單位・職稱一行、只標不正常的狀態）、點一列在右邊開 360px 資料面板，
 * 所有按鈕（data-act 與動作都沒改）依「常用／帳號／離職或停用」放在面板裡。手機（≤860px）一人一張卡，點了開全螢幕面板。
 * 個資（生日、手機、地址）預設收合，勾「顯示生日、手機、地址」才展開（防旁人偷看螢幕）。
 * 確認開通前固定提醒「打電話給本人核對」（防冒用的人工核對點，Fable 設計審第 14 條）。
 */
'use strict';

import { unitRank } from '../../staff-shared/unit-order.js';
import { orgFieldsHtml, bindOrgFields, readOrgFields } from '../../staff-shared/org-fields.js';
import { personFilter, ymd, leaveLabel } from '../../staff-shared/clock-lib.js';
import { clockTagsHtml, clockButtonsHtml, isClockAct, handleClockAct, openAddFlow } from '../../staff-shared/clock-ui.js';
import { STAFF_CSS } from './list-cards.js';
import { CHECKLIST_TITLE, leaveChecklistItems, leaveChecklistHtml, fetchLeaveInfoBeforeDisable, fetchChecklistData, showLeaveChecklist } from '../../staff-shared/leave-checklist.js';

export const FILTERS = [
  ['todo', '待處理'], ['all', '全部'], ['unclaimed', '未開通'], ['pending', '待確認'],
  ['rejected', '已退回'], ['active', '已開通'], ['disabled', '已停用'], ['locked', '忘記密碼鎖住'],
  ['left', '已離職但打卡未停'], ['nohome', '沒有打卡編號'],
  ['overdue', '離職日已過未停用'], ['homestopped', '主店打卡被停'], ['flags', '需處理'],
  ['notopen', '還沒開通']
];
// 標籤那排放不下的篩選（改版前在下拉裡）：從這裡也叫得出來，邏輯與首頁提醒帶 ?f= 進來時相同
export const OTHER_FILTERS = ['todo', 'rejected', 'left', 'nohome', 'overdue', 'homestopped', 'flags'];
const FILTER_NAME = {};
FILTERS.map(([v, n]) => { FILTER_NAME[v] = n; return v; });
// 名單上方的篩選標籤（取代原本那行灰字）：值同 FILTERS，locked＝帳號鎖住（reset_locked）、notopen＝還沒開通（未開通＋待確認＋已退回）
export const TAGS = [['all', '全部'], ['active', '已開通'], ['notopen', '還沒開通'], ['locked', '帳號鎖住'], ['disabled', '已停用']];
const FLAG_TEXT = { unit_inactive: '所屬門市已停用', title_ladder: '職稱需重選', dept_inactive: '部門已停用', exec_misplaced: '建議改到鼎兆元總部／管理部' };
// LINE 重設密碼紀錄（apps-script/platform/LineAuth.gs 寫進 staff_log 的 line_* 事件；docs/line-auth/spec.md §6）
export const LINE_LOG_TEXT = { line_claim_ok: '用 LINE 送出開通（已停用）', line_reset_ok: '用 LINE 重設密碼', line_revoke: '停用 LINE', line_fail: '失敗' };
const CLOCK_TEXT = { updated: '會更新（補上一悟總部）', skipped: '不用更新', custom: '有自訂值，保留不動' };

// 資料面板的按鈕分組：每顆按鈕的 data-act 與動作都沒改，只決定放哪一組（沒有對應條件的按鈕本來就不會產生）
export const ACT_GROUPS = [
  ['common', '常用', ['confirm', 'reject', 'edit', 'add-home', 'link', 'line']],
  ['account', '帳號', ['unlock', 'rename-clock', 'rename', 'unclaim', 'enable', 'reinstate']],
  ['danger', '離職或停用', ['leave', 'leave-cancel', 'disable']]
];
const BTN_LABEL = {};   // 在 buttonsOf 裡順手記，測試與對照表用

/** 「單位・職稱」寫成一行：總部＝「總部・部門・職稱」，其他＝「品牌 單位・職稱」；品牌名已包含在單位名裡就不重複 */
export function orgLine(p, pre, units) {
  pre = pre || '';
  const brand = p[pre + 'brand_name'] || '';
  const unit = p[pre + 'unit_name'] || '';
  const dept = p[pre + 'dept_name'] || '';
  const title = p[pre + 'title_name'] || '';
  const code = p[pre + 'unit'] || '';
  const u = (units || []).find((x) => x.code === code);
  const hq = code === 'dzy-hq' || (u && u.ladder === 'hq');
  let place;
  if (hq) place = ['總部', dept];
  else if (!unit) place = [brand, dept];
  else if (!brand || unit.indexOf(brand) !== -1) place = [unit];
  else if (brand.indexOf(unit) !== -1) place = [brand];
  else place = [brand + ' ' + unit];
  const parts = place.filter(Boolean);
  if (title) parts.push(title);
  return parts.join('・');
}

/** 「10 分鐘前送出／今天 09:12 送出／昨天送出／12/20 送出」；時間字串看不懂就原樣（台北時間比台北時間） */
export function agoText(s, nowMs) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(String(s || ''));
  if (!m) return s ? `${s} 送出` : '';
  const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  const now = (nowMs === undefined ? Date.now() : nowMs) + 8 * 3600 * 1000;
  const mins = Math.floor((now - at) / 60000);
  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (t) => Math.floor(t / 86400000);
  if (mins >= 0 && mins < 60) return `${Math.max(mins, 1)} 分鐘前送出`;
  const dd = dayOf(now) - dayOf(at);
  if (m[4] === undefined) return dd === 0 ? '今天送出' : dd === 1 ? '昨天送出' : `${+m[2]}/${+m[3]} 送出`;
  if (dd === 0) return `今天 ${pad(m[4])}:${m[5]} 送出`;
  if (dd === 1) return '昨天送出';
  return `${+m[2]}/${+m[3]} 送出`;
}

/** 手機號碼預設遮住：0912••••31 */
export const maskPhone = (ph) => { const s = String(ph || ''); return s.length < 6 ? (s ? '••••' : '') : s.slice(0, 4) + '••••' + s.slice(-2); };

/** 單位下拉的選項 [[代碼, 顯示名稱]]；不同品牌有同名單位（例：兩個「新竹光復」）時前面加品牌名 */
export function unitOptions(staff) {
  const byCode = new Map();
  (staff || []).forEach((p) => { if (p.unit && !byCode.has(p.unit)) byCode.set(p.unit, p); });
  const rows = Array.from(byCode, ([code, p]) => ({ code, name: String(p.unit_name || code), brand: p.brand_name || '' }));
  const times = {};
  rows.forEach((r) => { times[r.name] = (times[r.name] || 0) + 1; });
  return rows.map((r) => [r.code, times[r.name] > 1 && r.brand ? `${r.brand} ${r.name}` : r.name])
    .sort((a, b) => unitRank(a[0]) - unitRank(b[0]) || a[1].localeCompare(b[1], 'zh-Hant'));
}

export function mountList(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  // 面板開著時按 Esc 關掉：監聽掛在 document、只在面板開著時存在，卸載或重掛時一定拆掉（掛在 el 上記錄，重掛才拆得到舊的）
  const dropDocEsc = () => {
    if (el.__stfDocEsc) { document.removeEventListener('keydown', el.__stfDocEsc); el.__stfDocEsc = null; }
    if (el.__stfFit && typeof window !== 'undefined' && window.removeEventListener) { window.removeEventListener('scroll', el.__stfFit); window.removeEventListener('resize', el.__stfFit); el.__stfFit = null; }
  };
  // 寬桌機（≥1340px）面板跟名單並排：高度只准用到視窗底，內容自己捲（不管面板現在離視窗頂多遠，最後一顆按鈕都捲得到）
  const fitPanel = () => {
    const pn = el.querySelector && el.querySelector('[data-role="panel"][data-open="1"]');
    if (!pn || typeof window === 'undefined' || !window.matchMedia) return;
    if (!window.matchMedia('(min-width: 1340px)').matches) { pn.style.maxHeight = ''; pn.style.top = ''; return; }
    // 頁頂固定的分頁列（殼的 view-nav，sticky top:0）會蓋住面板：面板黏住的位置＝分頁列實際高度＋間距（量 DOM）
    const nav = document.querySelector('[data-role="view-nav"]');
    const stick = (nav && nav.offsetHeight ? nav.offsetHeight : 0) + 12;
    pn.style.top = stick + 'px';
    const top = Math.max(pn.getBoundingClientRect().top, stick);
    pn.style.maxHeight = Math.max(240, Math.floor(window.innerHeight - top - 12)) + 'px';
  };
  if (typeof document !== 'undefined' && document.removeEventListener) dropDocEsc();
  const syncDocEsc = () => {
    if (typeof document === 'undefined' || !document.addEventListener) return;
    if (state.sel && !el.__stfDocEsc) {
      el.__stfDocEsc = (e) => {
        if (e.key !== 'Escape' || !state.sel) return;
        if (document.querySelector && document.querySelector('.dialog-overlay')) return;   // 模組對話框開著：Esc 歸對話框
        closePanel();
      };
      document.addEventListener('keydown', el.__stfDocEsc);
    }
    if (state.sel && !el.__stfFit && typeof window !== 'undefined' && window.addEventListener) {
      el.__stfFit = () => fitPanel();
      window.addEventListener('scroll', el.__stfFit, { passive: true });
      window.addEventListener('resize', el.__stfFit);
    }
    if (state.sel) fitPanel();
    if (!state.sel) dropDocEsc();
  };
  let staff = [];
  let org = { brands: [], units: [], depts: [], titles: [] };
  let showPrivate = false;
  const checks = new Map();          // 面板「離職還要人工確認的事」：emp_no → {data}|{loading}；重讀名單就清掉
  const checkClosed = new Set();     // 這次瀏覽按過「收起」的人
  const viewer = { isHq: true, isLead: false, user: ctx.user };
  const isAdmin = !!(ctx.user && ctx.user.role === 'admin');
  const canExtra = !!(ctx.can && ctx.can('platform.staff'));
  const state = { f: (ctx.params && ctx.params.f) || 'all', q: '', brand: '', unit: '', sel: '', pendAll: false, phoneShown: '' };

  el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';

  async function load() {
    const [r, o] = await Promise.all([ctx.api.call('staff', 'staffList', {}), ctx.api.call('staff', 'orgOptions', {})]);
    if (!alive) return;
    if (!r.ok) { el.innerHTML = `<div class="card"><p>${esc(r.error || '讀不到名單')}</p></div>`; return; }
    staff = r.data.staff || [];
    checks.clear();
    if (o.ok) org = o.data;
    drawShell();
  }

  const orgText = (p, pre) => [p[pre + 'brand_name'], p[pre + 'unit_name'], p[pre + 'dept_name'], p[pre + 'title_name']].filter(Boolean).join('／');
  const lineOf = (p, pre) => orgLine(p, pre, org.units);

  function match(p) {
    if (state.brand && p.brand !== state.brand && p.p_brand !== state.brand) return false;
    if (state.unit && p.unit !== state.unit && p.p_unit !== state.unit) return false;
    if (state.q) {
      const q = state.q;
      const digits = q.replace(/\D/g, '');
      const hit = p.name.indexOf(q) !== -1 || p.emp_no.indexOf(q.toUpperCase()) !== -1 ||
        (digits.length >= 3 && String(p.phone || '').replace(/\D/g, '').indexOf(digits) !== -1);
      if (!hit) return false;
    }
    switch (state.f) {
      case 'all': return true;
      case 'flags': return (p.flags || []).length > 0;
      case 'todo': return p.status === 'pending' || (p.status === 'active' && p.has_pending_change) || p.reset_locked;
      case 'locked': return p.reset_locked;
      case 'notopen': return p.status === 'unclaimed' || p.status === 'pending' || p.status === 'rejected';
      case 'left': case 'nohome': case 'namediff': case 'overdue': case 'homestopped': return personFilter(state.f, p, ymd(new Date()));
      default: return p.status === state.f;
    }
  }

  const needsConfirm = (p) => p.status === 'pending' || (p.status === 'active' && p.has_pending_change);

  // 這個人現在能按的全部按鈕（條件與以前完全一樣）：[{act, label, html(沒有 class)}]
  function buttonsOf(p) {
    const out = [];
    const b = (act, label) => { BTN_LABEL[act] = label; out.push({ act, label }); };
    if (needsConfirm(p)) { b('confirm', '確認'); b('reject', '退回'); }
    // 2026-12-26：還沒開通的人也能由人資填單位、職稱（後端 staffEdit 不擋狀態；對話框只放組織欄，個資由本人認領時填）
    if (p.status !== 'disabled') b('edit', '改資料');
    // 登入鎖定存在後台快取、名單看不到，所以已開通的同仁一律給這顆（2026-10-25 審查 A-01）
    if (p.reset_locked || p.status === 'active') b('unlock', '解除鎖定');
    if (['pending', 'rejected', 'active'].indexOf(p.status) !== -1) b('unclaim', '撤回認領');
    if (p.status === 'unclaimed') b('rename', '改姓名');
    if (canExtra) b('line', 'LINE 重設密碼');   // 看紀錄＋停用此人的 LINE 重設密碼（platform.staff）
    if (p.status === 'disabled') b('enable', '啟用'); else b('disable', '停用帳號');
    const extra = clockButtonsHtml(p, viewer); // 員工名單統一：離職／撤銷離職／打卡連結／改名／復職
    (extra ? extra.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || [] : []).forEach((h) => {
      out.push({ act: (/data-act="([^"]+)"/.exec(h) || [])[1], label: h.replace(/<[^>]+>/g, '') });
    });
    return out;
  }

  /** 資料面板的三組按鈕（每組只放這個人現在能用的；空組不畫） */
  function groupsHtml(p) {
    const all = buttonsOf(p);
    const known = {};
    ACT_GROUPS.forEach(([, , acts]) => acts.forEach((a) => { known[a] = true; }));
    return ACT_GROUPS.map(([key, title, acts]) => {
      // 沒列進任何組的新按鈕一律放「帳號」組，不會憑空消失
      const mine = acts.map((a) => all.find((x) => x.act === a)).filter(Boolean).concat(key === 'account' ? all.filter((x) => !known[x.act]) : []);
      if (!mine.length) return '';
      const btns = mine.map((x) => {
        const cls = x.act === 'edit' || x.act === 'confirm' || x.act === 'add-home' ? 'btn btn-primary' : key === 'danger' ? 'btn btn-secondary stf-b-danger' : 'btn btn-secondary';
        return `<button type="button" class="${cls}" data-act="${x.act}" data-emp="${esc(p.emp_no)}">${esc(x.label)}</button>`;
      }).join(' ');
      return `<div class="stf-grp stf-grp-${key}" data-role="grp-${key}"><div class="stf-gt">${title}</div><div class="stf-gb">${btns}</div></div>`;
    }).join('');
  }

  function statusHtml(p) {
    const out = [];
    // 已開通但送了資料變更的人，狀態維持（不標）；「要改成：…」那行在單位欄，和改版前一樣
    if (p.status === 'pending') out.push('<span class="tag tag-warn">待確認</span>');
    else if (p.status === 'unclaimed') out.push('<span class="tag tag-warn">還沒開通</span>');
    else if (p.status === 'rejected') out.push('<span class="tag tag-danger">已退回</span>');
    else if (p.status === 'disabled') out.push(`<span class="tag">停用${p.last_day ? '・' + esc(leaveLabel(p.last_day)) : ''}</span>`);
    if (p.reset_locked) out.push('<span class="tag tag-danger">帳號鎖住</span>');
    // 離職日、打卡停用進度、建檔中：已停用的人離職日已寫在上面那顆標籤裡，不重複
    const ct = clockTagsHtml(p.status === 'disabled' ? Object.assign({}, p, { last_day: '' }) : p);
    if (ct) out.push(ct);
    return out.join(' ');
  }
  const statusText = (p) => (p.status === 'pending' ? '待確認' : p.status === 'unclaimed' ? '還沒開通' : p.status === 'rejected' ? '已退回' : p.status === 'disabled' ? '已停用' : '已開通');

  function extraOf(p) { return (p.extra_dept_names || []).length ? `兼任：${extraLabels(p).join('、')}` : ''; }

  function rowsHtml() {
    const list = staff.filter(match);
    if (!list.length) return '<tr><td class="c-none" colspan="6">沒有符合的同仁</td></tr>';
    return list.map((p) => {
      const change = p.has_pending_change ? `<div class="stf-sub">${p.status === 'active' ? '要改成' : '填的是'}：${esc(lineOf(p, 'p_'))}</div>` : '';
      const reason = p.reject_reason && (p.status === 'rejected' || p.status === 'unclaimed')
        ? `<div class="stf-sub">${p.status === 'unclaimed' ? '上次退回' : '原因'}：${esc(p.reject_reason)}</div>` : '';
      const ex = extraOf(p);
      const extra = ex ? `<div class="stf-sub" data-role="extra-depts">${esc(ex)}</div>` : '';
      const flagTags = (p.flags || []).map((f) => `<span class="tag tag-warn" data-role="flag-tag">${esc(FLAG_TEXT[f] || f)}</span>`).join(' ');
      const priv = showPrivate && p.status !== 'unclaimed'
        ? `<div class="stf-sub">生日 ${esc(p.birthday)}・手機 ${esc(p.phone)}・${esc(p.address)}</div>` : '';
      // class c-*：手機版卡片排版用（list-cards.js），電腦版表格不受影響
      return `<tr class="stf-r${state.sel === p.emp_no ? ' is-sel' : ''}" data-row="${esc(p.emp_no)}" data-status="${esc(p.status)}">
        <td class="c-emp">${esc(p.emp_no)}</td>
        <td class="c-name"><b>${esc(p.name)}</b>${flagTags ? ' ' + flagTags : ''}${priv}</td>
        <td class="c-org">${esc(lineOf(p, '') || '—')}${extra}${change}</td>
        <td class="c-status">${statusHtml(p)}${reason}</td>
        <td class="c-claim">${esc(p.claimed_at || '')}</td>
        <td class="c-act"><button type="button" class="stf-dots" data-open="${esc(p.emp_no)}" aria-label="開啟 ${esc(p.name)} 的資料">⋯</button></td></tr>`;
    }).join('');
  }

  // 黃色待確認卡：每人一列，確認／退回沿用原本的 confirm／reject 動作（確認框與退回原因都照舊）
  function pendingHtml() {
    const list = staff.filter(needsConfirm);
    if (!list.length) return '';
    const allNew = list.every((p) => p.status === 'pending');
    const now = Date.now();
    const items = list.map((p, i) => `<div class="stf-pi${i >= 2 && !state.pendAll ? ' stf-pi-more' : ''}" data-role="pending-item" data-emp="${esc(p.emp_no)}">
        <span class="stf-pe">${esc(p.emp_no)}</span>
        <span class="stf-pw"><b>${esc(p.name)}</b><span class="stf-ps">${esc([lineOf(p, 'p_') || lineOf(p, ''), p.status === 'active' ? '資料變更' : ''].filter(Boolean).join('・'))}${agoText(p.claimed_at, now) ? '・<span class="stf-nw">' + esc(agoText(p.claimed_at, now)) + '</span>' : ''}</span></span>
        <span class="stf-pb"><button type="button" class="btn btn-primary" data-act="confirm" data-emp="${esc(p.emp_no)}">確認</button> <button type="button" class="btn btn-secondary" data-act="reject" data-emp="${esc(p.emp_no)}">退回</button></span></div>`).join('');
    const more = list.length > 2 && !state.pendAll ? `<button type="button" class="stf-pmore" data-role="pending-more">再看 ${list.length - 2} 位 ›</button>` : '';
    return `<div class="stf-pend" data-role="pending-box"><div class="stf-pt">${list.length} 位${allNew ? '新' : ''}同仁等你確認</div>${items}${more}</div>`;
  }

  function tagsHtml() {
    const c = { all: staff.length, active: 0, notopen: 0, locked: 0, disabled: 0 };
    staff.forEach((p) => {
      if (p.status === 'active') c.active++;
      if (p.status === 'unclaimed' || p.status === 'pending' || p.status === 'rejected') c.notopen++;
      if (p.reset_locked) c.locked++;
      if (p.status === 'disabled') c.disabled++;
    });
    const tags = TAGS.map(([v, n]) => `<button type="button" class="stf-tag${state.f === v ? ' is-on' : ''}" data-f="${v}" aria-pressed="${state.f === v}">${n} ${c[v]}</button>`);
    // 從首頁提醒連進來的其他篩選（待處理、已離職但打卡未停…）：多一顆目前篩選，按了回到全部
    if (!TAGS.some(([v]) => v === state.f)) tags.push(`<button type="button" class="stf-tag is-on" data-f="all" data-role="filter-chip" aria-pressed="true" title="清除篩選">${esc(FILTER_NAME[state.f] || state.f)} ✕</button>`);
    return tags.join('');
  }

  function panelHtml() {
    const p = staff.find((x) => x.emp_no === state.sel);
    if (!p) return '';
    const shown = showPrivate || state.phoneShown === p.emp_no;
    const clocks = (p.clocks || []).map((c) => `${esc(c.store_name || c.store_code)} ${esc(c.emp_id)}（${c.role === 'support' ? '支援' : '主店'}）`).join('<br>') || '—';
    const row = (k, v) => `<div class="stf-kv"><dt>${k}</dt><dd>${v}</dd></div>`;
    const phone = p.phone ? `${esc(shown ? p.phone : maskPhone(p.phone))} ${shown ? '' : '<button type="button" class="stf-link" data-role="show-phone">顯示</button>'}` : '—';
    return `<div class="stf-ph"><button type="button" class="stf-back" data-role="panel-close" aria-label="關閉資料面板">‹ 返回</button>
        <button type="button" class="stf-x" data-role="panel-close" aria-label="關閉資料面板">✕</button>
        <div class="stf-pn">${esc(p.name)}</div>
        <div class="stf-pm">${esc([p.emp_no, statusText(p), p.claimed_at ? '認領 ' + p.claimed_at : ''].filter(Boolean).join('・'))}</div></div>
      <dl class="stf-dl">${row('單位', esc(lineOf(Object.assign({}, p, { title_name: '' }), '') || '—'))}${row('職稱', esc(p.title_name || '—'))}${row('兼任', esc(extraOf(p).replace(/^兼任：/, '') || '沒有'))}${row('到職', esc(p.hire_date || '—'))}${row('手機', phone)}${row('打卡帳號', clocks)}</dl>
      ${checkHtml(p)}${groupsHtml(p)}`;
  }

  // 已填離職日或已停用的人，面板常駐提示（可收起）；資料第一次打開才讀，讀到再重畫面板
  function checkHtml(p) {
    if (!p.last_day && p.status !== 'disabled') return '';
    const head = (label) => `<div class="stf-gt">${CHECKLIST_TITLE} <button type="button" class="stf-link" data-role="check-toggle">${label}</button></div>`;
    const wrap = (inner) => `<div class="stf-grp" data-role="leave-checklist">${inner}</div>`;
    if (checkClosed.has(p.emp_no)) return wrap(head('展開'));
    let c = checks.get(p.emp_no);
    if (!c) {
      c = { loading: true };
      checks.set(p.emp_no, c);
      fetchChecklistData(ctx, 'staff', p).then((data) => {
        if (checks.get(p.emp_no) !== c) return;   // 期間名單重讀過
        checks.set(p.emp_no, { data });
        if (alive && state.sel === p.emp_no) drawPanel();
      });
      c = checks.get(p.emp_no);
    }
    return wrap(head('收起') + (c.loading ? '<p class="text-muted">正在查待簽件數與宿舍…</p>' : leaveChecklistHtml(leaveChecklistItems(p, c.data))));
  }

  function redrawLists() {
    const q = (s) => el.querySelector(s);
    if (q('[data-role="rows"]')) q('[data-role="rows"]').innerHTML = rowsHtml();
    if (q('[data-role="tags"]')) q('[data-role="tags"]').innerHTML = tagsHtml();
    if (q('#stf-other')) q('#stf-other').value = OTHER_FILTERS.includes(state.f) ? state.f : '';
    if (q('[data-role="pending-wrap"]')) q('[data-role="pending-wrap"]').innerHTML = pendingHtml();
    drawPanel();
  }
  function drawPanel() {
    const pn = el.querySelector('[data-role="panel"]');
    if (!pn) return;
    const h = state.sel ? panelHtml() : '';
    if (state.sel && !h) state.sel = '';   // 那個人不在名單裡了（重新整理後）
    pn.innerHTML = h;
    if (pn.setAttribute) pn.setAttribute('data-open', state.sel ? '1' : '0');
    const root = el.querySelector('.stf-root');
    if (root && root.setAttribute) root.setAttribute('data-panel', state.sel ? '1' : '0');
    syncDocEsc();
  }
  function openPanel(emp) {
    state.sel = emp; state.phoneShown = '';
    redrawLists();
    const pn = el.querySelector('[data-role="panel"]');
    if (pn && pn.focus) { try { pn.focus({ preventScroll: true }); } catch (e) { /* 舊瀏覽器沒有選項 */ } }
  }
  function closePanel() { state.sel = ''; redrawLists(); }

  // 組織一次性按鈕（切換／退回 ×4 組）：遷移已完成，預設隱藏（Eason 2026-10-24）。
  // 要叫回來：用管理員登入，網址加 ?orgtools=1（例 https://dzy.mozhuting.com/?orgtools=1#/staff），免部署。
  const showOrgTools = () => isAdmin && typeof location !== 'undefined' && /(?:^|[?&])orgtools=1(?:&|$)/.test(location.search || '');

  function drawShell() {
    const orgTools = showOrgTools();
    const brandOpts = org.brands.map((b) => `<option value="${esc(b.code)}"${b.code === state.brand ? ' selected' : ''}>${esc(b.name)}</option>`).join('');
    const unitOpts = unitOptions(staff)
      .map(([c, n]) => `<option value="${esc(c)}"${c === state.unit ? ' selected' : ''}>${esc(n)}</option>`).join('');
    el.innerHTML = `<style>${STAFF_CSS}</style>
      <div class="stf-root" data-panel="${state.sel ? 1 : 0}">
        <div class="stf-bar" data-role="stf-bar">
          <label class="stf-searchw"><span class="stf-sr">搜尋同仁</span><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            <input class="stf-search" id="stf-q" type="search" placeholder="${typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 420px)').matches ? '搜尋同仁' : '搜尋（姓名、編號、手機）'}" value="${esc(state.q)}"></label>
          <label class="stf-selw stf-desk"><span class="stf-sr">品牌</span><select class="stf-sel" id="stf-brand"><option value="">全部品牌</option>${brandOpts}</select></label>
          <label class="stf-selw stf-desk"><span class="stf-sr">單位</span><select class="stf-sel" id="stf-unit"><option value="">全部單位</option>${unitOpts}</select></label>
          <span class="stf-sp"></span>
          ${orgTools ? '<span class="stf-orgtools"><button type="button" class="btn btn-secondary" data-role="org-upgrade">切換組織</button> <button type="button" class="btn btn-danger" data-role="org-rollback">退回組織</button> <button type="button" class="btn btn-secondary" data-role="org-upgrade-2610">職稱調整（10/20）</button> <button type="button" class="btn btn-danger" data-role="org-rollback-2610">退回職稱調整</button> <button type="button" class="btn btn-secondary" data-role="org-rename-2610n">名稱調整（10/23）</button> <button type="button" class="btn btn-danger" data-role="org-rename-rollback-2610n">退回名稱調整</button> <button type="button" class="btn btn-secondary" data-role="org-add-branddev-2610">新增品牌發展部（10/23）</button> <button type="button" class="btn btn-danger" data-role="org-rollback-branddev-2610">退回品牌發展部</button> <button type="button" class="btn btn-secondary" data-role="org-enable-mztmc-2610">啟用墨竹亭台中美村（10/29）</button> <button type="button" class="btn btn-danger" data-role="org-rollback-mztmc-2610">退回墨竹亭台中美村</button> <button type="button" class="btn btn-secondary" data-role="clock-add-mztmc-2610">美村加進打卡對照（10/29）</button> <button type="button" class="btn btn-danger" data-role="clock-rollback-mztmc-2610">退回美村打卡對照</button> <button type="button" class="btn btn-secondary" data-role="org-enable-mztrg-2611">啟用墨竹亭內湖瑞光（11/01）</button> <button type="button" class="btn btn-danger" data-role="org-rollback-mztrg-2611">退回墨竹亭內湖瑞光</button> <button type="button" class="btn btn-secondary" data-role="clock-add-mztrg-2611">瑞光加進打卡對照（11/01）</button> <button type="button" class="btn btn-danger" data-role="clock-rollback-mztrg-2611">退回瑞光打卡對照</button> <button type="button" class="btn btn-secondary" data-role="org-enable-mztwx-2611">啟用墨竹亭台中文心（11/04）</button> <button type="button" class="btn btn-danger" data-role="org-rollback-mztwx-2611">退回墨竹亭台中文心</button> <button type="button" class="btn btn-secondary" data-role="clock-add-mztwx-2611">文心加進打卡對照（11/04）</button> <button type="button" class="btn btn-danger" data-role="clock-rollback-mztwx-2611">退回文心打卡對照</button> <button type="button" class="btn btn-secondary" data-role="org-disable-ops-2610">停用營運部（10/29）</button> <button type="button" class="btn btn-danger" data-role="org-rollback-ops-2610">退回停用營運部</button></span>' : ''}
          <button type="button" class="btn btn-primary stf-add" data-role="add-staff">＋ 新增同仁</button>
        </div>
        <div class="stf-main">
          <div class="stf-left">
          <div data-role="pending-wrap">${pendingHtml()}</div>
          <div class="stf-card">
            <div class="stf-tagrow"><div class="stf-tags" data-role="tags">${tagsHtml()}</div>
              <select id="stf-other" class="stf-sel stf-other" aria-label="其他篩選"><option value="">其他篩選 ▾</option>${OTHER_FILTERS.map((v) => `<option value="${v}"${state.f === v ? ' selected' : ''}>${esc(FILTER_NAME[v])}</option>`).join('')}</select>
              <label class="stf-priv"><input type="checkbox" id="stf-priv"${showPrivate ? ' checked' : ''}><span>顯示生日、手機、地址</span></label></div>
            <div class="table-wrap stf-wrap"><table class="table stf-table">
              <thead><tr><th>編號</th><th>姓名</th><th>單位・職稱</th><th>狀態</th><th>認領時間</th><th><span class="stf-sr">資料</span></th></tr></thead>
              <tbody data-role="rows">${rowsHtml()}</tbody></table></div>
          </div>
          </div>
          <aside class="stf-panel" data-role="panel" data-open="0" tabindex="-1" aria-label="同仁資料"></aside>
        </div>
      </div>`;
    drawPanel();
    el.querySelector('#stf-q').addEventListener('input', (e) => { state.q = e.target.value.trim(); redrawLists(); });
    el.querySelector('#stf-brand').addEventListener('change', (e) => { state.brand = e.target.value; redrawLists(); });
    el.querySelector('#stf-unit').addEventListener('change', (e) => { state.unit = e.target.value; redrawLists(); });
    el.querySelector('#stf-other').addEventListener('change', (e) => { state.f = e.target.value || 'all'; redrawLists(); });
    el.querySelector('#stf-priv').addEventListener('change', (e) => { showPrivate = e.target.checked; redrawLists(); });
    el.querySelector('[data-role="tags"]').addEventListener('click', (e) => {
      const t = e.target.closest ? e.target.closest('[data-f]') : null;
      if (!t) return;
      state.f = t.getAttribute('data-f');
      redrawLists();
    });
    // 點一列（或那列的 ⋯）開右邊的資料面板；列裡沒有別的按鈕，所以只看有沒有 data-row／data-open
    el.querySelector('[data-role="rows"]').addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[data-act]')) { onAction(e); return; }
      const dots = e.target.closest ? e.target.closest('[data-open]') : null;
      const row = dots || (e.target.closest ? e.target.closest('[data-row]') : null);
      if (row) openPanel(row.getAttribute(dots ? 'data-open' : 'data-row'));
    });
    el.querySelector('[data-role="pending-wrap"]').addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[data-role="pending-more"]')) { state.pendAll = true; redrawLists(); return; }
      onAction(e);
    });
    el.querySelector('[data-role="panel"]').addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[data-role="panel-close"]')) { closePanel(); return; }
      if (e.target.closest && e.target.closest('[data-role="show-phone"]')) { state.phoneShown = state.sel; drawPanel(); return; }
      if (e.target.closest && e.target.closest('[data-role="check-toggle"]')) {
        if (!checkClosed.delete(state.sel)) checkClosed.add(state.sel);
        drawPanel(); return;
      }
      onAction(e);
    });
    el.querySelector('[data-role="add-staff"]').addEventListener('click', () => openAddFlow(clockEnv()));
    if (orgTools) {
      el.querySelector('[data-role="org-upgrade"]').addEventListener('click', upgradeFlow);
      el.querySelector('[data-role="org-rollback"]').addEventListener('click', rollbackFlow);
      el.querySelector('[data-role="org-upgrade-2610"]').addEventListener('click', upgrade2610Flow);
      el.querySelector('[data-role="org-rollback-2610"]').addEventListener('click', rollback2610Flow);
      el.querySelector('[data-role="org-rename-2610n"]').addEventListener('click', rename2610nFlow);
      el.querySelector('[data-role="org-rename-rollback-2610n"]').addEventListener('click', renameRollback2610nFlow);
      el.querySelector('[data-role="org-add-branddev-2610"]').addEventListener('click', addBranddev2610Flow);
      el.querySelector('[data-role="org-rollback-branddev-2610"]').addEventListener('click', branddevRollback2610Flow);
      el.querySelector('[data-role="org-enable-mztmc-2610"]').addEventListener('click', enableMztMc2610Flow);
      el.querySelector('[data-role="org-rollback-mztmc-2610"]').addEventListener('click', mztMcRollback2610Flow);
      el.querySelector('[data-role="clock-add-mztmc-2610"]').addEventListener('click', clockAddMztMc2610Flow);
      el.querySelector('[data-role="clock-rollback-mztmc-2610"]').addEventListener('click', clockMztMcRollback2610Flow);
      el.querySelector('[data-role="org-enable-mztrg-2611"]').addEventListener('click', enableMztRg2611Flow);
      el.querySelector('[data-role="org-rollback-mztrg-2611"]').addEventListener('click', mztRgRollback2611Flow);
      el.querySelector('[data-role="clock-add-mztrg-2611"]').addEventListener('click', clockAddMztRg2611Flow);
      el.querySelector('[data-role="clock-rollback-mztrg-2611"]').addEventListener('click', clockMztRgRollback2611Flow);
      el.querySelector('[data-role="org-enable-mztwx-2611"]').addEventListener('click', enableMztWx2611Flow);
      el.querySelector('[data-role="org-rollback-mztwx-2611"]').addEventListener('click', mztWxRollback2611Flow);
      el.querySelector('[data-role="clock-add-mztwx-2611"]').addEventListener('click', clockAddMztWx2611Flow);
      el.querySelector('[data-role="clock-rollback-mztwx-2611"]').addEventListener('click', clockMztWxRollback2611Flow);
      el.querySelector('[data-role="org-disable-ops-2610"]').addEventListener('click', disableOps2610Flow);
      el.querySelector('[data-role="org-rollback-ops-2610"]').addEventListener('click', opsRollback2610Flow);
    }
  }


  const clockEnv = () => ({ ctx, mod: 'staff', viewer, org, reload: load });

  async function run(action, payload, okMsg) {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', action, payload); } finally { ctx.ui.loading(false); }
    if (!alive) return false;
    if (!r.ok) { ctx.ui.toast(r.error, 'danger'); return false; }
    ctx.ui.toast(okMsg, 'ok');
    const fresh = r.data && r.data.staff;
    if (fresh) checks.delete(fresh.emp_no);
    if (fresh) staff = staff.map((p) => (p.emp_no === fresh.emp_no ? fresh : p));
    else await load();
    if (alive) redrawLists();
    return true;
  }

  function field(id, label, value, type) {
    return `<div class="field"><label class="field-label" for="${id}">${label}</label><input class="input" id="${id}" type="${type || 'text'}" value="${esc(value || '')}"></div>`;
  }
  function domOf(html) { const d = document.createElement('div'); d.innerHTML = html; return d; }

  // 兼任部門可選項：dzy-hq 底下的部門＋中央工廠（ck），排除這個人的主要部門
  function extraChoices(p) {
    const list = (org.depts || []).filter((d) => d.parent === 'dzy-hq' && d.code !== p.dept).map((d) => ({ code: d.code, name: d.name }));
    if (p.unit !== 'ck') list.push({ code: 'ck', name: '中央工廠' });
    return list;
  }
  // 不在可選項裡的舊代碼（例如部門後來被停用）：畫面看不到、不可改，送出時原樣保留
  // 名單與我的資料的「兼任：財務部（總監）」
  function extraLabels(p) {
    const t = p.extra_titles || [];
    return (p.extra_dept_names || []).map((n, i) => n + (t[i] === 'hm' ? '（總監）' : t[i] === 'hs' ? '（同仁）' : ''));
  }
  function extraHidden(p) {
    const vis = extraChoices(p).map((c) => c.code);
    const names = p.extra_dept_names || [];
    return (p.extra_depts || []).map((c, i) => ({ code: c, name: names[i] || c })).filter((x) => vis.indexOf(x.code) === -1);
  }
  // 兼任部門的身分（2026-11-02 Eason）：每個兼任部門選「總監」或「部門同仁」；中央工廠不分。目前的值看 extra_titles，沒有（舊資料）＝照主要職稱
  const roleOf = (p, code) => { const i = (p.extra_depts || []).indexOf(code); const t = i === -1 ? '' : ((p.extra_titles || [])[i] || ''); return t || (p.title === 'hm' && code !== 'mgmt' ? 'hm' : 'hs'); };
  function extraHtml(p) {
    const have = p.extra_depts || [];
    const all = extraChoices(p).map((c) => ({ code: c.code, name: c.name })).concat(extraHidden(p).map((x) => ({ code: x.code, name: x.name + '（目前不可選，保留不動）' })));
    const boxes = all.map((c, i) => {
      const role = roleOf(p, c.code);
      const sel = c.code === 'ck' ? '' : `<select class="input input-sm" style="width:auto;flex:0 0 auto;margin-left:auto" data-role-for="${esc(c.code)}" aria-label="${esc(c.name)}的身分">${c.code === 'mgmt' ? '' : `<option value="hm"${role === 'hm' ? ' selected' : ''}>總監</option>`}<option value="hs"${role !== 'hm' || c.code === 'mgmt' ? ' selected' : ''}>部門同仁</option></select>`;
      return `<div class="checkbox-row"><input type="checkbox" id="ed-x-${i}" data-code="${esc(c.code)}"${have.indexOf(c.code) !== -1 ? ' checked' : ''}><label for="ed-x-${i}" style="white-space:nowrap">${esc(c.name)}</label>${sel}</div>`;
    }).join('');
    return `<div class="field" data-role="extra-wrap"><span class="field-label">兼任部門</span>${boxes}<p class="field-hint">兼任部門的權限等同主要部門：選「總監」可核那個部門同仁的工時、假單、認領、人事異動與請購。他自己仍由主要部門的主管核。</p></div>`;
  }

  const li = (items) => (items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="text-muted">（無）</p>');
  const OK_ONLY = [{ label: '知道了', value: 'ok', variant: 'primary' }];
  const CANCEL = { label: '取消', value: null, variant: 'secondary' };

  function upgradeReportHtml(d, done) {
    const titles = (d.titles || []).map((t) => `${t.emp_no} ${t.name}：${t.from_name || t.from} → ${t.to_name || t.to}`);
    const todo = (d.todo || []).map((t) => `${t.emp_no} ${t.name}（${t.unit_name || ''}）：${FLAG_TEXT[t.flag] || t.flag}${t.submitted ? '（送出待審的資料）' : ''}`);
    const orgRows = (d.org || []).map((o) => `${o.kind} ${o.code}　${o.field === 'row' ? '新增一列' : `${o.field}：${o.from || '（空）'} → ${o.to}`}`);
    return `<p>備份：${d.backup === 'exists' ? '已有備份（不覆蓋）' : done ? '已建立' : '會建立'}　・　同仁表兼任欄：${d.staffColumn === 'added' ? (done ? '已新增' : '會新增') : '已存在'}</p>
      <p data-role="pv-clock">打卡對照：${esc(CLOCK_TEXT[d.clock] || d.clock)}</p>
      <p><b>組織表${done ? '已改' : '會改'}（${orgRows.length} 筆）</b></p>${li(orgRows)}
      <p><b>職稱自動對應（${titles.length} 人）</b></p>${li(titles)}
      <p><b>需處理名單（${todo.length} 人，要人資手動改派）</b></p>${li(todo)}`;
  }
  async function upgradeFlow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgUpgrade2026', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '切換組織：預覽（還沒寫入）', body: domOf(upgradeReportHtml(r.data, false)), actions: [CANCEL, { label: '確定切換', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgUpgrade2026', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { ctx.ui.toast(w.error || '切換失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '組織已切換完成', body: domOf(upgradeReportHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function rollbackFlow() {
    if (!(await ctx.ui.confirm('退回組織？組織表會整份蓋回切換前的備份，並還原被自動對應的職稱。若切換後組織表又被改過，系統會拒絕。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgRollback2026', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) {
      // 後端回 {ok:false,error,data:{diff}}；api.js 會把 data 整包放進 r.data，所以實際在 r.data.data.diff（兩種都收）
      const rd = (r.data && (r.data.diff || r.data.clock_diff ? r.data : r.data.data)) || {};
      const diff = rd.diff || [];
      const cdiff = rd.clock_diff || [];
      if (diff.length || cdiff.length) {
        const orgTbl = diff.length ? `<p><b>組織表差異</b></p><div class="table-wrap"><table class="table"><thead><tr><th>類別</th><th>代碼</th><th>欄位</th><th>切換後應為</th><th>目前</th></tr></thead><tbody>${diff.map((x) => `<tr><td>${esc(x.kind)}</td><td>${esc(x.code)}</td><td>${esc(x.field)}</td><td>${esc(x.expected)}</td><td>${esc(x.actual)}</td></tr>`).join('')}</tbody></table></div>` : '';
        const clkTbl = cdiff.length ? `<p><b>打卡對照差異</b></p><div class="table-wrap"><table class="table"><thead><tr><th>店別</th><th>欄位</th><th>切換後應為</th><th>目前</th></tr></thead><tbody>${cdiff.map((x) => `<tr><td>${esc(x.key)}</td><td>${esc(x.field)}</td><td>${esc(x.expected)}</td><td>${esc(x.actual)}</td></tr>`).join('')}</tbody></table></div>` : '';
        await ctx.ui.dialog({ title: '退回被拒絕', body: domOf(`<p>${esc(r.error)}</p>${orgTbl}${clkTbl}`), actions: OK_ONLY });
      } else ctx.ui.toast(r.error || '退回失敗', 'danger');
      return;
    }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    const d = r.data || {};
    const orphans = (d.orphans || []).map((o) => `${o.emp_no} ${o.name}（單位 ${o.unit || '—'}／部門 ${o.dept || '—'}／職稱 ${o.title || '—'}）`);
    await ctx.ui.dialog({
      title: '組織已退回',
      body: domOf(`<p>組織表還原 ${esc(d.restored)} 列${d.clock_restored ? '，打卡對照也已還原' : ''}；職稱還原 ${esc(d.titles_restored || 0)} 人。</p>
        <p><b>職稱沒還原（之後被改過，沒動）</b></p>${li(d.titles_skipped || [])}
        <p><b>孤兒名單（退回後單位或職稱找不到，只列不改）</b></p>${li(orphans)}`),
      actions: OK_ONLY
    });
    if (alive) load();
  }

  // 2026-10-20 職稱調整（docs/org/spec.md 第 15 節）：區經理移回門市、中央工廠廠長／廚藝總監、央廚店長→廠長、權限規則複製
  const PERM_TEXT = { ok: '', not_inited: '權限設定還沒初始化（初始化時會直接帶預設規則）', header_mismatch: '權限對照表表頭不對' };
  function upgrade2610Html(d, done) {
    const orgRows = (d.org || []).map((o) => `${o.kind} ${o.code}　${o.field === 'row' ? '新增一列' : `${o.field}：${o.from || '（空）'} → ${o.to}`}`);
    const staffRows = (d.staff || []).map((x) => `${x.emp_no} ${x.name}：${x.field === 'p_title' ? '送出待審的職稱' : '職稱'} ${x.from_name || x.from} → ${x.to_name || x.to}`);
    const perm = d.perm || {};
    const permRows = (perm.add || []).map((x) => `${x.title}：${x.perm}（複製自 ${x.from_rule || '店長'}）`);
    const todo = (d.todo || []).map((t) => `${t.emp_no} ${t.name}（${t.unit_name || ''}）：${FLAG_TEXT[t.flag] || t.flag}${t.submitted ? '（送出待審的資料）' : ''}`);
    const resolved = (d.resolved || []).map((t) => `${t.emp_no} ${t.name}（${t.unit_name || ''}）：不再是「${FLAG_TEXT[t.flag] || t.flag}」`);
    return `<p>備份：${d.backup === 'exists' ? '已有備份（不覆蓋）' : done ? '已建立' : '會建立'}</p>
      <p><b>組織表${done ? '已改' : '會改'}（${orgRows.length} 筆）</b></p>${li(orgRows)}
      <p><b>同仁職稱${done ? '已改' : '會改'}（${staffRows.length} 筆）</b></p>${li(staffRows)}
      <p><b>權限規則${done ? '已補' : '會補'}（${permRows.length} 條）</b>${perm.status && perm.status !== 'ok' ? `<span class="text-muted">　${esc(PERM_TEXT[perm.status] || perm.status)}</span>` : ''}</p>${li(permRows)}
      <p><b>新出現的需處理名單（${todo.length} 人，要人資手動改派）</b></p>${li(todo)}
      <p><b>因此變合規（${resolved.length} 筆）</b></p>${li(resolved)}`;
  }
  async function upgrade2610Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgUpgrade202610', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '職稱調整：預覽（還沒寫入）', body: domOf(upgrade2610Html(r.data, false)), actions: [CANCEL, { label: '確定調整', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgUpgrade202610', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { ctx.ui.toast(w.error || '調整失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '職稱調整完成', body: domOf(upgrade2610Html(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function rollback2610Flow() {
    if (!(await ctx.ui.confirm('退回職稱調整？組織表蓋回調整前的備份、中央工廠廠長改回店長、這次補的權限規則停用。若調整後組織表或這些同仁的職稱又被改過，系統會拒絕。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgRollback202610', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) {
      const rd = (r.data && (r.data.diff || r.data.staff_diff ? r.data : r.data.data)) || {};
      const diff = rd.diff || [];
      const sdiff = rd.staff_diff || [];
      if (diff.length || sdiff.length) {
        const orgTbl = diff.length ? `<p><b>組織表差異</b></p><div class="table-wrap"><table class="table"><thead><tr><th>類別</th><th>代碼</th><th>欄位</th><th>調整後應為</th><th>目前</th></tr></thead><tbody>${diff.map((x) => `<tr><td>${esc(x.kind)}</td><td>${esc(x.code)}</td><td>${esc(x.field)}</td><td>${esc(x.expected)}</td><td>${esc(x.actual)}</td></tr>`).join('')}</tbody></table></div>` : '';
        const stfTbl = sdiff.length ? `<p><b>同仁職稱差異</b></p><div class="table-wrap"><table class="table"><thead><tr><th>編號</th><th>欄位</th><th>調整後應為</th><th>目前</th></tr></thead><tbody>${sdiff.map((x) => `<tr><td>${esc(x.emp_no)}</td><td>${esc(x.field)}</td><td>${esc(x.expected)}</td><td>${esc(x.actual)}</td></tr>`).join('')}</tbody></table></div>` : '';
        await ctx.ui.dialog({ title: '退回被拒絕', body: domOf(`<p>${esc(r.error)}</p>${orgTbl}${stfTbl}`), actions: OK_ONLY });
      } else ctx.ui.toast(r.error || '退回失敗', 'danger');
      return;
    }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    const d = r.data || {};
    const orphans = (d.orphans || []).map((o) => `${o.emp_no} ${o.name}（單位 ${o.unit || '—'}／職稱 ${o.title || '—'}${o.p_title ? '／送出待審 ' + o.p_title : ''}）`);
    await ctx.ui.dialog({
      title: '職稱調整已退回',
      body: domOf(`<p data-role="rb2610-sum">組織表還原 ${esc(d.restored)} 列；同仁職稱還原 ${esc(d.staff_restored || 0)} 筆；停用權限規則 ${esc((d.perm_disabled || []).length)} 條。</p>
        <p><b>退回後職稱需重選（只列不改）</b></p>${li(orphans)}`),
      actions: OK_ONLY
    });
    if (alive) load();
  }

  // 2026-10-23 名稱調整（docs/org/spec.md 第 16 節）：只改 org 四格顯示名稱（加盟部、總監、廚藝總監、品牌研發部），不動權限與審核
  const KIND_ZH = { dept: '部門', title: '職稱', brand: '品牌', role: '系統角色' };
  const kindZh = (k) => KIND_ZH[k] || k;
  function rename2610nHtml(d, done) {
    const rows = (d.changes || []).map((c) => `${kindZh(c.kind)} ${c.code}：${c.from} → ${c.to}`);
    const skipped = (d.skipped || []).map((c) => `${kindZh(c.kind)} ${c.code}：已經是「${c.name}」`);
    return `<p><b>名稱${done ? '已改' : '會改'}（${rows.length} 筆）</b></p>${li(rows)}
      <p><b>不用改（${skipped.length} 筆）</b></p>${li(skipped)}`;
  }
  const badOf = (r) => (r.data && (r.data.bad || (r.data.data && r.data.data.bad))) || [];
  async function renameBadDialog(r) {
    const bad = badOf(r).map((x) => `${kindZh(x.kind)} ${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    await ctx.ui.dialog({ title: '名稱調整被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}`), actions: OK_ONLY });
  }
  async function rename2610nFlow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgRename202610', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (badOf(r).length) await renameBadDialog(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '名稱調整：預覽（還沒寫入）', body: domOf(rename2610nHtml(r.data, false)), actions: [CANCEL, { label: '確定調整', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgRename202610', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (badOf(w).length) await renameBadDialog(w); else ctx.ui.toast(w.error || '調整失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '名稱調整完成', body: domOf(rename2610nHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function renameRollback2610nFlow() {
    if (!(await ctx.ui.confirm('退回名稱調整？加盟部、總監、廚藝總監、研發部（品牌）、總監（系統角色）改回加盟招商部、部門主管、研發總監、中央工廠、部門主管。若這些名稱調整後又被改過，系統會拒絕。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgRenameRollback202610', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (badOf(r).length) await renameBadDialog(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '名稱調整已退回', body: domOf(rename2610nHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-10-23 新增品牌發展部（docs/org/spec.md 第 17 節）：鼎兆元總部加一個一般部門 branddev，不動權限與審核
  const BRANDDEV_ACT = { add: '新增一列', reactivate: '重新啟用', deactivate: '停用', skip: '不用改' };
  function branddevHtml(d, done) {
    const dep = d.dept || {};
    return `<p data-role="bd2610-sum">${done ? '已處理' : '會處理'}：${esc(BRANDDEV_ACT[d.action] || d.action)}（部門 ${esc(dep.code)}「${esc(dep.name)}」，掛在鼎兆元總部，順序 ${esc(dep.order)}）</p>`;
  }
  async function branddevRefuseDialog(r) {
    const dd = r.data || {};
    const bad = (dd.bad || []).map((x) => `部門 ${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    const members = (dd.members || []).map((e) => `${e}`);
    await ctx.ui.dialog({ title: '品牌發展部被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}${members.length ? '<p><b>還在這個部門的同仁編號</b></p>' + li(members) : ''}`), actions: OK_ONLY });
  }
  const branddevRefused = (r) => !!(r.data && ((r.data.bad || []).length || (r.data.members || []).length));
  async function addBranddev2610Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgAddBranddev202610', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (branddevRefused(r)) await branddevRefuseDialog(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '新增品牌發展部：預覽（還沒寫入）', body: domOf(branddevHtml(r.data, false)), actions: [CANCEL, { label: '確定新增', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgAddBranddev202610', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (branddevRefused(w)) await branddevRefuseDialog(w); else ctx.ui.toast(w.error || '新增失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '新增品牌發展部完成', body: domOf(branddevHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function branddevRollback2610Flow() {
    if (!(await ctx.ui.confirm('退回品牌發展部？部門會停用（不刪列）。若還有同仁的部門或兼任部門是品牌發展部，系統會拒絕並列出同仁編號。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgAddBranddevRollback202610', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (branddevRefused(r)) await branddevRefuseDialog(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '品牌發展部已退回', body: domOf(branddevHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-10-29 重新啟用墨竹亭台中美村（docs/org/spec.md 第 19 節）：mzt-mc 只改啟用那一格，同仁就能選這家店
  const MZTMC_ACT = { add: '新增一列', reactivate: '重新啟用', deactivate: '停用', skip: '不用改' };
  function mztmcHtml(d, done) {
    const u = d.unit || {};
    return `<p data-role="mc2610-sum">${done ? '已處理' : '會處理'}：${esc(MZTMC_ACT[d.action] || d.action)}（門市 ${esc(u.code)}「墨竹亭${esc(u.name)}」，順序 ${esc(u.order)}）</p>`;
  }
  async function mztmcRefuseDialog(r) {
    const dd = r.data || {};
    const bad = (dd.bad || []).map((x) => `門市 ${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    const members = (dd.members || []).map((e) => `${e}`);
    await ctx.ui.dialog({ title: '墨竹亭台中美村被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}${members.length ? '<p><b>還在這家店的同仁編號</b></p>' + li(members) : ''}`), actions: OK_ONLY });
  }
  const mztmcRefused = (r) => !!(r.data && ((r.data.bad || []).length || (r.data.members || []).length));
  async function enableMztMc2610Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgEnableMztMc202610', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztmcRefused(r)) await mztmcRefuseDialog(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '啟用墨竹亭台中美村：預覽（還沒寫入）', body: domOf(mztmcHtml(r.data, false)), actions: [CANCEL, { label: '確定啟用', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgEnableMztMc202610', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (mztmcRefused(w)) await mztmcRefuseDialog(w); else ctx.ui.toast(w.error || '啟用失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '墨竹亭台中美村已啟用', body: domOf(mztmcHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function mztMcRollback2610Flow() {
    if (!(await ctx.ui.confirm('退回墨竹亭台中美村？門市會停用（不刪列）。若還有同仁的單位是台中美村，系統會拒絕並列出同仁編號。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgEnableMztMcRollback202610', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztmcRefused(r)) await mztmcRefuseDialog(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '墨竹亭台中美村已退回', body: domOf(mztmcHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-10-29 停用營運部（同 mztmc 一套）
  const OPS_ACT = { deactivate: '停用', reactivate: '重新啟用', skip: '已是目標狀態，略過' };
  const opsHtml = (d, done) => `<p data-role="ops2610-sum">${done ? '已處理' : '會處理'}：${esc(OPS_ACT[d.action] || d.action)}（總部部門 ${esc((d.dept || {}).code)}「${esc((d.dept || {}).name)}」）</p>`;
  async function opsRefuseDialog(r) {
    const dd = r.data || {};
    const bad = (dd.bad || []).map((x) => `部門 ${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    const members = (dd.members || []).map((e) => `${e}`);
    await ctx.ui.dialog({ title: '停用營運部被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}${members.length ? '<p><b>還掛在營運部的同仁編號</b></p>' + li(members) : ''}`), actions: OK_ONLY });
  }
  async function disableOps2610Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgDisableOps202610', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztmcRefused(r)) await opsRefuseDialog(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '停用營運部：預覽（還沒寫入）', body: domOf(opsHtml(r.data, false)), actions: [CANCEL, { label: '確定停用', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgDisableOps202610', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (mztmcRefused(w)) await opsRefuseDialog(w); else ctx.ui.toast(w.error || '停用失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '營運部已停用', body: domOf(opsHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function opsRollback2610Flow() {
    if (!(await ctx.ui.confirm('退回停用營運部？營運部會重新啟用，同仁認領時又選得到。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgDisableOpsRollback202610', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztmcRefused(r)) await opsRefuseDialog(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '營運部已重新啟用', body: domOf(opsHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-10-29 墨竹亭台中美村加進打卡對照（clock_stores 補 mztmc 一列；第七家打卡店 MZTMC）
  const CLKMC_ACT = { add: '新增一列', reactivate: '重新啟用', deactivate: '停用', skip: '不用改' };
  function clkMcHtml(d, done) {
    const s = d.store || {};
    return `<p data-role="clkmc2610-sum">${done ? '已處理' : '會處理'}：${esc(CLKMC_ACT[d.action] || d.action)}（打卡店 ${esc(s.code)}「${esc(s.name)}」↔ 單位 ${esc(s.unit)}，薪酬 ${esc(s.payroll)}）</p>`;
  }
  async function clkMcRefuse(r) {
    const bad = ((r.data || {}).bad || []).map((x) => `${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    await ctx.ui.dialog({ title: '美村打卡對照被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}`), actions: OK_ONLY });
  }
  async function clockAddMztMc2610Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'clockAddMztMc202610', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (r.data) await clkMcRefuse(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '美村加進打卡對照：預覽（還沒寫入）', body: domOf(clkMcHtml(r.data, false)), actions: [CANCEL, { label: '確定加入', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'clockAddMztMc202610', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (w.data) await clkMcRefuse(w); else ctx.ui.toast(w.error || '加入失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '美村已加進打卡對照', body: domOf(clkMcHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function clockMztMcRollback2610Flow() {
    if (!(await ctx.ui.confirm('退回美村打卡對照？clock_stores 的 mztmc 會停用（不刪列）。已有同仁打卡對照在這家店時系統會拒絕。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'clockAddMztMcRollback202610', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (r.data && r.data.bad) await clkMcRefuse(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '美村打卡對照已退回', body: domOf(clkMcHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-11-01 重新啟用墨竹亭內湖瑞光：mzt-rg 只改啟用那一格，同仁就能選這家店
  const MZTRG_ACT = { add: '新增一列', reactivate: '重新啟用', deactivate: '停用', skip: '不用改' };
  function mztrgHtml(d, done) {
    const u = d.unit || {};
    return `<p data-role="rg2611-sum">${done ? '已處理' : '會處理'}：${esc(MZTRG_ACT[d.action] || d.action)}（門市 ${esc(u.code)}「墨竹亭${esc(u.name)}」，順序 ${esc(u.order)}）</p>`;
  }
  async function mztrgRefuseDialog(r) {
    const dd = r.data || {};
    const bad = (dd.bad || []).map((x) => `門市 ${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    const members = (dd.members || []).map((e) => `${e}`);
    await ctx.ui.dialog({ title: '墨竹亭內湖瑞光被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}${members.length ? '<p><b>還在這家店的同仁編號</b></p>' + li(members) : ''}`), actions: OK_ONLY });
  }
  const mztrgRefused = (r) => !!(r.data && ((r.data.bad || []).length || (r.data.members || []).length));
  async function enableMztRg2611Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgEnableMztRg202611', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztrgRefused(r)) await mztrgRefuseDialog(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '啟用墨竹亭內湖瑞光：預覽（還沒寫入）', body: domOf(mztrgHtml(r.data, false)), actions: [CANCEL, { label: '確定啟用', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgEnableMztRg202611', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (mztrgRefused(w)) await mztrgRefuseDialog(w); else ctx.ui.toast(w.error || '啟用失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '墨竹亭內湖瑞光已啟用', body: domOf(mztrgHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function mztRgRollback2611Flow() {
    if (!(await ctx.ui.confirm('退回墨竹亭內湖瑞光？門市會停用（不刪列）。若還有同仁的單位是內湖瑞光，系統會拒絕並列出同仁編號。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgEnableMztRgRollback202611', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztrgRefused(r)) await mztrgRefuseDialog(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '墨竹亭內湖瑞光已退回', body: domOf(mztrgHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-11-01 墨竹亭內湖瑞光加進打卡對照（clock_stores 補 mztrg 一列；第八家打卡店 MZTRG）
  const CLKRG_ACT = { add: '新增一列', reactivate: '重新啟用', deactivate: '停用', skip: '不用改' };
  function clkRgHtml(d, done) {
    const s = d.store || {};
    return `<p data-role="clkrg2611-sum">${done ? '已處理' : '會處理'}：${esc(CLKRG_ACT[d.action] || d.action)}（打卡店 ${esc(s.code)}「${esc(s.name)}」↔ 單位 ${esc(s.unit)}，薪酬 ${esc(s.payroll)}）</p>`;
  }
  async function clkRgRefuse(r) {
    const bad = ((r.data || {}).bad || []).map((x) => `${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    await ctx.ui.dialog({ title: '瑞光打卡對照被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}`), actions: OK_ONLY });
  }
  async function clockAddMztRg2611Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'clockAddMztRg202611', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (r.data) await clkRgRefuse(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '瑞光加進打卡對照：預覽（還沒寫入）', body: domOf(clkRgHtml(r.data, false)), actions: [CANCEL, { label: '確定加入', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'clockAddMztRg202611', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (w.data) await clkRgRefuse(w); else ctx.ui.toast(w.error || '加入失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '瑞光已加進打卡對照', body: domOf(clkRgHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function clockMztRgRollback2611Flow() {
    if (!(await ctx.ui.confirm('退回瑞光打卡對照？clock_stores 的 mztrg 會停用（不刪列）。已有同仁打卡對照在這家店時系統會拒絕。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'clockAddMztRgRollback202611', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (r.data && r.data.bad) await clkRgRefuse(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '瑞光打卡對照已退回', body: domOf(clkRgHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-11-04 重新啟用墨竹亭台中文心：mzt-wx 只改啟用那一格，同仁就能選這家店
  const MZTWX_ACT = { add: '新增一列', reactivate: '重新啟用', deactivate: '停用', skip: '不用改' };
  function mztwxHtml(d, done) {
    const u = d.unit || {};
    return `<p data-role="wx2611-sum">${done ? '已處理' : '會處理'}：${esc(MZTWX_ACT[d.action] || d.action)}（門市 ${esc(u.code)}「墨竹亭${esc(u.name)}」，順序 ${esc(u.order)}）</p>`;
  }
  async function mztwxRefuseDialog(r) {
    const dd = r.data || {};
    const bad = (dd.bad || []).map((x) => `門市 ${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    const members = (dd.members || []).map((e) => `${e}`);
    await ctx.ui.dialog({ title: '墨竹亭台中文心被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}${members.length ? '<p><b>還在這家店的同仁編號</b></p>' + li(members) : ''}`), actions: OK_ONLY });
  }
  const mztwxRefused = (r) => !!(r.data && ((r.data.bad || []).length || (r.data.members || []).length));
  async function enableMztWx2611Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgEnableMztWx202611', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztwxRefused(r)) await mztwxRefuseDialog(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '啟用墨竹亭台中文心：預覽（還沒寫入）', body: domOf(mztwxHtml(r.data, false)), actions: [CANCEL, { label: '確定啟用', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'orgEnableMztWx202611', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (mztwxRefused(w)) await mztwxRefuseDialog(w); else ctx.ui.toast(w.error || '啟用失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '墨竹亭台中文心已啟用', body: domOf(mztwxHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function mztWxRollback2611Flow() {
    if (!(await ctx.ui.confirm('退回墨竹亭台中文心？門市會停用（不刪列）。若還有同仁的單位是台中文心，系統會拒絕並列出同仁編號。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'orgEnableMztWxRollback202611', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (mztwxRefused(r)) await mztwxRefuseDialog(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '墨竹亭台中文心已退回', body: domOf(mztwxHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // 2026-11-04 墨竹亭台中文心加進打卡對照（clock_stores 補 mztwx 一列；第九家打卡店 MZTWX）
  const CLKWX_ACT = { add: '新增一列', reactivate: '重新啟用', deactivate: '停用', skip: '不用改' };
  function clkWxHtml(d, done) {
    const s = d.store || {};
    return `<p data-role="clkwx2611-sum">${done ? '已處理' : '會處理'}：${esc(CLKWX_ACT[d.action] || d.action)}（打卡店 ${esc(s.code)}「${esc(s.name)}」↔ 單位 ${esc(s.unit)}，薪酬 ${esc(s.payroll)}）</p>`;
  }
  async function clkWxRefuse(r) {
    const bad = ((r.data || {}).bad || []).map((x) => `${x.code}：應為「${x.expected}」，目前是「${x.actual}」`);
    await ctx.ui.dialog({ title: '文心打卡對照被拒絕', body: domOf(`<p>${esc(r.error)}</p>${li(bad)}`), actions: OK_ONLY });
  }
  async function clockAddMztWx2611Flow() {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'clockAddMztWx202611', { dryrun: true }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (r.data) await clkWxRefuse(r); else ctx.ui.toast(r.error || '預覽失敗', 'danger'); return; }
    const go = await ctx.ui.dialog({ title: '文心加進打卡對照：預覽（還沒寫入）', body: domOf(clkWxHtml(r.data, false)), actions: [CANCEL, { label: '確定加入', value: 'go', variant: 'danger' }] });
    if (go !== 'go') return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'clockAddMztWx202611', { dryrun: false }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w.ok) { if (w.data) await clkWxRefuse(w); else ctx.ui.toast(w.error || '加入失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '文心已加進打卡對照', body: domOf(clkWxHtml(w.data, true)), actions: OK_ONLY });
    if (alive) load();
  }
  async function clockMztWxRollback2611Flow() {
    if (!(await ctx.ui.confirm('退回文心打卡對照？clock_stores 的 mztwx 會停用（不刪列）。已有同仁打卡對照在這家店時系統會拒絕。'))) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'clockAddMztWxRollback202611', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r.ok) { if (r.data && r.data.bad) await clkWxRefuse(r); else ctx.ui.toast(r.error || '退回失敗', 'danger'); return; }
    if (r.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    await ctx.ui.dialog({ title: '文心打卡對照已退回', body: domOf(clkWxHtml(r.data, true)), actions: OK_ONLY });
    if (alive) load();
  }

  // LINE 重設密碼：最近紀錄（lineAuthLog）＋「停用此人的 LINE 重設密碼」（lineRevoke，二次確認）
  async function lineFlow(p) {
    const who = `${p.emp_no} ${p.name}`;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('staff', 'lineAuthLog', { emp_no: p.emp_no }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '讀不到 LINE 紀錄', 'danger'); return; }
    const items = (r.data && r.data.items) || [];
    const revokedAt = Number(r.data && r.data.line_revoked_at) || 0;
    const rows = items.map((x) => `<li data-role="line-log-item">${esc(x.at)}　${esc(LINE_LOG_TEXT[x.type] || x.type)}</li>`).join('');
    const body = domOf(`<p class="text-muted">最近的 LINE 重設密碼紀錄（最多 5 筆）</p>
      ${rows ? `<ul data-role="line-log">${rows}</ul>` : '<p class="text-muted" data-role="line-log-empty">（沒有 LINE 重設密碼紀錄）</p>'}
      ${revokedAt ? `<p data-role="line-revoked">已於 ${esc(new Date(revokedAt + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' '))} 停用；他要重新綁定 LINE、滿 7 天並用 LINE 打過卡才恢復。</p>` : ''}`);
    const v = await ctx.ui.dialog({ title: `LINE 重設密碼 ${who}`, body, actions: [{ label: '關閉', value: null, variant: 'secondary' }, { label: '停用此人的 LINE 重設密碼', value: 'revoke', variant: 'danger' }] });
    if (v !== 'revoke') return;
    if (!(await ctx.ui.confirm(`停用 ${who} 的 LINE 重設密碼？他要重新綁定 LINE、滿 7 天並用 LINE 打過卡，才能再用 LINE 重設密碼。用在懷疑被冒綁時。`))) return;
    ctx.ui.loading(true);
    let w;
    try { w = await ctx.api.call('staff', 'lineRevoke', { emp_no: p.emp_no }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!w || !w.ok) { ctx.ui.toast((w && w.error) || '停用失敗', 'danger'); return; }
    if (w.dryrun === true) { ctx.ui.toast('試跑模式：未寫入', 'warn'); return; }
    ctx.ui.toast('已停用此人的 LINE 重設密碼', 'ok');
  }

  async function onAction(e) {
    const btn = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    const p = staff.find((x) => x.emp_no === btn.getAttribute('data-emp'));
    if (!p) return;
    const act = btn.getAttribute('data-act');
    const who = `${p.emp_no} ${p.name}`;
    if (isClockAct(act)) { handleClockAct(act, p, clockEnv()); return; }
    if (act === 'line') { await lineFlow(p); return; }

    if (act === 'confirm') {
      const body = domOf(`<p><b>確認前請先打電話給本人核對</b>（手機 ${esc(p.phone)}），確定是他本人填的再按確認。</p>
        <p>${p.status === 'active' ? '要改成' : '確認後生效'}：${esc(orgText(p, 'p_'))}</p>`);
      const v = await ctx.ui.dialog({ title: `確認 ${who}`, body, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '已核對，確認', value: 'ok', variant: 'primary' }] });
      if (v === 'ok') run('staffConfirm', { emp_no: p.emp_no }, '已確認');
    } else if (act === 'reject') {
      const body = domOf(p.status === 'pending'
        ? `<div class="field"><label class="field-label" for="rj-reason">退回原因（留在後台紀錄）</label><textarea class="input" id="rj-reason" rows="3" maxlength="200"></textarea></div>
          <p class="field-hint">退回後他填的資料與密碼會清空，要重新按「第一次使用」再送一次。原因請另外告訴他。</p>`
        : `<div class="field"><label class="field-label" for="rj-reason">退回原因（同仁會看到）</label><textarea class="input" id="rj-reason" rows="3" maxlength="200"></textarea></div>`);
      const v = await ctx.ui.dialog({ title: `退回 ${who}`, body, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '退回', value: 'ok', variant: 'danger' }] });
      if (v === 'ok') run('staffReject', { emp_no: p.emp_no, reason: body.querySelector('#rj-reason').value.trim() }, '已退回');
    } else if (act === 'edit') {
      // 還沒開通（unclaimed）：只放品牌／單位／部門／職稱。姓名走「改姓名」；生日、手機、地址由本人第一次使用時填，這裡不放、也不送
      const unopened = p.status === 'unclaimed';
      // 已有打卡對照的人改單位，後端會走調店流程（換打卡主店，必要時新開帳號）：按儲存前先講。clock_total＝confirmed 對照筆數
      // 原本單位空白的人第一次填單位走認領分支、不會新開帳號，所以不顯示
      const clockHint = (Number(p.clock_total) || 0) > 0 && p.unit
        ? '<p class="field-hint" data-role="unclaimed-clock-hint">他已經有打卡帳號；改到另一家有打卡的單位，打卡主店會跟著換過去（那家還沒有他的帳號就新開一個），原本那個改成支援。</p>' : '';
      const body = domOf(unopened
        ? `${orgFieldsHtml('ed')}<p class="field-hint" data-role="unclaimed-hint">這位同仁還沒開通；這裡填的單位與職稱會先顯示在單位名單，他本人開通時仍要自己選一次。</p>${clockHint}`
        : `${field('ed-name', '姓名', p.name)}${orgFieldsHtml('ed')}
        <div class="form-grid-2">${field('ed-birthday', '生日', p.birthday, 'date')}${field('ed-phone', '手機', p.phone, 'tel')}</div>
        ${field('ed-address', '居住地址', p.address)}${canExtra ? extraHtml(p) : ''}<p class="field-hint">後台直接改正式資料，不必再確認。</p>`);
      bindOrgFields(body, 'ed', org, { brand: p.brand, unit: p.unit, dept: p.dept, title: p.title });
      const v = await ctx.ui.dialog({ title: `改資料 ${who}`, body, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '儲存', value: 'ok', variant: 'primary' }] });
      if (v !== 'ok') return;
      const payload = { emp_no: p.emp_no };
      if (!unopened) {
        const nm = body.querySelector('#ed-name').value.trim();
        if (nm !== p.name) payload.name = nm;
        const bd = body.querySelector('#ed-birthday').value;
        if (bd && bd !== p.birthday) payload.birthday = bd;
        const ph = body.querySelector('#ed-phone').value.replace(/[\s-]/g, '');
        if (ph && ph !== p.phone) payload.phone = ph;
        const ad = body.querySelector('#ed-address').value.trim();
        if (ad && ad !== p.address) payload.address = ad;
      }
      const o = readOrgFields(body, 'ed');
      if (o.brand && (o.brand !== p.brand || o.unit !== p.unit || o.dept !== p.dept || o.title !== p.title)) Object.assign(payload, o);
      if (unopened && !('brand' in payload)) { ctx.ui.toast('請選擇品牌、單位和職稱（沒有要改請按取消）', 'danger'); return; }
      if (canExtra && !unopened) {
        // 停用部門的舊代碼也是勾選框（預設勾選）；取消勾選＝移除，保持勾選＝原樣送回
        const checked = Array.from(body.querySelectorAll('input[data-code]')).filter((n) => n.checked).map((n) => n.getAttribute('data-code'));
        const order = extraChoices(p).map((c) => c.code).concat(extraHidden(p).map((x) => x.code));
        const roleSel = (c) => { const s = body.querySelector(`select[data-role-for="${c}"]`); return c === 'ck' ? '' : (s ? s.value : roleOf(p, c)); };
        const next = order.filter((c) => checked.indexOf(c) !== -1).map((c) => ({ dept: c, title: roleSel(c) }));
        const key = (l) => l.map((x) => x.dept + ':' + x.title).sort().join(',');
        const before = (p.extra_depts || []).map((c) => ({ dept: c, title: c === 'ck' ? '' : roleOf(p, c) }));
        if (key(next) !== key(before)) payload.extra_depts = next;
      }
      run('staffEdit', payload, '已儲存');
    } else if (act === 'rename') {
      const body = domOf(field('rn-name', '全名（同仁第一次使用時要輸入這個）', p.name));
      const v = await ctx.ui.dialog({ title: `改姓名 ${p.emp_no}`, body, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '儲存', value: 'ok', variant: 'primary' }] });
      if (v === 'ok') run('staffEdit', { emp_no: p.emp_no, name: body.querySelector('#rn-name').value.trim() }, '已改名');
    } else if (act === 'unlock') {
      if (await ctx.ui.confirm(`解除 ${who} 的登入鎖定與忘記密碼鎖定？`)) run('staffUnlockReset', { emp_no: p.emp_no }, '已解鎖');
    } else if (act === 'unclaim') {
      if (await ctx.ui.confirm(`撤回 ${who} 的認領？他的密碼與個資會清空，所有登入立刻失效，名字可以重新認領。用在發現被別人冒用時。`)) {
        run('staffUnclaim', { emp_no: p.emp_no }, '已撤回');
      }
    } else if (act === 'disable') {
      if (!(await ctx.ui.confirm(`停用 ${who}？停用後不能登入，編號保留不會給別人。`))) return;
      // 停用後簽核單會自動改由別人簽，件數要在停用前讀
      ctx.ui.loading(true);
      let info;
      try { info = await fetchLeaveInfoBeforeDisable(ctx, 'staff', p); } finally { ctx.ui.loading(false); }
      if (await run('staffSetActive', { emp_no: p.emp_no, active: false }, '已停用')) showLeaveChecklist(clockEnv(), p, { disabled: true, info });
    } else if (act === 'enable') {
      if (await ctx.ui.confirm(`重新啟用 ${who}？`)) run('staffSetActive', { emp_no: p.emp_no, active: true }, '已啟用');
    }
  }

  load();
  return () => { alive = false; if (typeof document !== 'undefined' && document.removeEventListener) dropDocEsc(); };
}
