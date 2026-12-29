// node test/eng-fee-perms.mock.test.mjs —— 工程部門第三批 15 支 action 的權限（docs/eng/spec-batch2.md 9.2 F-01～F-03；D1：只給工）
// 營（ops）、財（fin）、營＋財、沒碼（plain）、不相干部門（other）各打 Code.gs 實際登記的全部第三批 action → 全被擋，回應全文沒有金額、店名、品項、編號；
// 沒登入 → unauthorized；工（非管）在功能還沒開放時 → not_open；被擋的請求一格都沒寫（eng_* 全表快照前後相同）。
// 兩種世界各跑一次：功能試用中、功能已正式使用。另驗：15 支 handler 第一段都過 engExtEnter_、排程函式不在白名單、簽回檔營財讀不到。
// ⚠ dzy 是公開 repo：全部假資料、假價格。
'use strict';

import fs from 'node:fs';
import crypto from 'node:crypto';
import { buildWorld } from './eng-world.mjs';
import { READ_ACTIONS } from '../platform/dryrun.js';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1800) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

// ---- 第三批 action 清單：從 Code.gs 實際登記讀出來（switch 的 case），不手抄 ----
const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
const NEW = [...code.matchAll(/case '((?:engPrice|engFee|engStmt)\w*)':/g)].map((m) => m[1]);
const READS = ['engPriceList', 'engFeeList', 'engFeeGet', 'engStmtList', 'engStmtGet'];
ok(NEW.length === 15 && new Set(NEW).size === 15, '[登記] Code.gs switch 登記的第三批 action 共 15 支（5 讀＋10 寫）', NEW);
{
  const sb0 = buildWorld().sb;
  const allowed = Array.from(sb0.CODE_ALLOWED_ACTIONS);
  ok(NEW.every((a) => allowed.indexOf(a) !== -1), '[登記] 15 支都在 CODE_ALLOWED_ACTIONS');
  ok(READS.every((a) => READ_ACTIONS.platform.includes(a)) && NEW.filter((a) => READS.indexOf(a) === -1).every((a) => !READ_ACTIONS.platform.includes(a)), '[登記] dryrun.js READ_ACTIONS 只放 5 支讀取，10 支寫入不在（試跑會攔）');
  ok(allowed.indexOf('engFeeMonthJob_') === -1 && !/case 'engFeeMonthJob_'/.test(code) && !/'engFeeMonthJob_'/.test(code), '[登記] 排程函式 engFeeMonthJob_ 不在白名單、不在分派');
  const r = JSON.parse(sb0.doPost({ postData: { contents: JSON.stringify({ action: 'engFeeMonthJob_', token: sb0.__admin, payload: {} }) } }).getContent());
  ok(r.ok === false && !/created|skipped/.test(J(r)), '[登記] 從網路打 engFeeMonthJob_ → 不支援的操作', r);
  // 15 支 handler 第一段都過 engExtEnter_(token,'fee')（原始碼逐支驗），且名稱與 Code.gs 分派一致
  const src = fs.readFileSync(new URL('../apps-script/platform/EngFee.gs', import.meta.url), 'utf8');
  const all = [...src.matchAll(/function (handleEng\w+_)\(/g)].map((m) => m[1]);
  const gated = [...src.matchAll(/function (handleEng\w+_)\(token[^)]*\) \{\n  var c = engExtEnter_\(token, 'fee'\);\n  if \(!c\.ok\) return c;/g)].map((m) => m[1]);
  ok(all.length === 15 && J(gated.slice().sort()) === J(all.slice().sort()), '[閘門] 15 支 handler 第一段都是 engExtEnter_(token,\'fee\')＋失敗就回', { all, gated });
  ok(NEW.every((a) => new RegExp("case '" + a + "': return typeof handle" + a.charAt(0).toUpperCase() + a.slice(1) + "_ === 'function' \\? handle" + a.charAt(0).toUpperCase() + a.slice(1) + '_\\(token, payload\\)').test(code)) && NEW.every((a) => all.indexOf('handle' + a.charAt(0).toUpperCase() + a.slice(1) + '_') !== -1), '[閘門] Code.gs 每支 case 分派到 EngFee.gs 同名 handler（檔案沒進來時回還沒部署）');
}

const SECRETS = ['示範冷氣清洗', '冷氣清洗', '示範工資', '示範對帳費用', '4499', '4,499', '1500', '1,500', '台北六張犁', '新竹光復', '新竹金山', 'EF-MJC5', 'EI-MJC5', 'ES-'];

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
    const hex = crypto.createHash('sha256').update('fperm' + label + fseq).digest('hex');
    const actor = who === 'admin' ? sb.engEnter_(A, 'edit').actor : w.people[who].emp;
    const r = sb.engFileRegister_(actor, { kind: 'doc', mime: 'application/pdf', bytes: 3000 + fseq, sha256: hex, name: 'x' });
    sb.engFileCommit_(r.id, { bytes: 3000 + fseq, sha256: hex });
    return r.id;
  };
  ok(P('engSetup').ok && P('engExtSetup', { feature: 'fee' }).ok, '[' + label + '] 前置：初始化');
  const site = P('engExtMe').data.sites.find((s) => s.kind === 'store').site;
  const I = 'EI-MJC501-0001', I2 = 'EI-MJC502-0002', F1 = 'EF-MJC503-0003', F2 = 'EF-MJC504-0004', F3 = 'EF-MJC505-0005';
  const seed = (who) => {
    const okAll = [
      P('engPriceSave', { id: I, item_id: I, name: '冷氣清洗', unit: '台', price: 1500, eff_from: '2026-01-01' }, who).ok,
      P('engFeeSave', { id: F1, site, title: '示範冷氣清洗', fee_on: '2026-11-20', lines: [{ item_id: I, qty: 2, price: 1500 }, { name: '示範工資', unit: '米', qty: 1.5, price: 999 }] }, who).ok,
      P('engFeeSign', { id: F1, ver: 1, signed_on: '2026-11-25', files: [up(who)] }, who).ok,
      P('engFeeSave', { id: F2, site, title: '示範對帳費用', fee_on: '2026-11-21', lines: [{ name: '示範工資', unit: '式', qty: 1, price: 1500 }], quote_files: [up(who)] }, who).ok,
      P('engStmtGenerate', { month: '2026-11' }, who).ok
    ];
    return okAll.every(Boolean);
  };
  if (liveFirst) {
    ok(P('engExtGoLive', { feature: 'fee', confirm: '開始正式使用' }).ok, '[' + label + '] 前置：功能開始正式使用');
    ok(seed('eng1'), '[' + label + '] 前置：工（甲）建好單價、費用、簽回、對帳單（正式資料）');
  } else {
    ok(seed('admin'), '[' + label + '] 前置：管在試用期建好單價、費用、簽回、對帳單');
  }
  const st = sb.engStore_();
  const S = st.vis('eng_stmts')[0], verF1 = st.find('eng_fees', F1).ver, verF2 = st.find('eng_fees', F2).ver;
  ok(S && S.total === 4499, '[' + label + '] 前置：對帳單 4,499', S);
  const signFile = up('eng2');
  // 每支 action 帶「真的會成功」的 payload：被擋時才證明是權限擋的，不是參數錯
  const PAY = {
    engPriceList: { include_void: true }, engPriceSave: { id: I2, item_id: I2, name: '示範新品項', unit: '個', price: 10, eff_from: '2026-01-01' },
    engPriceSet: { id: 'EI-MJC506-0006', item_id: I, price: 1600, eff_from: '2027-01-01' }, engPriceVoid: { id: I, ver: 1, reason: '示範' },
    engFeeList: { filter: 'all' }, engFeeGet: { id: F1 },
    engFeeSave: { id: F3, site, title: '示範新費用', fee_on: '2026-12-01', lines: [{ name: '示範工資', unit: '式', qty: 1, price: 1500 }] },
    engFeeSign: { id: F2, ver: verF2, signed_on: '2026-12-01', files: [signFile] }, engFeeVoid: { id: F2, ver: verF2, reason: '示範' },
    engStmtList: { month: '2026-11' }, engStmtGet: { id: S.id },
    engStmtGenerate: { month: '2026-11' }, engStmtConfirm: { id: S.id, ver: S.ver }, engStmtVoid: { id: S.id, ver: S.ver, reason: '示範' },
    engStmtPay: { id: S.id, ver: S.ver, paid: true, paid_on: '2026-12-20' }
  };
  ok(NEW.every((a) => PAY[a] !== undefined), '[' + label + '] 每支都有對應的測試 payload（清單與 Code.gs 一致）', NEW.filter((a) => PAY[a] === undefined));
  const s0 = snap();
  const bad = [], leak = [];
  ['ops', 'fin', 'both', 'plain', 'other'].forEach((who) => NEW.forEach((a) => {
    const r = P(a, PAY[a], who);
    if (!(r && r.ok === false && r.error === 'forbidden' && r.data === undefined && J(Object.keys(r).sort()) === J(['error', 'message', 'ok']))) bad.push(who + ':' + a + ':' + J(r).slice(0, 100));
    const body = J(r);
    const hit = SECRETS.filter((x) => body.indexOf(x) !== -1).concat(/\d{3,}/.test(body.replace(/"message":"[^"]*"/, '')) ? ['數字'] : []);
    if (hit.length) leak.push(who + ':' + a + ':' + hit.join('/'));
  }));
  ok(bad.length === 0, '[' + label + '] 營、財、營＋財、沒碼、不相干部門 各打 15 支 → 全部 forbidden、回應只有 ok／error／message（75 次）', bad);
  ok(leak.length === 0, '[' + label + '] 被擋的回應全文沒有金額、店名、品項、編號', leak);
  ok(snap() === s0, '[' + label + '] 被擋的 75 次請求：eng_* 全表快照前後相同（一格都沒寫）');
  const anon = NEW.map((a) => [a, P(a, PAY[a], 'anon')]).filter(([, r]) => !(r.ok === false && r.error === 'unauthorized'));
  ok(anon.length === 0 && snap() === s0, '[' + label + '] 沒登入 → 15 支全部 unauthorized、沒寫任何東西', anon.map(([a]) => a));
  if (!liveFirst) {
    const res = NEW.map((a) => [a, P(a, PAY[a], 'eng1')]);
    ok(res.every(([, r]) => r.ok === false && r.error === 'not_open' && r.data === undefined), '[' + label + '] 工（非管、功能還在試用）：15 支全部 not_open', res.filter(([, r]) => r.error !== 'not_open').map(([a, r]) => a + ':' + r.error));
    const body = J(res.map(([, r]) => r));
    ok(SECRETS.every((x) => body.indexOf(x) === -1) && !/\d{3,}/.test(body.replace(/"message":"[^"]*"/g, '')), '[' + label + '] 工（非管）被擋的 15 支：回應全文沒有金額、店名、品項');
    ok(snap() === s0, '[' + label + '] 工（非管）打 15 支之後 eng_* 仍一格沒變');
    const al = P('engExtAlerts', {}, 'eng1');
    ok(al.ok && al.data.fee === undefined, '[' + label + '] 工（非管）的首頁提醒不含 fee 那一塊', al.data);
    const alA = P('engExtAlerts', {}, 'admin');
    ok(alA.ok && alA.data.fee && alA.data.fee.badge >= 1, '[' + label + '] （對照）管的首頁提醒有 fee（等簽回、草稿）', alA.data.fee);
    ok(P('engStmtGet', PAY.engStmtGet, 'admin').data.stmt.total === 4499 && P('engFeeGet', PAY.engFeeGet, 'admin').ok, '[' + label + '] （對照）管讀得到對帳單與費用');
  } else {
    ok(P('engStmtGet', PAY.engStmtGet, 'eng2').data.stmt.total === 4499 && P('engPriceList', {}, 'eng2').data.items.length === 1, '[' + label + '] （對照）正式後工（乙）讀得到對帳單與單價表');
    const al = P('engExtAlerts', {}, 'eng2');
    ok(al.ok && al.data.fee && al.data.fee.badge >= 1, '[' + label + '] （對照）正式後工的首頁提醒有 fee', al.data);
    ok(snap() === s0, '[' + label + '] 以上對照全是讀取，eng_* 沒變');
  }
  // 營、財讀首頁提醒：被擋（engExtAlerts 本身只給工）
  ok(['ops', 'fin', 'both', 'plain', 'other'].every((who) => P('engExtAlerts', {}, who).error === 'forbidden'), '[' + label + '] 營、財等打 engExtAlerts → forbidden（看不到費用提醒）');
  // 檔案：營、財讀不到簽回單與原始報價單
  const files = sb.engStore_().all('eng_files').filter((f) => f.bound_type === 'fee_signed' || f.bound_type === 'fee_quote');
  ok(files.length === 2 && files.every((f) => ['ops', 'fin', 'both', 'plain', 'other'].every((who) => sb.engFileCanRead_(tok(who), f.id).error === 'forbidden')), '[' + label + '] 營、財、營＋財、沒碼、不相干部門都讀不到簽回單／原始報價單（forbidden）', files.length);
  ok(files.every((f) => sb.engFileCanRead_(A, f.id).ok === true), '[' + label + '] （對照）管讀得到');
  if (!liveFirst) ok(files.every((f) => sb.engFileCanRead_(w.T('eng1'), f.id).ok !== true), '[' + label + '] 工（非管）試用期讀不到（功能還沒開放）');
  else ok(files.every((f) => sb.engFileCanRead_(w.T('eng2'), f.id).ok === true), '[' + label + '] 正式後工（乙）讀得到');
}

run('試用中', false);
run('已正式使用', true);

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
