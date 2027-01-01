// node test/apv-adv-cost-unit.mock.test.mjs —— 個人代墊「費用歸屬單位」後端核心（docs/approvals/adv-cost-unit.md）
//   1 可選範圍　2 後端驗證（不靠前端）　3 簽核路線不變　4 匯款清單　5 推損益　6 月底彙整　7 誰看得到不變
//   8 沒有歸屬單位的單與上一版逐字相同　9 退回上一版：新單不會推到錯的店，升回來推對的店
//   10 指定名單 APV_COST_ALL_UNIT_EMPS：名單內＝全部啟用單位，名單外與加名單之前（git BEFORE_LIST）逐一相同
// 8、9、10 用真的上一版程式：從 git 取 BASE 那個 commit 的 .gs（取不到＝測試失敗，不略過）。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { READ_ACTIONS } from '../platform/dryrun.js';
import { freshApp, peopleWith, J, eq, counter, post, send, resubmit, decide, formRow, rowsOf, eventsOf, upload, advBody, tp } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '2b8555a';      // 加這個功能之前的 main（退回時會回到的那一版）
const OLD = fs.mkdtempSync(path.join(os.tmpdir(), 'apv-cost-old-'));
execFileSync('git', ['-C', ROOT, 'ls-tree', '--name-only', BASE, 'apps-script/platform/'], { encoding: 'utf8' }).split('\n').filter((f) => /\.gs$/.test(f))
  .forEach((f) => fs.writeFileSync(path.join(OLD, path.basename(f)), execFileSync('git', ['-C', ROOT, 'show', `${BASE}:${f}`], { maxBuffer: 1 << 26 })));
process.on('exit', () => fs.rmSync(OLD, { recursive: true, force: true }));
const BEFORE_LIST = 'cfb5b50';   // 加指定名單之前的 main（已有歸屬單位功能）
const PREV = fs.mkdtempSync(path.join(os.tmpdir(), 'apv-cost-prev-'));
execFileSync('git', ['-C', ROOT, 'ls-tree', '--name-only', BEFORE_LIST, 'apps-script/platform/'], { encoding: 'utf8' }).split('\n').filter((f) => /\.gs$/.test(f))
  .forEach((f) => fs.writeFileSync(path.join(PREV, path.basename(f)), execFileSync('git', ['-C', ROOT, 'show', `${BEFORE_LIST}:${f}`], { maxBuffer: 1 << 26 })));
process.on('exit', () => fs.rmSync(PREV, { recursive: true, force: true }));

const ADD = [
  ['DZY930', '測試斗', 'staff', 'mzt-hq', '', 'osv'],                                  // 墨竹亭區督導：負責 mzt-js、mzt-lzl
  ['DZY931', '測試牛', 'staff', 'mala-gf', '', 'sm', { acting: ['mzt-js'] }],          // 店長兼任別店店長（不是主管職）
  ['DZY932', '測試女', 'staff', 'mzt-hq', '', 'osv', { extra: 'training:hs,ck' }],     // 沒負責區域，但兼任總部訓練部、中央工廠
  ['DZY933', '測試虛', 'staff', 'mzt-hq', '', 'osv', { acting: ['mzt-gf'] }],          // 沒負責區域，兼任店長
  ['DZY934', '測試危', 'staff', 'mzt-hq', '', 'osv'],                                  // 沒負責任何區域
  ['DZY935', '測試室', 'staff', 'mala-gf', '', 'ft', { extra: 'training:hs' }],        // 一般同仁兼任部門
  ['DZY936', '測試壁', 'staff', 'dzy-hq', 'purchase', 'hs', { extra: 'fin:hm' }]       // 主要職稱是部門同仁、兼任財務部總監
];
function make(o) {
  const x = Object.assign({ v2: '1', monthly: '1', dir: process.env.APV_GS_DIR, people: peopleWith({}, ADD) }, o);
  const app = freshApp(x);
  app.sheets.regions._data.push(['r-mzt-a', '墨竹亭一區', 'mzt', 'mzt-gf', 'DZY925', 'TRUE', '', ''], ['r-mzt-b', '墨竹亭二區', 'mzt', 'mzt-js,mzt-lzl', 'DZY930', 'TRUE', '', '']);
  if (x.cost !== undefined) app.props.APV_ADV_COST_UNIT_ON = x.cost;
  return app;
}
const setAcct = (app, unit, emps) => { const r = post(app, 'admin', 'apvAcctSave', { unit, emps, expected_updated_at: 0 }); if (!r.ok) throw new Error(J(r)); };
const units = (app, emp) => { const r = post(app, emp, 'apvCostUnits'); return r.ok ? r.data.units.map((u) => u.unit) : r.error; };
const sendTo = (app, emp, amount, cost, b) => send(app, emp, amount, { b: Object.assign({}, b, cost === undefined ? {} : { cost_unit: cost }) });
const pnlRow = (app, id) => rowsOf(app, 'apv_pnl').find((r) => r.form_id === id);
/** 一路簽到待出帳；回簽過的人 */
function signAll(app, id) {
  const who = [];
  for (let i = 0; i < 8 && formRow(app, id).status === 'signing'; i++) {
    const f = post(app, 'admin', 'apvGet', { id }).data.form, p = f.route.steps[f.step].candidates[0].emp;
    const r = decide(app, p, id, 'approve'); if (!r.ok) throw new Error(J(r)); who.push(p);
  }
  return who;
}
const mark = (app, id) => post(app, 'DZY912', 'apvRemitMark', { id, rev: Number(formRow(app, id).rev), paid_date: '2026-12-15' });
const remitRow = (app, who, id) => post(app, who, 'apvRemitList', { state: 'all' }).data.rows.find((r) => r.id === id);
const claimIds = (app, at) => app.sb.apvPnlClaim_(at || app.now, 50).map((x) => x.form_id);

