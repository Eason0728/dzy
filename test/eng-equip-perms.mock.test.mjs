// node test/eng-equip-perms.mock.test.mjs —— 工程部門第四批 6 支 action 的權限（docs/eng/spec-batch2.md 9.3 Q-01、R-02；D1：四個功能只給工）
// 營（ops）、財（fin）、營＋財、沒碼（plain）、不相干部門（other）各打 Code.gs 實際登記的第四批全部 action → 全被擋，回應全文沒有店名、設備名、廠牌型號、廠商、電話、編號；
// 沒登入 → unauthorized；工（非管）在功能還沒開放時 → not_open；被擋的請求一格都沒寫（eng_* 全表快照前後相同）；每支 handler 第一段都過 engExtEnter_(token,'equip')。
// 三種世界各跑一次：設備功能還沒初始化、試用中、已正式使用。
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

// ---- 第四批 action 清單：從 Code.gs 實際登記讀出來（switch 的 case），不手抄 ----
const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
const NEW = [...code.matchAll(/case '((?:engEquip|engMaint)\w*)':/g)].map((m) => m[1]);
ok(NEW.length === 6 && new Set(NEW).size === 6, '[登記] Code.gs switch 登記的第四批 action 共 6 支（2 讀＋4 寫）', NEW);

// ---- 原始碼逐支驗：handler 第一段都是 engExtEnter_(token,'equip')＋失敗就回 ----
{
  const src = fs.readFileSync(new URL('../apps-script/platform/EngEquip.gs', import.meta.url), 'utf8');
  const handlers = NEW.map((a) => 'handle' + a[0].toUpperCase() + a.slice(1) + '_');
  const per = handlers.map((h) => [h, new RegExp('function ' + h + '\\(token[^)]*\\) \\{\\n  var c = engExtEnter_\\(token, \'equip\'\\);\\n  if \\(!c\\.ok\\) return c;').test(src)]);
  ok(per.every(([, b]) => b), '[閘門] 6 支 handler 第一段都是 engExtEnter_(token,\'equip\')＋失敗就回', per.filter(([, b]) => !b).map(([h]) => h));
  ok(handlers.every((h) => code.indexOf('typeof ' + h + ' === ') !== -1), '[閘門] 6 支 handler 名稱都與 Code.gs 登記的一致');
  const all = [...src.matchAll(/function (handleEng\w+)\(/g)].map((m) => m[1]);
  eq(all.slice().sort(), handlers.slice().sort(), '[閘門] EngEquip.gs 裡的 handler 剛好就是這 6 支（沒有漏登記、沒有多的）');
}

const SECRETS = ['示範滅火器', '示範型號SN9527', '示範水電行', '0900-000-002', '新竹光復', '台北六張犁', '示範保養內容', '示範備註', 'EQ-MJB5', 'EN-MJB5', 'EW-MJB5', '2027-'];

function run(label, mode) {   // mode：'none'＝設備功能還沒初始化、'trial'＝試用中、'live'＝已正式使用
  const w = buildWorld();
  const sb = w.sb;
  const A = w.admin;
  const tok = (who) => (who === 'admin' ? A : who === 'anon' ? '' : w.T(who));
  const P = (a, p, who) => w.post(a, p || {}, tok(who || 'admin'));
  const snap = () => J(Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).sort().map((n) => [n, w.app.sheets[n]._rows()]));
  let fseq = 0;
  const up = (who) => {
    fseq++;
    const hex = crypto.createHash('sha256').update('perm4' + label + fseq).digest('hex');
    const actor = who === 'admin' ? sb.engEnter_(A, 'edit').actor : w.people[who].emp;
    const r = sb.engFileRegister_(actor, { kind: 'photo', mime: 'image/jpeg', bytes: 3000 + fseq, sha256: hex, name: 'x' });
    sb.engFileCommit_(r.id, { bytes: 3000 + fseq, sha256: hex });
    return r.id;
  };
  ok(P('engSetup', {}, 'admin').ok, '[' + label + '] 前置：第一批初始化');
  const V = 'EW-MJB501-0001', Q = 'EQ-MJB502-0002', M = 'EN-MJB503-0003';
  let verQ = 1, verM = 1;
  if (mode !== 'none') {
    const who = mode === 'live' ? 'eng1' : 'admin';
    const okAll = [P('engExtSetup', { feature: 'repair' }, 'admin').ok, P('engExtSetup', { feature: 'equip' }, 'admin').ok];
    if (mode === 'live') okAll.push(P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin').ok, P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }, 'admin').ok);
    okAll.push(
      P('engVendorSave', { id: V, name: '示範水電行', phone: '0900-000-002', skills: ['s01'] }, who).ok,
      P('engEquipSave', { id: Q, site: 'U:mala-gf', cat: 'fire', name: '示範滅火器', brand_model: '示範型號SN9527', cycle_months: 6, next_due: '2027-03-01', vendor_id: V, note: '示範備註', photos: [up(who)] }, who).ok,
      P('engMaintAdd', { id: M, equip_id: Q, on: '2026-12-20', vendor_id: V, note: '示範保養內容' }, who).ok
    );
    ok(okAll.every(Boolean), '[' + label + '] 前置：' + (mode === 'live' ? '報修、設備功能都正式使用；工（甲）' : '管在試用期') + '建好廠商、設備、保養紀錄', okAll);
    verQ = sb.engStore_().find('eng_equip', Q).ver; verM = sb.engStore_().find('eng_events', M).ver;
  }
  // 每支 action 帶「真的會成功」的 payload：被擋時才證明是權限擋的，不是參數錯
  const PAY = {
    engEquipList: { include_retired: true }, engEquipGet: { id: Q },
    engEquipSave: { id: Q, ver: verQ, name: '示範滅火器乙', note: '示範備註乙' },
    engEquipRetire: { id: Q, ver: verQ, reason: '示範：報廢' },
    engMaintAdd: { id: 'EN-MJB504-0004', equip_id: Q, on: '2026-12-21', note: '示範保養內容乙' },
    engMaintVoid: { id: M, ver: verM, reason: '示範：登錯' }
  };
  ok(NEW.every((a) => PAY[a] !== undefined), '[' + label + '] 每支都有對應的測試 payload（清單與 Code.gs 一致）', NEW.filter((a) => PAY[a] === undefined));
  const s0 = snap();
  const bad = [], leak = [];
  ['ops', 'fin', 'both', 'plain', 'other'].forEach((who) => NEW.forEach((a) => {
    const r = P(a, PAY[a], who);
    if (!(r && r.ok === false && r.error === 'forbidden' && r.data === undefined)) bad.push(who + ':' + a + ':' + J(r).slice(0, 100));
    const hit = SECRETS.filter((x) => J(r).indexOf(x) !== -1);
    if (hit.length) leak.push(who + ':' + a + ':' + hit.join('/'));
  }));
  ok(bad.length === 0, '[' + label + '] 營、財、營＋財、沒碼、不相干部門 各打 6 支 → 全部 forbidden（30 次）', bad);
  ok(leak.length === 0, '[' + label + '] 被擋的回應全文沒有店名、設備名、廠牌型號、廠商、電話、保養內容、編號、日期', leak);
  ok(snap() === s0, '[' + label + '] 被擋的 30 次請求：eng_* 全表快照前後相同（一格都沒寫）');
  const anon = NEW.map((a) => [a, P(a, PAY[a], 'anon')]).filter(([, r]) => !(r.ok === false && r.error === 'unauthorized'));
  ok(anon.length === 0 && snap() === s0, '[' + label + '] 沒登入 → 6 支全部 unauthorized、沒寫任何東西', anon.map(([a]) => a));
  ok(J(Object.keys(P('engEquipList', {}, 'ops')).sort()) === J(['error', 'message', 'ok']), '[' + label + '] 被擋的回應只有 ok、error、message');
  if (mode === 'none') {
    // 還沒初始化：管看到 not_inited；工（非管）一樣是 not_inited（先過權限，再看有沒有初始化）；營、財仍是 forbidden（不洩漏「功能存在與否」之外的東西）
    const adm = NEW.map((a) => [a, P(a, PAY[a], 'admin')]).filter(([, r]) => !(r.ok === false && r.error === 'not_inited'));
    const e1 = NEW.map((a) => [a, P(a, PAY[a], 'eng1')]).filter(([, r]) => !(r.ok === false && r.error === 'not_inited'));
    ok(adm.length === 0 && e1.length === 0, '[' + label + '] 還沒初始化：管、工打 6 支 → 全部 not_inited', { adm, e1 });
    ok(snap() === s0, '[' + label + '] not_inited 的請求也沒寫任何東西');
  } else if (mode === 'trial') {
    const res = NEW.map((a) => [a, P(a, PAY[a], 'eng1')]);
    ok(res.every(([, r]) => r.ok === false && r.error === 'not_open') && res.length === 6, '[' + label + '] 工（非管、功能還在試用）：6 支全被擋（not_open）', res.filter(([, r]) => r.ok !== false || r.error !== 'not_open').map(([a]) => a));
    ok(SECRETS.every((x) => J(res).indexOf(x) === -1), '[' + label + '] 工（非管）被擋的 6 支：回應全文沒有設備、店名、廠商資料');
    ok(snap() === s0, '[' + label + '] 工（非管）打 6 支之後 eng_* 仍一格沒變');
    const al = P('engExtAlerts', {}, 'eng1'), me = P('engExtMe', {}, 'eng1');
    ok(al.ok && al.data.equip === undefined && me.ok && me.data.features.equip.open === false && me.data.features.equip.inited === true, '[' + label + '] 例外：engExtMe 回「還沒開放」、engExtAlerts 沒有 equip 一塊', { al, me: me.data && me.data.features });
    ok(P('engEquipList', PAY.engEquipList, 'admin').data.rows[0].brandModel === '示範型號SN9527' && P('engEquipGet', PAY.engEquipGet, 'admin').ok, '[' + label + '] （對照）管讀得到設備與廠牌型號');
  } else {
    ok(P('engEquipList', PAY.engEquipList, 'eng1').data.rows[0].brandModel === '示範型號SN9527' && P('engEquipGet', PAY.engEquipGet, 'eng2').ok, '[' + label + '] （對照）正式後工（甲、乙）讀得到設備與廠牌型號');
    ok(P('engExtAlerts', {}, 'eng2').data.equip !== undefined, '[' + label + '] （對照）正式後工的 engExtAlerts 有 equip 一塊');
    ok(snap() === s0, '[' + label + '] 以上對照全是讀取或被擋，eng_* 沒變');
  }
  // 檔案：營、財讀不到設備照片與保養照片
  const files = sb.engStore_().all('eng_files').filter((f) => f.bound_type === 'equip' || f.bound_type === 'maint');
  if (mode !== 'none') ok(files.length >= 1 && files.every((f) => ['ops', 'fin', 'both', 'plain', 'other'].every((who) => sb.engFileCanRead_(tok(who), f.id).error === 'forbidden')), '[' + label + '] 營、財、營＋財、沒碼、不相干部門都讀不到設備照片（forbidden）', files.length);
}

run('還沒初始化', 'none');
run('試用中', 'trial');
run('已正式使用', 'live');

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
