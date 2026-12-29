// node test/eng-ext-perms.mock.test.mjs —— 工程部門第二批 20 支 action 的權限（docs/eng/spec-batch2.md 9.1 R-01、R-02；D1：四個功能只給工）
// 營（ops）、財（fin）、營＋財、沒碼（plain）、不相干部門（other）各打 Code.gs 實際登記的全部第二批 action → 全被擋，回應全文沒有廠商名、電話、報修內容、店名、金額、編號；
// 沒登入 → unauthorized；工（非管）在功能還沒開放時 → not_open／forbidden；被擋的請求一格都沒寫（eng_* 全表快照前後相同）。
// 兩種世界各跑一次：功能試用中、功能已正式使用。
// ⚠ dzy 是公開 repo：全部假資料。
'use strict';

import fs from 'node:fs';
import crypto from 'node:crypto';
import { buildWorld } from './eng-world.mjs';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1800) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

// ---- 第二批 action 清單：從 Code.gs 實際登記讀出來（switch 的 case），不手抄 ----
const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
const NEW = [...code.matchAll(/case '((?:engExt|engVendor|engRepair)\w*)':/g)].map((m) => m[1]);
ok(NEW.length === 20 && new Set(NEW).size === 20, '[登記] Code.gs switch 登記的第二批 action 共 20 支（6 讀＋14 寫）', NEW);

const SECRETS = ['示範水電行', '示範冷凍空調行', '0900-000-002', '0900-000-003', '冷藏櫃不冷', '下午開始溫度', '示範聯絡人', '示範報價', '38000', '新竹光復', '台北六張犁', 'EW-MJB3', 'ER-MJB3', 'EN-MJB3'];