// ===== 1. 可選範圍（手算對照：假組織的啟用單位＝mzt-js、mzt-gf、mzt-lzl、mzt-hq、mala-gf、mala-hq、yiwu-*、ck、dzy-hq）=====
{
  const app = make({ cost: '1' });
  const all = rowsOf(app, 'org').filter((o) => o.kind === 'unit' && String(o.active) === 'TRUE').map((o) => o.code);
  const same = (a, b) => eq(a.slice().sort(), b.slice().sort());
  const T = [
    ['DZY925', '區經理（負責 mzt-gf 一區，自己就在 mzt-gf）', []],
    ['DZY930', '區督導（負責金山、六張犁）', ['mzt-js', 'mzt-lzl']],
    ['DZY916', '區督導（負責小辛辣光復）', ['mala-gf']],
    ['DZY934', '區督導但沒負責任何區域', []],
    ['DZY924', '墨竹亭總監＝品牌全部啟用門市', ['mzt-js', 'mzt-gf', 'mzt-lzl']],
    ['DZY903', '小辛辣總監', ['mala-gf']],
    ['DZY932', '兼任總部訓練部＋中央工廠', ['ck', 'dzy-hq']],
    ['DZY933', '兼任店長的門市', ['mzt-gf']],
    ['DZY905', '執行長＝全部啟用單位（自己的總部除外）', all.filter((u) => u !== 'dzy-hq')],
    ['DZY904', '總經理', all.filter((u) => u !== 'dzy-hq')],
    ['DZY906', '董事長', all.filter((u) => u !== 'dzy-hq')],
    ['DZY915', '總部總監（訓練部）＝全部啟用單位（2026-12-28 主管決定開放）', all.filter((u) => u !== 'dzy-hq')],
    ['DZY921', '總部總監（工程部）', all.filter((u) => u !== 'dzy-hq')],
    ['DZY920', '廚藝總監＝全部啟用單位（自己的中央工廠除外）', all.filter((u) => u !== 'ck')],
    ['DZY907', '總部同仁（非總監）', []], ['DZY917', '總部工程部同仁', []],
    ['DZY902', '店長', []], ['DZY931', '店長兼任別店店長：不是主管職', []], ['DZY901', '正職', []], ['DZY935', '正職兼任部門', []], ['DZY909', '會計', []], ['DZY919', '廠長', []]
  ];
  T.forEach(([emp, name, want]) => ok(same(units(app, emp), want), `1 範圍 ${name}：${want.length > 5 ? want.length + ' 個' : want.join('、') || '（無）'}`, units(app, emp)));
  const d = post(app, 'DZY930', 'apvCostUnits').data;
  ok(d.on === true && d.own.unit === 'mzt-hq' && d.units.every((u) => u.unit_name && u.brand_name && typeof u.pnl === 'boolean'), '1 回傳帶單位名、品牌名（同名門市要分得出來）、有沒有損益表', d);
  ok(post(app, 'admin', 'apvCostUnits').error === 'forbidden' && post(app, 'nobody', 'apvCostUnits').error === 'unauthorized', '1 系統帳號、沒登入：拒絕');
  // 停用的區域、停用的單位、換負責人即時反映
  const reg = app.sheets.regions._data.find((r) => r[0] === 'r-mzt-b');
  reg[4] = 'DZY934'; app.sb.regionCtxReset_();
  ok(units(app, 'DZY930').length === 0 && same(units(app, 'DZY934'), ['mzt-js', 'mzt-lzl']), '1 區域換負責人：原負責人馬上不能選、新負責人可以選');
  reg[5] = 'FALSE';
  ok(units(app, 'DZY934').length === 0, '1 區域停用：不能選');
  const off = make();
  ok(units(off, 'DZY905').length === 0 && post(off, 'DZY905', 'apvCostUnits').data.on === false, '1 開關沒開：誰都沒有可選單位');
  ok(READ_ACTIONS.platform.includes('apvCostUnits'), '1 apvCostUnits 列在 dryrun READ_ACTIONS（純讀取，試跑模式不攔）');
}

// ===== 1b. 總部總監、廚藝總監＝全部啟用單位（2026-12-28 主管決定開放）=====
{
  const app = make({ cost: '1' });
  const open = () => rowsOf(app, 'org').filter((o) => o.kind === 'unit' && String(o.active) === 'TRUE').map((o) => o.code);
  const sent = open().filter((u) => u !== 'dzy-hq').map((u) => [u, sendTo(app, 'DZY915', 500, u)]);
  ok(sent.length >= 7 && sent.every(([u, r]) => r.ok && r.data.cost_unit === u && formRow(app, r.data.id).unit === 'dzy-hq'), `1b 總部總監：任一啟用單位都送得出去（${sent.length} 個），送件人單位不變`, sent.filter(([, r]) => !r.ok));
  ok(sendTo(app, 'DZY920', 500, 'mzt-js').data.cost_unit === 'mzt-js', '1b 廚藝總監：可以替門市代墊');
  const n0 = rowsOf(app, 'apv_forms').length;
  ['DZY915', 'DZY920'].forEach((emp) => ok(sendTo(app, emp, 500, 'mzt-wx').error === 'bad_request' && !units(app, emp).includes('mzt-wx'), `1b ${emp}：停用的單位選不到、硬送被擋`));
  [['DZY907', '採購部同仁'], ['DZY909', '財務部同仁'], ['DZY911', '人資部同仁'], ['DZY914', '訓練部同仁'], ['DZY917', '工程部同仁'], ['DZY936', '部門同仁兼任財務部總監（看主要職稱）'], ['DZY902', '門市店長'], ['DZY919', '廠長']].forEach(([emp, name]) => {
    const got = units(app, emp), r = sendTo(app, emp, 500, 'mzt-js');
    ok(eq(got, []) && r.error === 'bad_request' && /負責的範圍/.test(J(r)), `1b ${name}：沒有多出選項、硬送被後端擋`, [got, r]);
  });
  ok(rowsOf(app, 'apv_forms').length === n0, '1b 被擋下的都沒有留下單據');
  ok(eq(units(app, 'DZY924').slice().sort(), ['mzt-gf', 'mzt-js', 'mzt-lzl']) && eq(units(app, 'DZY903'), ['mala-gf']) && ['mala-gf', 'dzy-hq', 'ck'].every((u) => sendTo(app, 'DZY924', 500, u).error === 'bad_request'), '1b 品牌總監範圍不變：仍只有自己品牌');
  // 單位停用即時反映
  app.sheets.org._data.find((r) => r.includes('mala-gf') && r.includes('unit'))[7] = 'FALSE';
  ok(!units(app, 'DZY915').includes('mala-gf') && sendTo(app, 'DZY915', 500, 'mala-gf').error === 'bad_request', '1b 單位剛停用：總部總監馬上選不到');
}

