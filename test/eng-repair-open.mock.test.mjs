// node test/eng-repair-open.mock.test.mjs —— 報修派工開放給工程部（2026-12-28）。
// 真的後端（test/eng-world.mjs 載 apps-script/platform 的 .gs）＋前端真的登入與權限判斷（platform/auth.js 的 can）＋三個模組的 manifest。
// (a) 只有 platform.eng-edit 的假帳號：看得到卡片、進得去、新增廠商→新增報修→派廠商→廠商開始處理→廠商說修好了→確認結案、照片與影片
// (b) 同一帳號在功能「還沒按開始正式使用」時看到什麼
// (c) 沒有 eng-edit 的帳號（財務類、營運類…）：沒有卡片、每支報修 action 直呼都被拒、檔案上傳與讀取也被拒
// (d) eng-edit 帳號按不到、直呼也擋「清除測試資料」「開始正式使用」
// (e) 加盟店費用、設備與保養的卡片工程部也看得到（沒有 eng-edit 的帳號三張卡片都看不到，在 (c)）
// ⚠ dzy 是公開 repo：全部假資料。
'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildWorld } from './eng-world.mjs';
import * as auth from '../platform/auth.js';
import * as Api from '../modules/eng-shared/ext-api.js';
import * as Launch from '../modules/eng-shared/ext-launch.js';
import * as D from '../modules/eng-repair/data.js';
import * as S from '../modules/eng-repair/screens.js';
import repair from '../modules/eng-repair/manifest.js';
import fees from '../modules/eng-fees/manifest.js';
import equip from '../modules/eng-equip/manifest.js';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + String(J(extra)).slice(0, 1500) : '')); }
}

const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
const REPAIR_ACTIONS = [...code.matchAll(/case '((?:engExt|engVendor|engRepair)\w*)':/g)].map((m) => m[1]);
const BOSS_ONLY = ['engExtSetup', 'engExtGoLive', 'engExtPurge'];
const TODAY = '2026-12-24';

const w = buildWorld();
const sb = w.sb;
const A = w.admin;
const P = (action, payload, who) => w.post(action, payload || {}, who === 'admin' ? A : w.T(who));
const snap = () => J(Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).sort().map((n) => [n, w.app.sheets[n]._rows()]));
ok(P('engSetup', {}, 'admin').ok, '[前置] 第一批初始化');

/* ── 用前端真的登入與 can()；卡片規則同 shell.js isModulePermitted（requires 任一符合） ── */
const loginAs = async (who) => {
  auth.__setTransport(async (req) => w.post(req.action, req.payload, req.token));
  const r = await auth.login(w.people[who].emp, 'fake-staff-pw-1');
  if (!r.ok) throw new Error('登入失敗 ' + J(r));
  Api.forget(); Api.forgetAlerts();
};
const card = (m) => m.requires.some((p) => auth.can(p));
const views = (m) => m.views.filter((v) => !v.requires.length || v.requires.some((p) => auth.can(p))).map((v) => v.id);
const ctxOf = (who) => ({
  user: { id: who, role: 'staff' },
  api: {
    call: async (be, action, payload) => {
      const json = P(action, JSON.parse(J(payload || {})), who);
      if (json.ok === true) return { ok: true, data: json.data && typeof json.data === 'object' ? json.data : {} };
      const rest = Object.assign({}, json); delete rest.ok; delete rest.error;
      return { ok: false, error: json.error || json.message || '請求失敗', data: rest };
    }
  }
});

/* 每支 action 一份「參數正確」的 payload：被擋時才能證明是權限擋的 */
const V = 'EW-OPEN01-0001', R = 'ER-OPEN02-0002', Q = 'EN-OPEN03-0003';
const payloads = () => {
  const st = sb.engStore_();
  const verV = (st.find('eng_vendors', V) || { ver: 1 }).ver, verR = (st.find('eng_repairs', R) || { ver: 1 }).ver;
  return {
    engExtMe: {}, engExtAlerts: {},
    engExtSetup: { feature: 'repair' }, engExtGoLive: { feature: 'repair', confirm: '開始正式使用' }, engExtPurge: { feature: 'repair', confirm: '清除測試資料' },
    engExtSettingSave: { key: 'repair_slow_days', value: 5, expected_at: '' },
    engVendorList: { include_off: true }, engVendorGet: { id: V },
    engVendorSave: { id: V, ver: verV, name: '測試水電行乙', phone: '0900-000-009', skills: ['s01'] },
    engVendorOff: { id: V, ver: verV, off: true, reason: '測試' },
    engVendorQuoteAdd: { id: 'EN-OPEN04-0004', vendor_id: V, on: '2026-12-20', title: '測試報價', amount: 100 },
    engVendorQuoteVoid: { id: Q, ver: 1, reason: '測試' },
    engRepairList: { filter: 'all' }, engRepairGet: { id: R },
    engRepairCreate: { id: 'ER-OPEN05-0005', site: 'U:mala-gf', title: '測試新報修', reported_on: '2026-12-20', photos: ['E-NOPE'] },
    engRepairSave: { id: R, ver: verR, title: '測試改標題' },
    engRepairStep: { id: R, ver: verR, to: 'doing' },
    engRepairBack: { id: R, ver: verR, reason: '測試' },
    engRepairNote: { id: 'EN-OPEN06-0006', repair_id: R, text: '測試紀錄' },
    engRepairVoid: { id: R, ver: verR, reason: '測試' }
  };
};
ok(REPAIR_ACTIONS.length === 20 && REPAIR_ACTIONS.every((a) => payloads()[a] !== undefined), '[前置] Code.gs 登記的 20 支都有測試參數', REPAIR_ACTIONS);

