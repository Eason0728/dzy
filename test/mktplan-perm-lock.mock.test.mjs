// node test/mktplan-perm-lock.mock.test.mjs —— 年度計畫兩碼（platform.mktplan-view／edit）「誰能調對照表規則」收緊成只有 admin（Perms.gs PERM_RULE_ADMIN_ONLY）。
// 同時鎖住：這兩碼不可以併進 PERM_LOCKED——查看預設開給全公司，併進去會讓非 admin 連新增、確認同仁都被擋。
// ⚠ dzy 是 public repo：人名一律自編。
'use strict';

import { buildWorld } from './e2e/mktplan_backend.mjs';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 600) : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const VIEW = 'platform.mktplan-view', EDIT = 'platform.mktplan-edit';
const PW = 'fake-staff-pw-1';
const R = (ladder, dept, title, perm) => ({ ladder, dept, title, perm });

/** 年度計畫已初始化（正式環境的狀態）＋一位非 admin、有 platform.permmap 的人資主管 */
function world() {
  const w = buildWorld({ extraGs: ['StaffClock.gs'] });
  const { post, sb, app } = w;
  const A = sb.__admin;
  w.A = A;
  w.login = (emp) => post('login', { username: emp, password: PW }, '').data.token;
  let seq = 0;
  w.claim = (name, org) => {
    post('staffImport', { names: [name] }, A);
    const emp = post('claimLookup', { name }, '').data.emp_no;
    seq++;
    const r = post('claimSubmit', Object.assign({ name, emp_no: emp, dept: '', password: PW, birthday: '1991-03-05', phone: '09' + String(31000000 + seq), address: '新竹市假資料路' + seq + '號' }, org), '');
    if (!r.ok) throw new Error('claimSubmit 失敗 ' + r.error);
    return emp;
  };
  const setup = post('mktplanSetup', {}, A);
  w.seeded = setup.ok ? setup.data.permAdded.length : -1;
  const hm = w.claim('假人資主管', { brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hm' });
  if (!post('staffConfirm', { emp_no: hm }, A).ok) throw new Error('admin 確認人資主管失敗');
  w.HR = w.login(hm);
  w.rules = () => post('permMapGet', {}, A).data.rules;
  w.find = (ladder, dept, title, perm) => w.rules().find((r) => r.ladder === ladder && r.dept === dept && r.title === title && r.perm === perm);
  w.has = (ladder, dept, title, perm) => !!w.find(ladder, dept, title, perm);
  w.mapRows = () => JSON.stringify(app.sheets.perm_map._rows());
  w.save = (tok, add, remove) => post('permMapSave', { add: add || [], remove: remove || [] }, tok);
  return w;
}
const locked = (r) => r.ok === false && r.code === 'perm_locked';

// ── 1. 非 admin（有 platform.permmap）改不動這兩碼的規則 ──
{
  const w = world();
  const { post, HR } = w;
  const me = post('me', {}, HR).data.perms;
  ok(me.includes('platform.permmap') && me.includes('platform.staff'), '1 前置：人資主管有 platform.permmap、platform.staff，不是 admin', me);
  ok(w.seeded === 5, '1 前置：mktplanSetup 補 5 條預設規則', w.seeded);

  // 對照組：同一個人改一般功能是可以的（證明下面擋下是因為這兩碼，不是因為他沒權限）
  const ctl = w.save(HR, [R('hq', 'it', '*', 'dorm.read')]);
  ok(ctl.ok, '1 對照：人資主管新增一般功能規則可以', ctl);
  const ctlRule = w.find('hq', 'it', '*', 'dorm.read');

  const before = w.mapRows();
  const tryIt = (label, add, remove) => {
    const snap = w.mapRows();
    const r = w.save(HR, add, remove);
    ok(locked(r) && w.mapRows() === snap, label, r);
  };
  tryIt('1a ★新增含查看碼的規則 → perm_locked、沒寫入', [R('hq', 'it', '*', VIEW)]);
  tryIt('1b ★新增含編輯碼的規則 → perm_locked、沒寫入', [R('hq', 'it', '*', EDIT)]);
  tryIt('1c ★把既有規則改成查看碼（同一批刪舊加新）→ perm_locked、舊規則還在', [R('hq', 'it', '*', VIEW)], [ctlRule.rule_id]);
  tryIt('1d ★把既有規則改成編輯碼（同一批刪舊加新）→ perm_locked、舊規則還在', [R('hq', 'it', '*', EDIT)], [ctlRule.rule_id]);
  const rv = w.find('store', '', '*', VIEW), re = w.find('hq', 'marketing', '*', EDIT);
  tryIt('1e ★刪除含查看碼的規則 → perm_locked', [], [rv.rule_id]);
  tryIt('1f ★刪除含編輯碼的規則 → perm_locked', [], [re.rule_id]);
  tryIt('1g ★把年度計畫規則改成別的功能（刪年度計畫＋加一般）→ perm_locked', [R('hq', 'it', '*', 'dorm.write')], [re.rule_id]);
  tryIt('1h ★新增一批夾帶一條年度計畫 → 整批擋', [R('hq', 'it', '*', 'dorm.write'), R('hq', 'it', '*', VIEW)]);
  tryIt('1i ★刪除一批夾帶一條年度計畫 → 整批擋', [], [ctlRule.rule_id, re.rule_id]);
  ok(w.mapRows() === before, '1j 以上全部試完 perm_map 一格沒變');

  // 個別例外本來就只有 admin 能給（人資主管只能動 STORE_HR_GRANTABLE）
  for (const perm of [VIEW, EDIT]) {
    const r = post('permExSave', { emp_no: w.people.none.emp, perm, mode: 'add', until: '', note: '測試' }, HR);
    ok(r.ok === false && r.code === 'no_perm', '1k 個別例外（原本就擋）：人資主管給 ' + perm + ' → no_perm', r);
    const ex = post('permExList', {}, w.A).data.items.find((x) => x.perm === perm);
    const rr = post('permExRevoke', { ex_id: ex.ex_id }, HR);
    ok(rr.ok === false && rr.code === 'no_perm', '1l 個別例外（原本就擋）：人資主管撤銷 ' + perm + ' → no_perm', rr);
  }

  const g = post('permMapGet', {}, HR).data;
  ok(g.locked.includes(VIEW) && g.locked.includes(EDIT), '1m ★畫面拿到的 locked 含兩碼（顯示「只有系統管理員能改」）', g.locked);
  ok(!w.sb.PERM_LOCKED.includes(VIEW) && !w.sb.PERM_LOCKED.includes(EDIT), '1n 兩碼沒有併進 PERM_LOCKED');
}

// ── 2. admin 照常能新增、修改、刪除 ──
{
  const w = world();
  const { A } = w;
  for (const [perm, n] of [[VIEW, '查看'], [EDIT, '編輯']]) {
    const a = w.save(A, [R('hq', 'it', '*', perm)]);
    ok(a.ok && w.has('hq', 'it', '*', perm), '2 admin 新增' + n + '碼規則', a);
    const del = w.save(A, [], [w.find('hq', 'it', '*', perm).rule_id]);
    ok(del.ok && !w.has('hq', 'it', '*', perm), '2 admin 刪除' + n + '碼規則', del);
    w.save(A, [R('hq', 'it', '*', 'dorm.read')]);
    const mod = w.save(A, [R('hq', 'it', '*', perm)], [w.find('hq', 'it', '*', 'dorm.read').rule_id]);
    ok(mod.ok && w.has('hq', 'it', '*', perm) && !w.has('hq', 'it', '*', 'dorm.read'), '2 admin 把既有規則改成' + n + '碼（同一批刪舊加新）', mod);
    w.save(A, [], [w.find('hq', 'it', '*', perm).rule_id]);
  }
  const mix = w.save(A, [R('hq', 'it', '*', 'dorm.write'), R('hq', 'it', '*', VIEW)], [w.find('store', '', '*', VIEW).rule_id]);
  ok(mix.ok && w.has('hq', 'it', '*', VIEW) && !w.has('store', '', '*', VIEW), '2 admin 混合一批（新增＋刪除）', mix);
}

// ── 3. mktplanSetup 仍能補預設規則（它直接寫表，不經權限設定的檢查） ──
{
  const w = world();
  const { post, app, A } = w;
  const data = app.sheets.perm_map._data;
  const n0 = data.length;
  for (let i = data.length - 1; i >= 1; i--) if (String(data[i][4]).indexOf('platform.mktplan-') === 0) data.splice(i, 1);
  ok(n0 - data.length === 5, '3 前置：整列拿掉 5 條年度計畫規則', n0 - data.length);
  const r = post('mktplanSetup', {}, A);
  ok(r.ok && r.data.permAdded.length === 5 && data.length === n0, '3 admin 重按初始化：5 條補回', r);
  const h = post('mktplanSetup', {}, w.HR);
  ok(h.ok === false && h.error === 'forbidden', '3 非 admin 仍不能初始化', h);
}

// ── 4. 回歸：非 admin 的人事作業照常（查看碼全公司都有，不能因此被擋） ──
{
  const w = world();
  const { post, HR, sb } = w;
  const pt = w.claim('假新進計時', { brand: 'mzt', unit: 'mzt-gf', title: 'pt' });
  const c = post('staffConfirm', { emp_no: pt }, HR);
  ok(c.ok, '4a ★人資主管確認一般門市計時（新進認領）', c);

  const today = sb.clkTodayOf_(new Date());
  const a1 = post('staffCreateByUnit', { name: '假新人一', unit: 'mzt-gf', title: 'pt', hire_date: today, phone: '0912000111' }, HR);
  ok(a1.ok, '4b ★人資主管新增同仁', a1);
  const a2 = post('staffCreateByUnit', { name: '假新人二', title: 'pt', hire_date: today, phone: '0912000222' }, w.people.storeSm.token);
  ok(a2.ok, '4c ★店長新增本店同仁', a2);

  const it = w.claim('假資訊同仁', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hs' });
  ok(post('staffConfirm', { emp_no: it }, w.A).ok, '4 前置：資訊同仁開通');
  const e = post('staffEdit', { emp_no: it, dept: 'marketing' }, HR);
  ok(e.ok, '4d ★人資主管把資訊同仁調進行銷部', e);
  const p = post('me', {}, w.login(it)).data.perms;
  ok(p.includes(EDIT), '4e 調進行銷部即依預設規則拿到編輯（既有行為，本次不擋）', p);
}

// ── 5. 既有持有者：7 種帳號的年度計畫權限與 mktplanMeta 與改動前相同（下面的期望值在改動前的程式上跑出來也一樣） ──
{
  const w = world();
  const { post, people: P } = w;
  const got = {};
  for (const k of ['mkt', 'mktHm', 'viewer', 'editorEx', 'storeSm', 'storePt', 'office']) {
    const tok = w.login(P[k].emp);
    const perms = post('me', {}, tok).data.perms.filter((x) => x.startsWith('platform.mktplan')).sort();
    const m = post('mktplanMeta', {}, tok);
    got[k] = [perms.map((x) => x.slice('platform.mktplan-'.length)).join('+'), m.ok, m.ok && m.data.can_edit];
  }
  const want = {
    mkt: ['edit+view', true, true], mktHm: ['edit+view', true, true], viewer: ['view', true, false], editorEx: ['edit+view', true, true],
    storeSm: ['view', true, false], storePt: ['view', true, false], office: ['view', true, false]
  };
  ok(eq(got, want), '5 7 種帳號的年度計畫權限、mktplanMeta 可看／可編輯不變', got);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