// ===== 2. 後端驗證 =====
{
  const app = make({ cost: '1' });
  const n0 = rowsOf(app, 'apv_forms').length;
  [['DZY930', 'mzt-gf', '別區的店'], ['DZY930', 'mala-gf', '別品牌的店'], ['DZY924', 'mala-gf', '總監選別品牌'], ['DZY924', 'dzy-hq', '總監選總部'], ['DZY901', 'mzt-js', '一般同仁硬送'],
    ['DZY931', 'mzt-js', '店長兼任店硬送'], ['DZY905', 'mzt-wx', '停用的單位'], ['DZY905', 'no-such', '不存在的單位'], ['DZY905', '__proto__', '怪代碼']]
    .forEach(([emp, u, name]) => { const r = sendTo(app, emp, 500, u); ok(r.error === 'bad_request' && /負責的範圍/.test(J(r)), `2 ${name}：擋下`, r); });
  [[123, '數字'], [['mzt-js'], '陣列'], [{ unit: 'mzt-js' }, '物件'], [true, '布林']].forEach(([v, name]) => ok(sendTo(app, 'DZY930', 500, v).error === 'bad_request', `2 型別不對（${name}）：擋下`));
  ok(rowsOf(app, 'apv_forms').length === n0 && rowsOf(app, 'apv_pnl').length === 0, '2 被擋下的都沒有留下單據或損益列');
  const a = sendTo(app, 'DZY930', 500, 'mzt-hq'), b = sendTo(app, 'DZY930', 500, ''), c = sendTo(app, 'DZY901', 500, 'mala-gf');
  ok([a, b, c].every((r) => r.ok && r.data.cost_unit === undefined && !/cost_unit/.test(formRow(app, r.data.id).body_json)), '2 選自己單位、空白：等於沒選，不存欄位');
  const d = sendTo(app, 'DZY930', 500, 'mzt-js');
  const fr = formRow(app, d.data.id);
  ok(d.ok && d.data.cost_unit === 'mzt-js' && fr.unit === 'mzt-hq' && JSON.parse(fr.body_json).cost_unit === 'mzt-js', '2 選負責的店：單上同時有送件人單位（unit）與歸屬單位（cost_unit），回應帶回 cost_unit', [d, fr.unit]);
  // 單位請款：2027-01-02 起也可以選（test/apv-unitpay-cost-unit.mock.test.mjs）；這個假環境固定三關沒開 → 明確拒絕，不默默改成自己單位
  const u = send(app, 'DZY930', 0, { type: 'unitpay', body: { pay_date: '2026-12-20', category: 'misc', amount: 500, desc: 'x', vendor_name: '測試廠商', cost_unit: 'mzt-js' } });
  ok(u.error === 'bad_request' && /自己的單位/.test(u.message || J(u)), '2 單位請款（固定三關沒開）：帶別的單位就拒絕', u);
  // 重送同一個 client_id 回原單、不多一張
  const pay = { client_id: 'same-client-id-1', type: 'advance', body: advBody(700, { cost_unit: 'mzt-lzl' }), files: [upload(app, 'DZY930')] };
  const s1 = post(app, 'DZY930', 'apvSubmit', pay), n1 = rowsOf(app, 'apv_forms').length, s2 = post(app, 'DZY930', 'apvSubmit', pay);
  ok(s1.data.id === s2.data.id && s2.data.cost_unit === 'mzt-lzl' && rowsOf(app, 'apv_forms').length === n1 && rowsOf(app, 'apv_pnl').filter((r) => r.form_id === s1.data.id).length === 1, '2 同一個 client_id 重送：回原單（一次送多張靠這個不重複）');
  // 開關關
  const off = make({ cost: '0' });
  ok(sendTo(off, 'DZY930', 500, 'mzt-js').error === 'bad_request' && sendTo(off, 'DZY930', 500, 'mzt-hq').ok && sendTo(off, 'DZY930', 500).ok, '2 開關關：不能替別的單位送；自己單位照常');
  // 沒有推損益的分頁＝不能開
  const nop = make({ cost: '1' }); delete nop.sheets.apv_pnl;
  ok(sendTo(nop, 'DZY930', 500, 'mzt-js').error === 'bad_request' && units(nop, 'DZY930').length === 0, '2 沒有 apv_pnl 分頁：不開放（沒地方放保留列）');
}

// ===== 2b. 退回再送 =====
{
  const app = make({ cost: '1' });
  const reject = (id) => { const f = post(app, 'admin', 'apvGet', { id }).data.form; const r = decide(app, f.route.steps[f.step].candidates[0].emp, id, 'reject', '測試退回'); if (!r.ok) throw new Error(J(r)); };
  const cu = (id) => JSON.parse(formRow(app, id).body_json).cost_unit;
  const id = sendTo(app, 'DZY930', 500, 'mzt-js').data.id;
  reject(id);
  let r = resubmit(app, 'DZY930', id, 600);
  ok(r.ok && cu(id) === 'mzt-js' && r.data.cost_unit === 'mzt-js', '2b 再送沒帶欄位（舊畫面）：沿用原本的歸屬單位，不默默改回自己', r);
  reject(id); r = resubmit(app, 'DZY930', id, 600, { cost_unit: 'mzt-lzl' });
  ok(r.ok && cu(id) === 'mzt-lzl' && pnlRow(app, id).store_id === 'S23' && pnlRow(app, id).amount === 600, '2b 再送改選另一家：單與保留列一起更新', pnlRow(app, id));
  reject(id); app.props.APV_ADV_COST_UNIT_ON = '0';
  r = resubmit(app, 'DZY930', id, 600, { cost_unit: 'mzt-js' });
  ok(r.error === 'bad_request' && cu(id) === 'mzt-lzl', '2b 開關關掉後：再送不能換成另一家');
  r = resubmit(app, 'DZY930', id, 600, { cost_unit: 'mzt-lzl' });
  ok(r.ok && cu(id) === 'mzt-lzl', '2b 開關關掉後：沿用原本的可以');
  app.props.APV_ADV_COST_UNIT_ON = '1'; reject(id);
  app.sheets.regions._data.find((x) => x[0] === 'r-mzt-b')[4] = 'DZY934';
  ok(resubmit(app, 'DZY930', id, 600).error === 'bad_request' && cu(id) === 'mzt-lzl', '2b 已經不負責那家店：再送擋下、請他重選（不默默改）');
  r = resubmit(app, 'DZY930', id, 600, { cost_unit: '' });
  ok(r.ok && cu(id) === undefined && pnlRow(app, id).state === 'pending' && pnlRow(app, id).last_code === '', '2b 改回自己單位：欄位拿掉、保留列還原成一般待推', pnlRow(app, id));
  signAll(app, id); mark(app, id);
  ok(eq(app.sb.apvPnlClaim_(app.now, 50).map((x) => [x.form_id, x.store_id]), [[id, 'S20']]), '2b 改回自己單位後照常推到自己單位（S20）');
}