/* ═════ (b) 還沒按「開始正式使用」 ═════ */
let msgNotInited = '', msgNotOpen = '';
{
  await loginAs('eng1');
  ok(card(repair) && J(views(repair)) === J(['tickets', 'vendors']), '(b) eng-edit 帳號：看得到「報修派工」卡片與兩個分頁', { card: card(repair), views: views(repair) });
  let b = await Api.boot(ctxOf('eng1'), D.FEAT, true);
  msgNotInited = S.bootFail(b).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  ok(!b.ok && b.state === 'not_inited' && msgNotInited.includes('請系統管理者先打開一次'), '(b) 功能還沒初始化：畫面請系統管理者先打開（固定既有行為）', msgNotInited);
  ok(P('engExtSetup', { feature: 'repair' }, 'admin').ok, '[前置] 管理者初始化報修派工');
  Api.forget();
  b = await Api.boot(ctxOf('eng1'), D.FEAT, true);
  msgNotOpen = S.bootFail(b).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  ok(!b.ok && b.state === 'not_open' && msgNotOpen.includes('這個功能還在試用') && msgNotOpen.includes('開放後就能用'), '(b) 已初始化、未正式使用：畫面「這個功能還在試用」（固定既有行為）', msgNotOpen);
  const s0 = snap(), pay = payloads();
  const leaked = REPAIR_ACTIONS.filter((a) => a !== 'engExtMe' && a !== 'engExtAlerts').filter((a) => P(a, pay[a], 'eng1').ok !== false);
  const al = P('engExtAlerts', {}, 'eng1');
  ok(!leaked.length && al.ok && J(al.data) === '{}' && snap() === s0, '(b) 未正式使用：eng-edit 直呼全擋、提醒是空的、一格都沒寫（固定既有行為）', leaked);
  console.log('畫面原文（未初始化）：' + msgNotInited);
  console.log('畫面原文（未正式使用）：' + msgNotOpen);
}

