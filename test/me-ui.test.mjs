// node test/me-ui.test.mjs —— 「我的資料」改外觀（2026-12-22，只改畫面）：我能用的功能分組、個人資料表單收合、我的單位一人一列與「⋯」選單、待審核空狀態
// 全部假資料。重點：動作與請求沒變（⋯ 選單裡的按鈕、標題、data-act 和同仁名單那組逐顆相同），誰看得到什麼沒變。
'use strict';
const { esc } = await import('../platform/fmt.js');
const B = await import('../modules/me/perm-block.js');
const CU = await import('../modules/staff-shared/clock-ui.js');
const { mountProfile } = await import('../modules/me/views/profile.js');
const { mountReview } = await import('../modules/me/views/review.js');

let passed = 0, failed = 0;
const ok = (c, label, extra) => { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const flush = (n = 12) => new Promise((r) => { let k = n; (function s() { if (k-- <= 0) return r(); setImmediate(s); })(); });

// ============ 1. 我能用的功能：依「公告與我／人／店／錢」分組 ============
const prof = { title_name: '店長', dept_name: '人資部' };
const work = { map: { 'platform.review': 'self', 'platform.staff': 'people', 'platform.att': 'people', 'audit.read.own': 'store', 'cashbook.write': 'money', 'platform.permmap': 'system' }, names: { self: '公告與我', people: '人', store: '店', money: '錢', system: '系統設定' } };
const items = [
  { perm: 'cashbook.write', source: 'fin', via: 'extra', name_zh: '收支管理' },
  { perm: 'platform.staff', source: 'dept' }, { perm: 'platform.att', source: 'role', name_zh: '考勤管理' },
  { perm: 'audit.read.own', source: 'title' }, { perm: 'audit.read.own', source: 'exception', until: '2026-10-31' },
  { perm: 'platform.review', source: 'acting' }, { perm: 'platform.permmap', source: 'role', name_zh: '改權限對照表' },
  { perm: 'mystery.perm', source: 'role', name_zh: '沒對到模組的功能' }, { perm: 'platform.login', source: 'role' }
];
{
  const h = B.permBlockHtml({ enabled: true, items, audit_scope: ['a'] }, prof, esc, work);
  const groups = [...h.matchAll(/data-role="my-perm-group" data-work="(\w+)"><div class="me-pgt">([^<]*)</g)].map((m) => m[1] + ':' + m[2]);
  ok(JSON.stringify(groups) === JSON.stringify(['self:公告與我', 'people:人', 'store:店', 'money:錢', 'system:系統設定', 'other:其他']), '1 分組順序：公告與我、人、店、錢、系統設定、其他', groups);
  ok(/我能用的功能/.test(h) && />7 項</.test(h), '1 標題「我能用的功能 N 項」（隱藏的登入碼不算）', h.slice(0, 200));
  ok(/因為財務部|因為兼任財務部/.test(h) && h.includes('因為部門：人資部') && h.includes('因為兼任店長') && h.includes('因為職稱：店長') && h.includes('個別例外，到 10/31'), '1 來源說明留在標籤小字：因為兼任財務部、因為部門、因為兼任店長、因為職稱、個別例外');
  ok(!/<small>系統角色<\/small>/.test(h) && h.includes('title="考勤管理：系統角色"'), '1 「系統角色」不佔版面，放在 title');
  ok(h.includes('稽核範圍：自己店') && h.includes('data-role="my-scope"'), '1 稽核範圍照舊');
  ok(!h.includes('<table') && !h.includes('platform.login'), '1 不再是每列一行的表格');
  const lone = B.permBlockHtml({ enabled: true, items: [{ perm: '*', source: 'role' }] }, prof, esc, work);
  ok(!lone.includes('me-pgt') && lone.includes('全部功能'), '1 只有「全部功能」（對不到模組）時不寫分組標題', lone);
  ok(B.permBlockHtml({ enabled: false }, prof, esc, work) === '' && B.permBlockHtml(null, prof, esc) === '', '1 enabled:false 整塊不顯示');
  ok(B.permBlockHtml({ enabled: true, items: [] }, prof, esc, work).includes('目前沒有額外的功能'), '1 沒有功能時一句話');
  const nowork = B.permBlockHtml({ enabled: true, items: [{ perm: 'dorm.read', source: 'title' }] }, prof, esc);
  ok(nowork.includes('看宿舍清單') && nowork.includes('因為職稱：店長') && !nowork.includes('me-pgt'), '1 讀不到模組清單時退回不分組，內容不少');
}
{ // 讀真的 manifest：權限碼對到的分組（只讀）
  const w = await B.loadWorkInfo();
  ok(w && w.map['platform.staff'] === 'people' && w.map['audit.read.own'] === 'store' && w.map['cashbook.write'] === 'money' && w.map['platform.review'] === 'self' && w.map['platform.permmap'] === 'system', '1 真 manifest：同仁名單＝人、稽核＝店、收支＝錢、待審核＝公告與我、權限設定＝系統設定', w && w.map);
  ok(w && w.names.people === '人' && w.names.store === '店' && w.names.money === '錢' && w.names.self === '公告與我', '1 組名取 WORK_GROUPS 冒號前', w && w.names);
}

// ============ 2. 個人資料：修改表單按了才展開 ============
class Fake {
  constructor() { this.value = ''; this.hidden = false; this.textContent = ''; this._ls = {}; this._html = ''; this._q = new Map(); this.attrs = {}; this.clicked = 0; }
  set innerHTML(h) { this._html = String(h); this._q = new Map(); }
  get innerHTML() { return this._html; }
  addEventListener(t, fn) { (this._ls[t] = this._ls[t] || []).push(fn); }
  removeEventListener(t, fn) { const a = this._ls[t] || []; const i = a.indexOf(fn); if (i !== -1) a.splice(i, 1); }
  fire(t, ev) { for (const fn of (this._ls[t] || []).slice()) fn(Object.assign({ preventDefault() {}, target: this }, ev || {})); }
  focus() {}
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  closest(sel) { return this.getAttribute(sel.replace(/^\[|\]$/g, '')) !== null ? this : null; }
  click() { this.clicked++; }
  querySelector(sel) {
    if (this._q.has(sel)) return this._q.get(sel);
    let re = null;
    if (sel.startsWith('#')) re = new RegExp(`<[^>]*\\bid="${sel.slice(1)}"[^>]*>`);
    else { const m = /^\[([\w-]+)="([^"]+)"\]$/.exec(sel); if (m) re = new RegExp(`<[^>]*\\b${m[1]}="${m[2]}"[^>]*>`); }
    const tag = re ? (re.exec(this._html) || [null])[0] : null;
    if (!tag) return null;
    const n = new Fake();
    n.hidden = /\shidden[\s>]/.test(tag);
    this._q.set(sel, n);
    return n;
  }
}
const ORG = { brands: [{ code: 'mala', name: '小辛辣' }], units: [{ code: 'u1', name: '新竹光復', parent: 'mala', ladder: 'store' }], depts: [], titles: [{ code: 'ft', name: '正職同仁', parent: 'store', rank: 2 }] };
const PROFILE = { emp_no: 'DZY100', name: '測試甲', status: 'active', brand: 'mala', unit: 'u1', dept: '', title: 'ft', brand_name: '小辛辣', unit_name: '新竹光復', dept_name: '', title_name: '正職同仁',
  phone: '0911000100', address: '測試市測試路 1 號', birthday: '1995-05-05', extra_depts: ['x'], extra_dept_names: ['財務部'], extra_titles: ['hs'], has_pending_change: false, reject_reason: '' };
function ctxOf(handler) {
  const c = { calls: [], toasts: [] };
  c.fmt = { esc };
  c.can = () => false;
  c.api = { call: async (mod, action, payload) => { c.calls.push({ action, payload }); return handler(action, payload); } };
  c.ui = { loading() {}, toast(m, t) { c.toasts.push([m, t]); }, async confirm() { return true; }, async dialog() { return null; } };
  return c;
}
{
  const el = new Fake();
  const ctx = ctxOf((a) => (a === 'myProfile' ? { ok: true, data: PROFILE } : a === 'orgOptions' ? { ok: true, data: ORG } : { ok: false, error: 'x' }));
  const stop = mountProfile(el, ctx);
  await flush();
  const h = el.innerHTML;
  ok(/<form[^>]*data-role="form"[^>]*\shidden/.test(h), '2 ★修改表單一開始是收合的（hidden）');
  ok(h.includes('0911000100') && h.includes('1995-05-05') && h.includes('測試市測試路 1 號') && h.includes('兼任：財務部（同仁）') && h.includes('小辛辣／新竹光復／正職同仁'), '2 身分卡有手機、生日、地址、兼任、單位職稱');
  ok(!/class="tag[^"]*">(已確認|等後台確認)</.test(h), '2 已確認的人不掛狀態標籤');
  ok(h.includes('data-act="change-password"') && h.includes('data-act="edit-profile"'), '2 右下有「修改密碼」「修改資料」');
  const form = el.querySelector('[data-role="form"]');
  const edit = (act) => { const b = new Fake(); b.attrs['data-act'] = act; return b; };
  el.fire('click', { target: edit('edit-profile') });
  ok(form.hidden === false, '2 ★按「修改資料」才展開');
  el.fire('click', { target: edit('cancel-edit') });
  ok(form.hidden === true, '2 「取消」收回去');
  // 修改密碼：點殼那顆既有的按鈕（開同一個對話框）；找不到就說在哪裡改
  const pwBtn = new Fake();
  globalThis.document = { querySelector: (s) => (s === '[data-nav="__password__"]' ? pwBtn : null) };
  el.fire('click', { target: edit('change-password') });
  ok(pwBtn.clicked === 1, '2 ★「修改密碼」開殼的同一個改密碼對話框（點它的按鈕）');
  globalThis.document = { querySelector: () => null };
  el.fire('click', { target: edit('change-password') });
  ok(ctx.toasts.length === 1 && /改密碼/.test(ctx.toasts[0][0]), '2 殼的按鈕找不到時，提示去哪裡改');
  delete globalThis.document;
  if (typeof stop === 'function') stop();
  // 被退回的人：退回原因照舊
  const el2 = new Fake();
  const ctx2 = ctxOf((a) => (a === 'myProfile' ? { ok: true, data: Object.assign({}, PROFILE, { status: 'rejected', reject_reason: '單位選錯了' }) } : a === 'orgOptions' ? { ok: true, data: ORG } : { ok: false, error: 'x' }));
  mountProfile(el2, ctx2); await flush();
  ok(el2.innerHTML.includes('退回原因：單位選錯了。請修改後再按「送出」。') && el2.innerHTML.includes('被退回') && el2.innerHTML.includes('>送出<'), '2 被退回：退回原因、「被退回」標籤、送出鈕照舊');
}

// ============ 3. 我的單位：一人一列、「⋯」選單 ============
const mkEl = () => ({ innerHTML: '', _l: {}, addEventListener(t, f) { this._l[t] = f; }, removeEventListener() {} });
const P = (e, name, status, extra) => Object.assign({ emp_no: e, name, status, unit: 'u-gf', unit_name: '小辛辣 新竹光復', title: 'pt', title_name: '計時同仁', hire_date: '2025-03-01', last_day: '', clocks: [], clock_total: 0, clock_stopped: 0, can_cancel_leave: false }, extra || {});
const mkCtx = (ppl, extra, rec) => ({ params: {}, can: () => false, fmt: { esc }, ui: {
  async dialog(o) { (rec || []).push(o.title); return null; }, async confirm(m) { (rec || []).push(m); return false; }, toast() {}, loading() {} },
  api: { call: async (mod, a) => {
    if (a === 'staffUnitList') return { ok: true, data: Object.assign({ people: ppl, unit: 'u-gf', unit_name: '小辛辣 新竹光復' }, extra || {}) };
    if (a === 'orgOptions') return { ok: true, data: { brands: [], units: [{ code: 'u-gf', name: '小辛辣 新竹光復' }], depts: [], titles: [] } };
    return { ok: true, data: { outbox_failed: [] } };
  } } });
const wait = () => new Promise((r) => setTimeout(r, 20));
globalThis.document = { createElement: () => ({ set innerHTML(h) { this._h = h; }, get innerHTML() { return this._h; }, querySelector: () => null, querySelectorAll: () => [] }) };   // 對話框 body 只需要能建
const click = (el, act, attrs) => el._l.click({ target: { closest: () => ({ getAttribute: (k) => (k === 'data-act' ? act : (attrs && attrs[k] !== undefined ? attrs[k] : null)) }) } });
const rowsOf = (h) => h.split('data-role="team-row"').slice(1);
const acts = (html) => [...html.matchAll(/data-act="([\w-]+)"/g)].map((m) => m[1]);
const labels = (html) => [...html.matchAll(/data-act="[\w-]+"[^>]*>([^<]+)</g)].map((m) => m[1]);
{
  const rec = [];
  const ppl = [P('A1', '甲', 'active', { clocks: [{ store_code: 'g', store_name: '光復', emp_id: 'G01', role: 'home' }], clock_total: 1 }), P('A2', '乙', 'unclaimed'), P('A3', '丙', 'active', { last_day: '2026-12-31', can_cancel_leave: true, clock_total: 1 }), P('A4', '丁', 'disabled', { last_day: '2026-11-30' })];
  const el = mkEl();
  const stop = CU.mountTeam(el, { ctx: mkCtx(ppl, null, rec), mod: 'me', viewer: { isHq: false, isLead: true } });
  await wait();
  let h = el.innerHTML;
  const r1 = rowsOf(h)[0];
  ok(/<td class="c-emp">A1<\/td>\s*<td class="c-name">甲<\/td>\s*<td class="c-title">計時同仁<\/td>\s*<td class="c-unit">小辛辣 新竹光復<\/td>/.test(r1), '3 一人一列：編號、姓名、職稱、單位', r1.slice(0, 300));
  ok(/<td class="c-hire" data-role="team-hire">2025-03-01<\/td>/.test(r1) && /<th class="c-hire">到職日<\/th>/.test(h), '3 ★到職日放回列上（電腦版一欄；視窗窄或手機這欄隱藏、改在「⋯」選單最上面看）', r1.slice(0, 400));
  ok(!/data-act="(leave|link|rename-clock)"/.test(h) && !/class="tag tag-ok"/.test(h) && !h.includes('>在職<') && !h.includes('>已開通<'), '3 ★動作不攤在列上（收進「⋯」）、列上不寫「在職」「已開通」');
  ok(/<td class="c-status"><\/td>/.test(r1) && /還沒開通/.test(rowsOf(h)[1]) && /12\/31 離職/.test(rowsOf(h)[2]), '3 ★狀態只在不正常時出現：正常的空白、還沒開通、即將離職（12/31 離職）');
  ok(h.includes('data-act="add"') && h.includes('data-role="add-staff"') && h.includes('placeholder="找姓名、編號"') && />在職 3</.test(h) && />已離職 1</.test(h), '3 上面一排：搜尋、在職／還沒開通／已離職（帶數字）、新增同仁');
  click(el, 'row-menu', { 'data-emp': 'A1' }); await wait();
  h = el.innerHTML;
  ok(/data-role="team-menu" data-emp="A1"/.test(h) && h.includes('到職 2025-03-01') && h.includes('打卡：光復 G01（主店）'), '3 點「⋯」：選單出現，最上面有到職日與打卡編號（原本卡片上的資訊沒少）');
  const menuActs = (hh) => [...hh.split('data-role="team-menu"')[1].matchAll(/role="menuitem" data-act="([\w-]+)"/g)].map((m) => m[1]);
  ok(JSON.stringify(menuActs(h)) === JSON.stringify(['leave', 'link']), '3 店長看得到的動作：登記離職、顯示打卡連結（沒有改名、復職）', menuActs(h));
  click(el, 'leave', { 'data-emp': 'A1' }); await wait();
  ok(rec[0] === '登記離職 A1 甲' && !/data-role="team-menu"/.test(el.innerHTML), '3 ★點「登記離職」：關掉選單、跳出的對話框標題跟以前一樣', rec);
  click(el, 'row-menu', { 'data-emp': 'A3' }); await wait();
  ok(/data-act="leave-cancel"/.test(el.innerHTML) && labels(el.innerHTML.split('data-role="team-menu"')[1]).includes('改離職日'), '3 離職中的人：改離職日、撤銷離職');
  click(el, 'leave-cancel', { 'data-emp': 'A3' }); await wait();
  ok(rec[1] === '撤銷 A3 丙 的離職登記？（12/31 離職）', '3 ★撤銷離職的確認句跟以前一樣', rec);
  click(el, 'seg', { 'data-seg': 'left' }); await wait();
  ok(rowsOf(el.innerHTML).length === 1 && /停用・11\/30 離職/.test(el.innerHTML), '3 「已離職」只列停用的人，標「停用・11/30 離職」');
  if (typeof stop === 'function') stop();
}
{ // 每顆動作鈕：⋯ 選單裡的 data-act 與標題，跟同仁名單用的 clockButtonsHtml 逐顆相同（誰看得到什麼沒變）
  const people = [P('B1', '甲', 'active', { clock_total: 1 }), P('B2', '乙', 'active', { last_day: '2026-12-31', can_cancel_leave: true, clock_total: 1 }), P('B3', '丙', 'disabled'),
    P('B4', '丁', 'active', { no_home: true }), P('B5', '戊', 'unclaimed'), P('B6', '己', 'active', { is_self: true, clock_total: 1 })];
  for (const [vn, v] of [['店長', { isHq: false, isLead: true }], ['總部', { isHq: true, isLead: false }], ['沒有權限', { isHq: false, isLead: false }]]) {
    const same = people.every((p) => JSON.stringify(acts(CU.clockMenuItemsHtml(p, v))) === JSON.stringify(acts(CU.clockButtonsHtml(p, v))) && JSON.stringify(labels(CU.clockMenuItemsHtml(p, v))) === JSON.stringify(labels(CU.clockButtonsHtml(p, v))));
    ok(same, `3 ★${vn}視角：「⋯」選單的動作與標題＝改版前每列的按鈕（逐人逐顆）`, people.map((p) => [acts(CU.clockMenuItemsHtml(p, v)), acts(CU.clockButtonsHtml(p, v))]));
  }
}
{ // 搜尋、門市切換、總部單位篩選
  const ppl = [P('C1', '測試甲', 'active'), P('C2', '測試乙', 'active'), P('C3', '測試甲二', 'active')];
  const el = mkEl();
  const stop = CU.mountTeam(el, { ctx: mkCtx(ppl, { units: [{ code: 'u-gf', name: '新竹光復' }, { code: 'u-ml', name: '台中美村' }] }), mod: 'me', viewer: { isHq: false, isLead: true } });
  await wait();
  ok(/data-role="unit-switch"/.test(el.innerHTML) && (el.innerHTML.match(/<option /g) || []).length === 2, '3 管兩家以上：門市切換照舊（unit-switch）');
  el._l.input({ target: { getAttribute: (k) => (k === 'data-role' ? 'team-search' : null), value: '測試甲' } });
  ok(rowsOf(el.innerHTML).length === 2 && !/data-emp="C2"/.test(el.innerHTML), '3 搜尋「測試甲」：只剩名字含「測試甲」的兩位');
  el._l.input({ target: { getAttribute: (k) => (k === 'data-role' ? 'team-search' : null), value: 'c2' } });
  ok(rowsOf(el.innerHTML).length === 1 && /data-emp="C2"/.test(el.innerHTML), '3 搜尋編號（不分大小寫）');
  if (typeof stop === 'function') stop();
}

// ============ 4. 待審核：沒有資料時一句話 ============
{
  const el = new Fake();
  const ctx = ctxOf((a) => (a === 'unitPending' ? { ok: true, data: { people: [], applies: [], scope_name: '新竹光復' } } : { ok: true, data: { brands: [], units: [], depts: [], titles: [] } }));
  mountReview(el, ctx); await flush();
  ok(el.innerHTML.includes('data-role="review-empty"') && el.innerHTML.includes('目前沒有等你審核的同仁') && !el.innerHTML.includes('第一次使用送出資料後'), '4 沒有人等審核：一句話的空狀態（不放長說明）');
}

console.log(`\n通過 ${passed}／${passed + failed}`);
process.exit(failed ? 1 : 0);