// ===== 3. 簽核路線：同一個人、同一個金額，選別的單位＝選自己單位 =====
[['v2', { v2: '1' }], ['第一版核決表', { v2: '0', on: '1' }], ['現行級距（開關都關）', { v2: '0', on: '0' }]].forEach(([name, o]) => {
  const app = make(Object.assign({ cost: '1' }, o));
  const CASE = [['DZY930', 'mzt-js'], ['DZY924', 'mzt-gf'], ['DZY903', 'mala-gf'], ['DZY932', 'dzy-hq'], ['DZY932', 'ck'], ['DZY905', 'mala-gf'], ['DZY904', 'mzt-hq'], ['DZY906', 'yiwu-js'], ['DZY915', 'mala-gf'], ['DZY920', 'mzt-js']];
  const bad = [];
  CASE.forEach(([emp, cost]) => [1, 2000, 2001, 3000, 5000, 5001, 10000, 10001, 30001].forEach((amt) => {
    const a = sendTo(app, emp, amt), b = sendTo(app, emp, amt, cost);
    const g = (r) => { const f = post(app, 'admin', 'apvGet', { id: r.data.id }).data.form; return J([f.status, f.step, f.route]); };
    if (!a.ok || !b.ok || g(a) !== g(b)) bad.push([emp, cost, amt, a.error, b.error]);
    else if (amt === 5001) { const x = signAll(app, a.data.id), y = signAll(app, b.data.id); if (!eq(x, y) || formRow(app, b.data.id).status !== 'handling') bad.push(['簽核人', emp, cost, x, y]); }
  }));
  ok(!bad.length, `3 路線不變（${name}）：${CASE.length} 組 × 9 種金額，關卡、候選人、實際簽的人都相同`, bad);
});

// ===== 4. 匯款清單 =====
{
  const app = make({ cost: '1' });
  setAcct(app, 'mzt-hq', ['DZY909']); setAcct(app, 'mzt-js', ['DZY912']);
  const own = sendTo(app, 'DZY930', 500).data.id, js = sendTo(app, 'DZY930', 800, 'mzt-js').data.id;
  [own, js].forEach((id) => signAll(app, id));
  const a = remitRow(app, 'DZY912', own), b = remitRow(app, 'DZY912', js);
  ok(a.unit === 'mzt-hq' && a.sender_unit === undefined && eq(a.accountants.map((x) => x.emp), ['DZY909']), '4 沒選＝自己單位、自己單位的會計、不多欄位', a);
  ok(b.unit === 'mzt-js' && b.unit_name === '新竹金山' && b.cost_brand_name === '墨竹亭' && eq(b.accountants.map((x) => x.emp), ['DZY912']), '4 有選＝列在歸屬單位、由歸屬單位的會計處理', b);
  ok(b.sender_unit.unit === 'mzt-hq' && b.sender.emp === 'DZY930' && /DZY930/.test(b.payee) && b.amount === 800, '4 同一列看得到送件人單位；錢仍匯給送件人、金額不變', b);
  ok(b.mine === true && remitRow(app, 'DZY909', js).mine === false && post(app, 'DZY909', 'apvRemitSummary').data.mine === 1, '4 「待你出帳」：算給歸屬單位的會計，不再算給送件人單位的會計');
  const s = post(app, 'DZY912', 'apvRemitSummary').data;
  ok(s.pending === 2 && s.pending_total === 1300, '4 總筆數與合計不變', s);
  const no = sendTo(app, 'DZY905', 900, 'yiwu-js').data.id; signAll(app, no);
  const nr = remitRow(app, 'DZY912', no);
  ok(nr.pnl_state === 'no_store' && /未入損益/.test(nr.pnl_text), '4 歸屬單位沒有損益表：匯款清單標「未入損益」，不靜默', nr);
  ok(mark(app, js).ok && mark(app, no).ok, '4 標記已匯款照常');
  const ex = post(app, 'DZY912', 'apvExport', { month: '2026-12' }).data.rows.find((r) => r.id === js);
  ok(ex.unit_name === '墨竹亭品牌辦公室' && ex.cost_unit_name === '墨竹亭・新竹金山', '4 簽核匯出：單位仍是送件人單位，另列歸屬單位', ex);
}

// ===== 5. 推損益 =====
{
  const app = make({ cost: '1' });
  const S = [['DZY930', 'mzt-js', 'S21'], ['DZY930', 'mzt-lzl', 'S23'], ['DZY924', 'mzt-gf', 'S22'], ['DZY916', 'mala-gf', 'S01'], ['DZY932', 'dzy-hq', 'S10'], ['DZY932', 'ck', 'S11'], ['DZY905', 'mala-hq', 'S30'], ['DZY930', undefined, 'S20'], ['DZY905', undefined, 'S10']];
  const want = S.map(([emp, cost, store], i) => { const id = sendTo(app, emp, 100 + i, cost, { category: 'food', spend_date: '2026-11-30' }).data.id; signAll(app, id); return [id, store, 100 + i, cost]; });
  ok(want.every(([id, , , cost]) => (cost ? pnlRow(app, id).state === 'failed' && pnlRow(app, id).last_code === 'CU_HOLD' : !pnlRow(app, id))), '5 有歸屬單位的單送出就有保留列；沒有的不寫');
  ok(claimIds(app).length === 0 && app.sb.apvPnlStat_(app.now).count === 0, '5 還沒標記已匯款：不推、也不算問題單');
  want.forEach(([id]) => { if (!mark(app, id).ok) throw new Error('mark'); });
  const cl = app.sb.apvPnlClaim_(app.now, 50);
  want.forEach(([id, store, amt, cost]) => { const x = cl.find((y) => y.form_id === id); ok(!!x && x.store_id === store && x.amount === amt && x.acc_id === 'A103' && x.spend_month === '2026-11', `5 推損益：歸 ${cost || '自己單位'} → ${store}`, x); });
  ok(cl.length === want.length, '5 每張只推一筆');
  // 失敗重試、成功、去重
  const id = want[0][0], T0 = app.now;
  let m = app.sb.apvPnlMark_(id, { code: 'NETWORK' }, T0);
  ok(m.state === 'pending' && m.last_code === 'NETWORK' && pnlRow(app, id).state === 'failed' && pnlRow(app, id).last_code === 'CU_NETWORK' && Number(pnlRow(app, id).next_at) > T0, '5 連線失敗：這一版當待推（退避重試），表上仍是保留列', pnlRow(app, id));
  ok(!claimIds(app, T0 + 60000).includes(id) && claimIds(app, T0 + 31 * 60000).includes(id), '5 退避時間到才重推');
  m = app.sb.apvPnlMark_(id, { code: 'STORE_INACTIVE' }, T0);
  ok(m.state === 'pending' && !claimIds(app, T0 + 31 * 60000).includes(id) && claimIds(app, T0 + 26 * 3600000).includes(id), '5 損益門市沒啟用：隔天 06:00 再試');
  for (let i = 0; i < 6; i++) app.sb.apvPnlMark_(id, { code: 'NETWORK' }, T0);
  const st = app.sb.apvPnlStat_(T0);
  ok(st.pending === want.length && st.problems.length === 1 && eq([st.problems[0].state, st.problems[0].last_code], ['pending', 'NETWORK']), '5 問題清單：連續失敗才列，代碼不帶內部前綴', st);
  m = app.sb.apvPnlMark_(id, { ok: true, month: '2026-11', row_id: 'r1' }, T0);
  ok(m.state === 'done' && pnlRow(app, id).state === 'done' && pnlRow(app, id).store_id === 'S21' && !claimIds(app, T0 + 86400000).includes(id), '5 推成功：done、不再推');
  const id2 = want[1][0];
  ok(app.sb.apvPnlMark_(id2, { code: 'BAD_INPUT' }, T0).state === 'failed' && !claimIds(app, T0 + 86400000).includes(id2) && app.sb.apvPnlStat_(T0).problems.some((p) => p.form_id === id2 && p.state === 'failed' && p.last_code === 'BAD_INPUT'), '5 真的失敗：failed、不重推、列問題清單');
  const old = sendTo(app, 'DZY930', 50, 'mzt-js', { spend_date: '2025-01-05' }).data.id; signAll(app, old); mark(app, old);
  ok(!claimIds(app).includes(old) && pnlRow(app, old).last_code === 'BAD_MONTH', '5 支出月太舊：照舊 BAD_MONTH');
}