/* ═════ (a) 正式使用後：只有 eng-edit 的帳號走完整流程 ═════ */
ok(P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin').ok, '[前置] 管理者按「開始正式使用」');
{
  await loginAs('eng1');
  ok(auth.can('platform.eng-edit') && !auth.can('*') && !auth.can('platform.eng-ops') && !auth.can('platform.eng-fin'), '(a) 這個帳號只有 eng-edit（不是管理者、沒有營／財碼）');
  ok(card(repair), '(a) 首頁看得到卡片');
  const ctx = ctxOf('eng1');
  const b = await Api.boot(ctx, D.FEAT, true);
  ok(b.ok && !b.v.isAdmin && b.v.live && Launch.testBanner(b.v) === '' && Launch.panel(b.v, {}, 'repair') === '', '(a) 進得去；沒有「測試中」橫幅、沒有「上線準備」', b);

  const v1 = await D.saveVendor({ id: V, name: '測試水電行', contact: '測試聯絡人', phone: '0900-000-001', skills: ['s01'], note: '' });
  ok(v1.ok, '(a) 新增廠商', v1);
  const q = await D.addQuote({ id: Q, vendor_id: V, on: '2026-12-20', title: '測試報價', amount: 100, files: [] });
  ok(q.ok, '(a) 廠商加報價', q);
  const photo = w.upload('eng1', 'photo');
  const hex = crypto.createHash('sha256').update('open-video').digest('hex');
  ok(sb.engFileAuthorize_(w.T('eng1')).ok === true, '(a) 可以上傳檔案（engFileAuthorize_）');
  const vid = sb.engFileRegister_(w.people.eng1.emp, { kind: 'video', mime: 'video/mp4', bytes: 5000, sha256: hex, name: 'x' });
  ok(vid.ok && sb.engFileCommit_(vid.id, { bytes: 5000, sha256: hex }).ok, '(a) 影片登記與落地', vid);
  const c = await D.createRepair({ id: R, site: 'U:mala-gf', title: '測試冷藏櫃不冷', reported_on: '2026-12-22', photos: [photo, vid.id], skill: 's01' });
  ok(c.ok && c.data.repair.state === 'wait' && c.data.repair.photos.map((f) => f.kind).join() === 'photo,video', '(a) 新增報修（照片＋影片）', c);
  let ver = c.ver;
  const steps = [['sent', { vendor_id: V }, '派廠商'], ['doing', {}, '廠商開始處理'], ['check', {}, '廠商說修好了'], ['closed', {}, '確認結案']];
  for (const [to, extra, name] of steps) {
    const r = await D.stepRepair(R, ver, Object.assign({ to, on: TODAY }, extra));
    ok(r.ok && r.data.repair.state === to, '(a) ' + name, r);
    ver = r.ver;
  }
  const g = await D.getRepair(R);
  ok(g && g.repair.state === 'closed' && g.repair.closedOn === TODAY && g.vendor.name === '測試水電行', '(a) 結案後讀得回來', g);
  ok(sb.engStore_().find('eng_repairs', R).test !== true && sb.engStore_().find('eng_vendors', V).test !== true, '(a) 記成正式資料（不是測試資料）');
  ok(sb.engFileCanRead_(w.T('eng1'), photo).ok === true && sb.engFileCanRead_(w.T('eng2'), vid.id).ok === true, '(a) 照片、影片讀得回來（自己與另一位工程部同仁）');

  /* (d) */
  const s0 = snap(), pay = payloads();
  const res = BOSS_ONLY.map((a) => P(a, pay[a], 'eng1'));
  const undo = P('engExtPurge', { feature: 'repair', undo_batch: 'FB-ABCDEF-ABCD' }, 'eng1');
  ok(res.every((r) => r.ok === false && r.error === 'forbidden') && undo.error === 'forbidden' && snap() === s0, '(d) 直呼初始化／開始正式使用／清除／復原 → forbidden、沒寫（固定既有行為）', res);

  /* (e) */
  ok(card(fees) && card(equip) && J(views(fees)) === J(['fees', 'stmts', 'prices']) && J(views(equip)) === J(['stores', 'due']), '(e) eng-edit 帳號：看得到「加盟店費用」「設備與保養」卡片與分頁', { fees: views(fees), equip: views(equip) });
  const me = P('engExtMe', {}, 'eng1').data.features;
  ok(!me.fee.live && !me.equip.live && !me.fee.open && !me.equip.open, '(e) 費用、設備還沒按「開始正式使用」時，後端對工程部仍沒開（固定既有行為）', me);
}

/* ═════ (c) 沒有 eng-edit 的帳號 ═════ */
const firstFile = sb.engStore_().all('eng_files').find((f) => f.bound_type === 'repair');
for (const [who, label] of [['fin', '財務類'], ['ops', '營運類'], ['both', '營運＋財務'], ['plain', '工程部人員但沒開權限'], ['other', '其他部門']]) {
  await loginAs(who);
  ok(!card(repair) && views(repair).length === 0 && !card(fees) && !card(equip) && views(fees).length === 0 && views(equip).length === 0, '(c) ' + label + '：沒有「報修派工」「加盟店費用」「設備與保養」卡片與分頁');
  const s0 = snap(), pay = payloads();
  const bad = REPAIR_ACTIONS.filter((a) => { const r = P(a, pay[a], who); return !(r.ok === false && r.error === 'forbidden'); });
  ok(!bad.length && snap() === s0, '(c) ' + label + '：正式使用後 20 支直呼全部 forbidden、沒寫（固定既有行為）', bad);
  const batch = P('batchRead', { items: [{ action: 'engExtAlerts', payload: {} }, { action: 'engRepairList', payload: {} }] }, who);
  const rs = (batch.data && batch.data.results) || [];
  ok(rs.length === 2 && rs[0].error === 'forbidden' && rs[1].ok === false && !rs[0].data && !rs[1].data, '(c) ' + label + '：併請求（batchRead）也拿不到：提醒 forbidden、清單不在可併名單（固定既有行為）', batch);
  ok(sb.engFileAuthorize_(w.T(who)).ok === false && sb.engFileCanRead_(w.T(who), firstFile.id).ok === false, '(c) ' + label + '：不能上傳、讀不到報修照片（固定既有行為）');
}
auth.__setTransport(null);

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