function run(label, liveFirst) {
  const w = buildWorld();
  const sb = w.sb;
  const A = w.admin;
  const tok = (who) => (who === 'admin' ? A : who === 'anon' ? '' : w.T(who));
  const P = (a, p, who) => w.post(a, p || {}, tok(who || 'admin'));
  const snap = () => J(Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).sort().map((n) => [n, w.app.sheets[n]._rows()]));
  let fseq = 0;
  const up = (who) => {
    fseq++;
    const hex = crypto.createHash('sha256').update('perm' + label + fseq).digest('hex');
    const actor = who === 'admin' ? sb.engEnter_(A, 'edit').actor : w.people[who].emp;
    const r = sb.engFileRegister_(actor, { kind: 'photo', mime: 'image/jpeg', bytes: 2000 + fseq, sha256: hex, name: 'x' });
    sb.engFileCommit_(r.id, { bytes: 2000 + fseq, sha256: hex });
    return r.id;
  };
  ok(P('engSetup', {}, 'admin').ok && P('engExtSetup', { feature: 'repair' }, 'admin').ok, '[' + label + '] 前置：初始化');
  const V = 'EW-MJB301-0001', R = 'ER-MJB302-0002', Q = 'EN-MJB303-0003';
  const seed = (who) => {
    const okAll = [
      P('engVendorSave', { id: V, name: '示範水電行', contact: '示範聯絡人', phone: '0900-000-002', skills: ['s01'] }, who).ok,
      P('engVendorQuoteAdd', { id: Q, vendor_id: V, on: '2026-12-20', title: '示範報價', amount: 38000 }, who).ok,
      P('engRepairCreate', { id: R, site: 'U:mala-gf', title: '冷藏櫃不冷', detail: '下午開始溫度 12 度', skill: 's03', urgent: true, reported_on: '2026-12-20', photos: [up(who)] }, who).ok,
      P('engRepairStep', { id: R, ver: 1, to: 'sent', vendor_id: V, on: '2026-12-21' }, who).ok
    ];
    return okAll.every(Boolean);
  };
  if (liveFirst) {
    ok(P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin').ok, '[' + label + '] 前置：功能開始正式使用（沒有測試資料可清）');
    ok(seed('eng1'), '[' + label + '] 前置：工（甲）建好廠商、報價、報修單並派工（正式資料）');
  } else {
    ok(seed('admin'), '[' + label + '] 前置：管在試用期建好廠商、報價、報修單並派工');
  }
  const verV = sb.engStore_().find('eng_vendors', V).ver;
  const verR = sb.engStore_().find('eng_repairs', R).ver;
  // 每支 action 帶「真的會成功」的 payload：被擋時才證明是權限擋的，不是參數錯
  const PAY = {
    engExtMe: {}, engExtAlerts: {},
    engExtSetup: { feature: 'repair' }, engExtGoLive: { feature: 'repair', confirm: '開始正式使用' }, engExtPurge: { feature: 'repair', confirm: '清除測試資料' },
    engExtSettingSave: { key: 'repair_slow_days', value: 5, expected_at: '' },
    engVendorList: { include_off: true }, engVendorGet: { id: V },
    engVendorSave: { id: V, ver: verV, name: '示範水電行乙', phone: '0900-000-009', skills: ['s01'] },
    engVendorOff: { id: V, ver: verV, off: true, reason: '示範' },
    engVendorQuoteAdd: { id: 'EN-MJB304-0004', vendor_id: V, on: '2026-12-20', title: '示範報價乙', amount: 100 },
    engVendorQuoteVoid: { id: Q, ver: 1, reason: '示範' },
    engRepairList: { filter: 'all' }, engRepairGet: { id: R },
    engRepairCreate: { id: 'ER-MJB305-0005', site: 'U:mala-gf', title: '示範新報修', reported_on: '2026-12-20', photos: [up('eng2')] },
    engRepairSave: { id: R, ver: verR, title: '示範改標題' },
    engRepairStep: { id: R, ver: verR, to: 'doing' },
    engRepairBack: { id: R, ver: verR, reason: '示範' },
    engRepairNote: { id: 'EN-MJB306-0006', repair_id: R, text: '示範紀錄' },
    engRepairVoid: { id: R, ver: verR, reason: '示範' }
  };
  ok(NEW.every((a) => PAY[a] !== undefined), '[' + label + '] 每支都有對應的測試 payload（清單與 Code.gs 一致）', NEW.filter((a) => PAY[a] === undefined));
  const s0 = snap();
  const bad = [], leak = [];
  ['ops', 'fin', 'both', 'plain', 'other'].forEach((who) => NEW.forEach((a) => {
    const r = P(a, PAY[a], who);
    if (!(r && r.ok === false && r.error === 'forbidden' && r.data === undefined)) bad.push(who + ':' + a + ':' + J(r).slice(0, 100));
    const hit = SECRETS.filter((x) => J(r).indexOf(x) !== -1).concat(/\d{4,}/.test(J(r).replace(/"message":"[^"]*"/, '')) ? ['數字'] : []);
    if (hit.length) leak.push(who + ':' + a + ':' + hit.join('/'));
  }));
  ok(bad.length === 0, '[' + label + '] 營、財、營＋財、沒碼、不相干部門 各打 20 支 → 全部 forbidden（100 次）', bad);
  ok(leak.length === 0, '[' + label + '] 被擋的回應全文沒有廠商名、電話、報修內容、店名、金額、編號', leak);
  ok(snap() === s0, '[' + label + '] 被擋的 100 次請求：eng_* 全表快照前後相同（一格都沒寫）');
  // 沒登入
  const anon = NEW.map((a) => [a, P(a, PAY[a], 'anon')]).filter(([, r]) => !(r.ok === false && r.error === 'unauthorized'));
  ok(anon.length === 0 && snap() === s0, '[' + label + '] 沒登入 → 20 支全部 unauthorized、沒寫任何東西', anon.map(([a]) => a));
  // 回應投影：被擋的回應只有 {ok,error,message}
  ok(J(Object.keys(P('engVendorList', {}, 'ops')).sort()) === J(['error', 'message', 'ok']), '[' + label + '] 被擋的回應只有 ok、error、message');
  // 工（非管）
  if (!liveFirst) {
    const res = NEW.map((a) => [a, P(a, PAY[a], 'eng1')]);
    const blocked = res.filter(([a, r]) => a !== 'engExtMe' && a !== 'engExtAlerts');
    ok(blocked.every(([, r]) => r.ok === false && (r.error === 'not_open' || r.error === 'forbidden')) && blocked.length === 18, '[' + label + '] 工（非管、功能還在試用）：其餘 18 支全被擋（not_open；管專用的三支 forbidden）', blocked.filter(([, r]) => !(r.ok === false)).map(([a]) => a));
    eq(blocked.filter(([, r]) => r.error === 'forbidden').map(([a]) => a), ['engExtSetup', 'engExtGoLive', 'engExtPurge'], '[' + label + '] 只有管專用的 setup／go-live／purge 回 forbidden，其餘 not_open');
    const rBlocked = J(blocked.map(([, r]) => r));
    ok(SECRETS.every((x) => rBlocked.indexOf(x) === -1), '[' + label + '] 工（非管）被擋的 18 支：回應全文沒有廠商、報修、店名資料');
    // 兩支例外：engExtMe（要告訴非管「還沒開放」）、engExtAlerts（只含已開放的功能）→ 成功但不含任何報修／廠商資料
    const me = res.find(([a]) => a === 'engExtMe')[1], al = res.find(([a]) => a === 'engExtAlerts')[1];
    ok(me.ok === true && me.data.features.repair.open === false && me.data.features.repair.live === false && al.ok === true && J(al.data) === '{}', '[' + label + '] 例外（規格 5.1）：engExtMe 回「還沒開放」、engExtAlerts 回空物件', { me: me.data && me.data.features, al });
    const rExc = J([me, al]).replace(/"sites":\[[^\]]*\]/, '');
    ok(SECRETS.filter((x) => x !== '新竹光復' && x !== '台北六張犁').every((x) => rExc.indexOf(x) === -1) && !/ER-|EW-|EN-/.test(rExc), '[' + label + '] 兩支例外的回應也沒有廠商、報修、報價資料（只有選店清單）');
    ok(snap() === s0, '[' + label + '] 工（非管）打 20 支之後 eng_* 仍一格沒變');
    // 對照：管同一組 payload 的讀取是通的
    ok(P('engVendorList', PAY.engVendorList, 'admin').data.rows[0].phone === '0900-000-002' && P('engRepairGet', PAY.engRepairGet, 'admin').ok, '[' + label + '] （對照）管讀得到廠商電話與報修單');
  } else {
    ok(P('engVendorList', PAY.engVendorList, 'eng1').data.rows[0].phone === '0900-000-002' && P('engRepairGet', PAY.engRepairGet, 'eng2').ok, '[' + label + '] （對照）正式後工（甲、乙）讀得到廠商電話與報修單');
    ok(['engExtSetup', 'engExtGoLive', 'engExtPurge'].every((a) => P(a, PAY[a], 'eng1').error === 'forbidden'), '[' + label + '] 正式後工仍不能 setup／go-live／purge');
    ok(snap() === s0, '[' + label + '] 以上對照全是讀取或被擋，eng_* 沒變');
  }
  // 檔案：營、財讀不到報修照片與報價檔
  const files = sb.engStore_().all('eng_files').filter((f) => f.bound_type === 'repair' || f.bound_type === 'vendor_quote');
  ok(files.length >= 1 && files.every((f) => ['ops', 'fin', 'both', 'plain', 'other'].every((who) => sb.engFileCanRead_(tok(who), f.id).error === 'forbidden')), '[' + label + '] 營、財、營＋財、沒碼、不相干部門都讀不到報修照片／報價檔（forbidden）', files.length);
}

run('試用中', false);
run('已正式使用', true);

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