// ===== 6. 月底彙整 =====
{
  const app = make({ cost: '1' });
  const a = sendTo(app, 'DZY930', 500).data.id, b = sendTo(app, 'DZY930', 800, 'mzt-js').data.id, c = sendTo(app, 'DZY930', 300, 'mzt-js').data.id, d = sendTo(app, 'DZY930', 7000, 'mzt-lzl').data.id;
  sendTo(app, 'DZY902', 100);
  app.now = tp('2026-12-31 23:30');
  const r = app.sb.apvAdvMonthlyRun_();
  ok(r.created.length === 2, '6 仍是每人一張，不因歸屬單位多開清單', r);
  const id = r.created.find((x) => /DZY930/.test(x));
  const l = post(app, 'DZY930', 'apvAdvMonthlyGet', { id }).data.list;
  const at = (fid) => l.items.find((i) => i.form_id === fid);
  ok(at(a).cost_unit === undefined && at(b).cost_unit.unit === 'mzt-js' && at(b).cost_unit.brand_name === '墨竹亭' && at(d).cost_unit.unit === 'mzt-lzl', '6 明細逐筆標歸屬單位');
  ok(eq(l.by_unit.map((g) => [g.unit, g.count, g.total]), [['mzt-hq', 1, 500], ['mzt-js', 2, 1100], ['mzt-lzl', 1, 7000]]) && l.by_unit.reduce((t, g) => t + g.total, 0) === l.total_valid && l.total_valid === 8600, '6 依歸屬單位小計，相加＝合計', l.by_unit);
  const plain = make({ cost: '1' });
  [500, 800, 300, 7000].forEach((x) => sendTo(plain, 'DZY930', x));
  plain.now = app.now;
  const l2 = post(plain, 'DZY930', 'apvAdvMonthlyGet', { id: plain.sb.apvAdvMonthlyRun_().created[0] }).data.list;
  ok(eq(l.steps, l2.steps) && l.total === l2.total && l2.by_unit === undefined, '6 清單的簽核人、合計跟全部歸自己單位時相同；沒人替別單位代墊＝不多欄位');
  // 改版次後，舊版那一列仍顯示舊版凍結的歸屬單位
  const f = post(app, 'admin', 'apvGet', { id: c }).data.form;
  decide(app, f.route.steps[f.step].candidates[0].emp, c, 'reject', '測試退回');
  resubmit(app, 'DZY930', c, 300, { cost_unit: 'mzt-lzl' });
  const l3 = post(app, 'DZY930', 'apvAdvMonthlyGet', { id }).data.list, i3 = l3.items.find((i) => i.form_id === c);
  ok(i3.superseded === true && i3.cost_unit.unit === 'mzt-js' && l3.by_unit.reduce((t, g) => t + g.total, 0) === l3.total_valid, '6 原單改版改選別家：舊列維持舊版內容、小計只算仍有效的', i3);
}

// ===== 7. 誰看得到 =====
{
  const app = make({ cost: '1' });
  const seers = (id) => peopleWith({}, ADD).map((p) => p[0]).filter((e) => post(app, e, 'apvGet', { id }).ok);
  const a = sendTo(app, 'DZY930', 5001).data.id, b = sendTo(app, 'DZY930', 5001, 'mzt-js').data.id;
  ok(eq(seers(a), seers(b)), '7 簽核中：看得到的人相同（歸屬單位的人不會因此看到）', [seers(a), seers(b)]);
  const v = post(app, 'DZY930', 'apvGet', { id: b }).data.form, w = post(app, 'DZY930', 'apvGet', { id: a }).data.form;
  ok(v.cost_unit.unit_name === '新竹金山' && v.sender.unit_name === '墨竹亭品牌辦公室' && w.cost_unit === undefined, '7 單據畫面：送件人單位與歸屬單位都有', v.cost_unit);
  [a, b].forEach((id) => signAll(app, id));
  ok(eq(seers(a), seers(b)), '7 待出帳：看得到的人相同');
  [a, b].forEach((id) => mark(app, id));
  ok(eq(seers(a), seers(b)), '7 已匯款：看得到的人相同');
}

// ===== 8. 沒有歸屬單位的單：與上一版逐字相同 =====
{
  const run = (o) => {
    const app = make(o), out = [];
    const norm = (x) => J(x).replace(/F[0-9A-Z]{8,24}/g, 'F#').replace(/[0-9a-f]{64}/g, 'SHA').replace(/client-\d+-x/g, 'CID');   // 檔號、雜湊（含檔號）、測試沙盒的送單流水號每次不同
    [['DZY901', 800], ['DZY902', 2500], ['DZY930', 3000], ['DZY924', 9001], ['DZY905', 12000], ['DZY915', 400]].forEach(([emp, amt]) => {
      const r = send(app, emp, amt); out.push(r); signAll(app, r.data.id); out.push(mark(app, r.data.id), post(app, emp, 'apvGet', { id: r.data.id }), formRow(app, r.data.id), eventsOf(app, r.data.id));
    });
    const rj = send(app, 'DZY902', 700).data.id;
    decide(app, 'DZY916', rj, 'reject', '測試退回'); out.push(resubmit(app, 'DZY902', rj, 900));
    out.push(post(app, 'DZY912', 'apvRemitList', { state: 'all' }), app.sb.apvPnlClaim_(app.now, 50));
    out.push(app.sb.apvPnlMark_(rowsOf(app, 'apv_forms')[0].id, { code: 'NETWORK' }, app.now), app.sb.apvPnlMark_(rowsOf(app, 'apv_forms')[1].id, { ok: true, month: '2026-12', row_id: 'x' }, app.now), app.sb.apvPnlStat_(app.now), rowsOf(app, 'apv_pnl'));
    const ex = post(app, 'DZY912', 'apvExport', { month: '2026-12' });
    // 2026-12-30 起匯出列固定多帶 cost_unit_name（上一版沒有）：這版另驗每列都有值，拿掉後其餘逐字比
    if (!o.dir) ok(ex.data.rows.length > 0 && ex.data.rows.every((r) => r.cost_unit_name), '8 匯出每列都帶費用歸屬單位', ex.data.rows.map((r) => r.cost_unit_name));
    ex.data.rows.forEach((r) => { delete r.cost_unit_name; });
    out.push(ex, rowsOf(app, 'apv_revisions').map((x) => x.body_json));
    app.now = tp('2026-12-31 23:30');
    app.sb.apvAdvMonthlyRun_().created.forEach((id) => out.push(post(app, 'admin', 'apvAdvMonthlyGet', { id })));
    return out.map(norm);
  };
  const old = run({ dir: OLD });
  const diff = (a) => a.map((x, i) => [i, x, old[i]]).filter((x) => x[1] !== x[2]).slice(0, 2);
  const r0 = run({ cost: '0' });
  ok(old.length > 30 && eq(r0, old), '8 開關關：送單、簽核、匯款清單、推損益、匯出、月底清單與上一版逐字相同', diff(r0));
  const r1 = run({ cost: '1' });
  ok(eq(r1, old), '8 開關開但沒選別的單位：也與上一版逐字相同', diff(r1));
}

// ===== 9. 退回上一版（同一份資料改用上一版程式）=====
{
  const now = make({ cost: '1' });
  setAcct(now, 'mzt-hq', ['DZY909']); setAcct(now, 'mzt-js', ['DZY912']);
  const mk = (stage) => { const id = sendTo(now, 'DZY930', 5001, 'mzt-js').data.id; if (stage > 0) signAll(now, id); if (stage > 1) mark(now, id); return id; };
  const signing = mk(0), handling = mk(1), paid = mk(2), retry = mk(2), pushed = mk(2), back = mk(0);
  now.sb.apvPnlMark_(retry, { code: 'TIMEOUT' }, now.now);
  now.sb.apvPnlMark_(pushed, { ok: true, month: '2026-12', row_id: 'r9' }, now.now);
  const candsNow = J(post(now, 'admin', 'apvGet', { id: signing }).data.form.route);
  const prev = make({ dir: OLD });
  Object.keys(now.sheets).forEach((k) => { prev.sheets[k] = now.sheets[k]; });       // 同一份資料
  ok(typeof prev.sb.apvCostUnitOf_ === 'undefined', '9 確認載到的是上一版程式');
  ok(J(post(prev, 'admin', 'apvGet', { id: signing }).data.form.route) === candsNow, '9 上一版：簽核中的單照原路線、同樣的人簽');
  ok(eq(signAll(prev, signing), signAll(prev, mk(0))) && formRow(prev, signing).status === 'handling', '9 上一版：簽得完');
  ok(remitRow(prev, 'DZY912', handling).unit === 'mzt-hq' && remitRow(prev, 'DZY912', handling).amount === 5001, '9 上一版：匯款清單列回送件人單位（收款人、金額不變）');
  ok(mark(prev, signing).ok && mark(prev, handling).ok, '9 上一版：照常標記已匯款');
  const late = prev.now + 40 * 86400000;
  ok(eq(prev.sb.apvPnlClaim_(late, 50), []), '9 上一版：不管停在哪個進度，一張都不會推去送件人單位的損益');
  const pr = prev.sb.apvPnlStat_(prev.now).problems.map((p) => [p.form_id, p.state]);
  ok([signing, handling, paid, retry].every((id) => pr.some((p) => p[0] === id && p[1] === 'failed')) && !pr.some((p) => p[0] === pushed), '9 上一版：這些單列在問題清單（會通知，等人處理），已推完的不列', pr);
  // 上一版退回再送：欄位會不見，仍不會自動推
  const f = post(prev, 'admin', 'apvGet', { id: back }).data.form;
  decide(prev, f.route.steps[f.step].candidates[0].emp, back, 'reject', '測試退回');
  resubmit(prev, 'DZY930', back, 5001); signAll(prev, back); mark(prev, back);
  ok(!/cost_unit/.test(formRow(prev, back).body_json) && eq(prev.sb.apvPnlClaim_(late, 50), []), '9 上一版退回再送（歸屬單位會不見）：也不會自動推，停在問題清單');
  // 再升回來
  const cl = now.sb.apvPnlClaim_(now.now + 86400000, 50), store = (id) => (cl.find((x) => x.form_id === id) || {}).store_id;
  ok([signing, handling, paid, retry].every((id) => store(id) === 'S21') && store(pushed) === undefined, '9 升回新版：自動補推到對的店（S21），已推的不重推', cl);
  ok(store(back) === 'S20', '9 升回新版：上一版再送、已沒有歸屬單位的那張照單上內容推自己單位（S20）');
  ok(remitRow(now, 'DZY912', handling).unit === 'mzt-js', '9 升回新版：匯款清單回到歸屬單位');
  // 只關開關、不退程式：已送出的照走
  now.props.APV_ADV_COST_UNIT_ON = '0';
  ok(remitRow(now, 'DZY912', handling).unit === 'mzt-js' && now.sb.apvPnlClaim_(now.now + 86400000, 50).find((x) => x.form_id === handling).store_id === 'S21', '9 只關開關：已送出的單照單上歸屬單位處理');
}

// ===== 10. 指定名單 APV_COST_ALL_UNIT_EMPS（2026-12-29）=====
{
  const EMPS = peopleWith({}, ADD).map((p) => p[0]);
  const listed = (list, o) => { const app = make(Object.assign({ cost: '1' }, o)); if (list !== undefined) app.props.APV_COST_ALL_UNIT_EMPS = list; return app; };
  const openUnits = (app) => app.sb.stfReadOrg_().list.unit.filter((u) => u.active).map((u) => u.code);   // 依 org 的排序
  const allBut = (app, own) => openUnits(app).filter((u) => u !== own);
  // 2027-01-02 起多一個 unitpay 鍵（單位請款的能力旗標，另有測試）；這裡只比個人代墊用的那幾欄
  const answers = (app) => EMPS.map((e) => { const r = post(app, e, 'apvCostUnits'); if (r.data) delete r.data.unitpay; return [e, J(r)]; });
  // 2026-12-31 起單位清單照固定順序列出：舊版結果只把 units 依這裡寫死的順序重排（沒列到的排最後、照舊版先後），再逐字比；其他欄位不動
  const ORDER = ['dzy-hq', 'mzt-hq', 'mala-hq', 'yiwu-hq', 'ck', 'mzt-rg', 'mzt-xtg', 'mzt-lzl', 'mzt-gf', 'mzt-js', 'mzt-wx', 'mzt-mc', 'mala-gf', 'mala-mc', 'mala-nc', 'yiwu-wx', 'yiwu-js'];
  const at = (u) => (ORDER.includes(u.unit) ? ORDER.indexOf(u.unit) : ORDER.length);
  const reorder = (s) => { const x = JSON.parse(s); if (x.data && x.data.units) x.data.units.sort((a, b) => at(a) - at(b)); return J(x); };
  const before = answers(make({ cost: '1', dir: PREV })).map(([e, x]) => [e, reorder(x)]);
  ok(before.length >= 30 && typeof make({ dir: PREV }).sb.apvCostAllUnitEmp_ === 'undefined', '10 確認比對基準是加名單之前的程式');
  const changed = (app) => answers(app).filter(([, x], i) => x !== before[i][1]).map(([e]) => e);

  // 沒設、空字串、只有空白與逗號：沒有人
  [[undefined, '沒設'], ['', '空字串'], ['   ', '只有空白'], [' , ,, ', '只有逗號']].forEach(([v, name]) => {
    const app = listed(v);
    ok(eq(changed(app), []), `10 名單${name}：全員（${EMPS.length} 人）回傳與加名單之前逐字相同`, changed(app));
  });

  // 整個代碼相等才算；分隔只認半形逗號
  ['DZY92', 'DZY9', 'ZY924', '924', 'DZY9240', 'DZY924X', 'XDZY924', 'DZY92,4', 'DZY 924', 'DZY901 DZY924', 'DZY901;DZY924', 'DZY901，DZY924', 'DZY*', '.*'].forEach((v) => {
    const app = listed(v);
    ok(eq(changed(app), []), `10 名單寫「${v}」：不命中任何人`, changed(app));
  });

  // 名單放一位他品牌的品牌總監
  {
    const app = listed('DZY924');
    ok(eq(changed(app), ['DZY924']), '10 名單只放墨竹亭總監：只有他變了，其他人逐字相同', changed(app));
    ok(eq(units(app, 'DZY924'), allBut(app, 'mzt-hq')), '10 名單上的總監＝全部啟用單位、依 org 順序、不含自己單位', units(app, 'DZY924'));
    ok(['mala-gf', 'mala-hq', 'ck', 'dzy-hq', 'yiwu-js'].every((u) => units(app, 'DZY924').includes(u)) && !units(app, 'DZY924').includes('mzt-wx'), '10 他品牌門市、總部、中央工廠都在；停用的單位不在');
    ok(eq(units(app, 'DZY915'), allBut(app, 'dzy-hq')) && eq(units(app, 'DZY924').filter((u) => u !== 'dzy-hq'), units(app, 'DZY915').filter((u) => u !== 'mzt-hq')), '10 跟總部總監拿到的是同一份清單、同樣順序（只差各自扣掉自己單位）', [units(app, 'DZY924'), units(app, 'DZY915')]);
    const d = post(app, 'DZY924', 'apvCostUnits').data;
    ok(d.on === true && d.own.unit === 'mzt-hq' && d.units.every((u) => u.unit_name && u.brand_name && typeof u.pnl === 'boolean'), '10 回傳帶單位名、品牌名、有沒有損益表', d);
  }

  // 職稱不在 APV_COST_TITLES 的人
  [['DZY901', '正職', 'mala-gf'], ['DZY902', '門市店長', 'mala-gf'], ['DZY907', '總部同仁', 'dzy-hq'], ['DZY919', '廠長', 'ck']].forEach(([emp, name, own]) => {
    const app = listed(emp), r = sendTo(app, emp, 500, 'mzt-js');
    ok(eq(changed(app), [emp]) && eq(units(app, emp), allBut(app, own)) && r.ok && r.data.cost_unit === 'mzt-js' && formRow(app, r.data.id).unit === own, `10 名單上的${name}（職稱不在清單）：變成全部啟用單位、送得出去；其他人不變`, [changed(app), units(app, emp), r]);
  });

  // 多個代碼、空白、大小寫（員工代碼一律 trim＋轉大寫比對）、不存在的代碼
  {
    const app = listed('  DZY924 ,dzy901,, DZY999 , NOPE ,BOSS');
    ok(eq(changed(app).sort(), ['DZY901', 'DZY924']), '10 多個代碼＋空白＋小寫＋不存在的代碼：只有名單上存在的兩人生效、不報錯', changed(app));
    ok(eq(units(app, 'DZY924'), allBut(app, 'mzt-hq')) && eq(units(app, 'DZY901'), allBut(app, 'mala-gf')), '10 兩人都是全部啟用單位');
    ok(post(app, 'admin', 'apvCostUnits').error === 'forbidden', '10 系統帳號寫進名單也沒有作用');
  }

  // 身分失效：名單不能讓沒開通、帳號停用、離職、單位停用的人多出任何東西
  {
    const app = listed('DZY927');
    ok(eq(changed(app), []), '10 名單上是還沒開通的人：沒有任何效果', changed(app));
    const off = listed('DZY901');
    off.sheets.users._data.find((r) => r[0] === 'u901')[7] = 'FALSE';
    const a = post(off, 'DZY901', 'apvCostUnits'), b = sendTo(off, 'DZY901', 500, 'mzt-js');
    ok(!a.ok && !b.ok, '10 名單上的帳號已停用：讀不到、送不出去', [a, b]);
    const left = listed('DZY901', { people: peopleWith({ DZY901: ['mala-gf', '', 'ft', { status: 'left' }] }, ADD) });
    const c = post(left, 'DZY901', 'apvCostUnits'), e = sendTo(left, 'DZY901', 500, 'mzt-js');
    ok((!c.ok || c.data.units.length === 0) && !e.ok, '10 名單上的人已離職：沒有可選單位、送不出去', [c, e]);
    const home = listed('DZY901');
    home.sheets.org._data.find((r) => r.includes('mala-gf') && r.includes('unit'))[7] = 'FALSE';
    ok(!sendTo(home, 'DZY901', 500, 'mzt-js').ok, '10 名單上的人所屬單位停用：照身分失效處理，不能替別的單位送');
  }

  // 開關
  ['0', undefined, 'true', ' 1'].forEach((cost) => {
    const app = make({ cost });
    app.props.APV_COST_ALL_UNIT_EMPS = 'DZY924,DZY901';
    const d = post(app, 'DZY924', 'apvCostUnits').data;
    ok(d.on === false && d.units.length === 0 && ['DZY924', 'DZY901'].every((e) => sendTo(app, e, 500, 'mala-hq').error === 'bad_request') && sendTo(app, 'DZY924', 500).ok, `10 開關不是 1（${J(cost)}）：名單無效，自己單位照常送`, d);
  });

  // 後端驗證：名單上的人接受別品牌門市；名單外照舊拒絕
  {
    const app = listed('DZY924');
    const a = sendTo(app, 'DZY924', 500, 'mala-gf');
    ok(a.ok && a.data.cost_unit === 'mala-gf' && formRow(app, a.data.id).unit === 'mzt-hq', '10 名單上的總監送別品牌門市：收下，送件人單位不變', a);
    const n0 = rowsOf(app, 'apv_forms').length;
    [['DZY924', 'mzt-wx', '名單上的人選停用單位'], ['DZY924', 'no-such', '名單上的人選不存在的單位'], ['DZY903', 'mzt-js', '名單外的品牌總監選別品牌'], ['DZY930', 'mala-gf', '名單外的區督導選別品牌'], ['DZY901', 'mzt-js', '名單外的正職']]
      .forEach(([emp, u, name]) => { const r = sendTo(app, emp, 500, u); ok(r.error === 'bad_request' && /負責的範圍/.test(J(r)), `10 ${name}：擋下`, r); });
    ok(rowsOf(app, 'apv_forms').length === n0, '10 被擋下的沒有留下單據');
    // 再送
    const reject = (id) => { const f = post(app, 'admin', 'apvGet', { id }).data.form; const r = decide(app, f.route.steps[f.step].candidates[0].emp, id, 'reject', '測試退回'); if (!r.ok) throw new Error(J(r)); };
    const cu = (id) => JSON.parse(formRow(app, id).body_json).cost_unit;
    const id = a.data.id;
    reject(id);
    let r = resubmit(app, 'DZY924', id, 600, { cost_unit: 'yiwu-js' });
    ok(r.ok && cu(id) === 'yiwu-js', '10 再送改選另一個品牌：收下', r);
    reject(id); app.props.APV_COST_ALL_UNIT_EMPS = '';
    r = resubmit(app, 'DZY924', id, 600);
    ok(r.error === 'bad_request' && /負責的範圍/.test(J(r)) && cu(id) === 'yiwu-js', '10 從名單拿掉後再送原單：擋下、請他重選（不默默改）', r);
    r = resubmit(app, 'DZY924', id, 600, { cost_unit: 'mzt-js' });
    ok(r.ok && cu(id) === 'mzt-js', '10 拿掉後仍可改選原本就能選的自己品牌門市', r);
  }

  // 簽核路線、誰看得到：不因名單而變
  {
    const app = listed('DZY924');
    const route = (r) => { const f = post(app, 'admin', 'apvGet', { id: r.data.id }).data.form; return J([f.status, f.step, f.route]); };
    const bad = [500, 2001, 5001, 10001, 30001].filter((amt) => route(sendTo(app, 'DZY924', amt)) !== route(sendTo(app, 'DZY924', amt, 'mala-gf')));
    ok(!bad.length, '10 簽核路線：替別品牌代墊跟歸自己單位相同', bad);
    const seers = (id) => EMPS.filter((e) => post(app, e, 'apvGet', { id }).ok);
    const x = sendTo(app, 'DZY924', 5001).data.id, y = sendTo(app, 'DZY924', 5001, 'mala-gf').data.id;
    ok(eq(seers(x), seers(y)), '10 看得到的人相同（別品牌的人不會因此看到）', [seers(x), seers(y)]);
  }

  // 下游：匯款清單、推損益、月底清單
  {
    const app = listed('DZY924,DZY903');
    setAcct(app, 'mzt-hq', ['DZY909']); setAcct(app, 'mala-gf', ['DZY912']);
    const S = [['DZY924', 'mala-gf', 'S01', 500], ['DZY903', 'mzt-js', 'S21', 600], ['DZY924', 'yiwu-js', null, 700]];
    const ids = S.map(([emp, cost, , amt]) => sendTo(app, emp, amt, cost, { spend_date: '2026-11-30' }).data.id);
    ids.forEach((id) => signAll(app, id));
    const rows = ids.map((id) => remitRow(app, 'DZY912', id));
    console.log('  匯款清單：' + J(rows.map((r) => ({ unit: r.unit, brand: r.cost_brand_name, sender_unit: r.sender_unit.unit, amount: r.amount, pnl_state: r.pnl_state, pnl_text: r.pnl_text }))));
    ok(eq(rows.map((r) => r.unit), ['mala-gf', 'mzt-js', 'yiwu-js']) && eq(rows.map((r) => r.sender_unit.unit), ['mzt-hq', 'mala-hq', 'mzt-hq']), '10 匯款清單：列在歸屬的別品牌單位、同列看得到送件人單位', rows);
    ok(eq(rows[0].accountants.map((x) => x.emp), ['DZY912']) && rows[0].mine === true, '10 匯款清單：由歸屬單位的會計處理', rows[0]);
    ok(rows[2].pnl_state === 'no_store' && /未入損益/.test(rows[2].pnl_text), '10 歸屬單位沒有損益表：匯款清單標「未入損益」', rows[2]);
    ok(ids.every((id) => mark(app, id).ok), '10 三張都能標記已匯款');
    const cl = app.sb.apvPnlClaim_(app.now, 50);
    console.log('  推損益領到：' + J(cl.map((x) => ({ store_id: x.store_id, amount: x.amount, acc_id: x.acc_id, month: x.spend_month }))));
    ok(eq(cl.map((x) => [x.form_id, x.store_id, x.amount]).sort(), [[ids[0], 'S01', 500], [ids[1], 'S21', 600]].sort()), '10 推損益：推到別品牌那家店；沒有損益表的那張不推', cl);
    const np = pnlRow(app, ids[2]);
    console.log('  沒有損益表那張的 apv_pnl：' + J(np ? { state: np.state, store_id: np.store_id, last_code: np.last_code } : null) + '；問題清單：' + J(app.sb.apvPnlStat_(app.now).problems.map((p) => [p.state, p.last_code])));
    app.now = tp('2026-12-31 23:30');
    const made = app.sb.apvAdvMonthlyRun_().created;
    const list = post(app, 'DZY924', 'apvAdvMonthlyGet', { id: made.find((x) => /DZY924/.test(x)) }).data.list;
    console.log('  月底清單小計：' + J(list.by_unit.map((g) => [g.brand_name, g.unit, g.count, g.total])));
    ok(made.length === 2 && eq(list.by_unit.map((g) => [g.unit, g.count, g.total]).sort(), [['mala-gf', 1, 500], ['yiwu-js', 1, 700]]) && list.total_valid === 1200, '10 月底清單：照常每人一張、依歸屬單位小計相加＝合計', [made, list.by_unit]);
  }
}

done();
