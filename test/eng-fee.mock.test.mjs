// node test/eng-fee.mock.test.mjs —— 工程部門第三批：加盟店費用、單價表、每月對帳單後端（EngFee.gs；docs/eng/spec-batch2.md 3.3、3.4、4.1～4.3、4.6、5.4、7、9.2 F-04～F-15）
// 每個被拒的情境都比對 eng_* 全部分頁（含檔案索引、操作紀錄）前後相同。S1～S4 用三家店各走一條分支，數字照規格。
// ⚠ dzy 是公開 repo：全部假資料、假價格（示範工資、冷氣清洗 1,200 元這類明顯的假數字）。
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

const w = buildWorld();
const sb = w.sb;
const A = w.admin;
const tok = (who) => (who === 'admin' ? A : who === 'anon' ? '' : w.T(who));
const P = (a, p, who) => w.post(a, p || {}, tok(who || 'admin'));
const rows = (n) => (w.app.sheets[n] ? w.app.sheets[n]._rows() : null);
const ALL = () => Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).sort();
const snap = () => J(ALL().map((n) => [n, rows(n)]));
const snapOf = (names) => J(names.map((n) => [n, rows(n)]));
const idn = { n: 0 };
const ID = (pre) => { idn.n++; return pre + '-MJC4' + String(idn.n).padStart(2, '0') + '-' + String(idn.n).padStart(4, '0'); };
const actorOf = (who) => (who === 'admin' ? sb.engEnter_(A, 'edit').actor : w.people[who].emp);
let fseq = 0;
function up(who, kind) {
  kind = kind || 'doc'; fseq++;
  const hex = crypto.createHash('sha256').update('b3f' + fseq).digest('hex');
  const r = sb.engFileRegister_(actorOf(who || 'admin'), { kind, mime: kind === 'photo' ? 'image/jpeg' : 'application/pdf', bytes: 1000 + fseq, sha256: hex, name: 'x' });
  if (!r.ok) throw new Error('register ' + J(r));
  const c = sb.engFileCommit_(r.id, { bytes: 1000 + fseq, sha256: hex });
  if (!c.ok) throw new Error('commit ' + J(c));
  return r.id;
}
/** 被拒的情境：錯誤碼（與 field）要對，且 eng_* 全表快照前後相同 */
function rej(label, fn, error, field) {
  const s0 = snap();
  const r = fn();
  ok(r && r.ok === false && r.error === error && (field === undefined || r.field === field), label + ' → ' + error + (field ? '（field ' + field + '）' : ''), r);
  ok(snap() === s0, label + '：全表快照前後相同');
  return r;
}
const stRow = (table, id) => sb.engStore_().all(table).find((o) => o.id === id);
const verOf = (table, id) => stRow(table, id).ver;
/** 直接改試算表上的一列（模擬資料被動過）；回復原狀用同一支 */
const tamper = (table, id, fn) => { const st = sb.engStore_(); const o = st.all(table).find((x) => x.id === id); fn(o); st.save(table, o); };
const logs = () => sb.engStore_().all('eng_log');

ok(P('engSetup').ok && P('engExtSetup', { feature: 'fee' }).ok && P('engExtSetup', { feature: 'repair' }).ok, '[前置] 第一批、fee、repair 功能初始化');
const SITES = P('engExtMe').data.sites.filter((s) => s.kind === 'store');
const [SA, SB, SC, SD, SE] = SITES.map((s) => s.site);
const NAME = {}; SITES.forEach((s) => { NAME[s.site] = s.name; });
ok(SITES.length >= 5, '[前置] 至少 5 家營業中的店可選', SITES.map((s) => s.site));
const line = (name, qty, price, extra) => Object.assign({ name, unit: '式', qty, price }, extra || {});
const feeP = (o) => Object.assign({ id: ID('EF'), site: SA, title: '示範費用', fee_on: '2026-12-20', lines: [line('示範工資', 1, 500)] }, o);
const sign = (id, on, who) => P('engFeeSign', { id, ver: verOf('eng_fees', id), req_id: 'rq-sign-' + id, signed_on: on, files: [up(who || 'admin')] }, who || 'admin');

// ════════════════════════════════════════════════════════════════════
// 0. 每一支 handler 的第一段都過 engExtEnter_（原始碼逐支驗）
// ════════════════════════════════════════════════════════════════════
{
  const src = fs.readFileSync(new URL('../apps-script/platform/EngFee.gs', import.meta.url), 'utf8');
  const all = [...src.matchAll(/function (handleEng\w+_)\(/g)].map((m) => m[1]);
  const gated = [...src.matchAll(/function (handleEng\w+_)\(token[^)]*\) \{\n  var c = engExtEnter_\(token, 'fee'\);\n  if \(!c\.ok\) return c;/g)].map((m) => m[1]);
  eq(all.length, 15, '[閘門] EngFee.gs 共 15 支 handler');
  eq(gated.slice().sort(), all.slice().sort(), '[閘門] 15 支的第一段都是 engExtEnter_(token,\'fee\')＋失敗就回');
  const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
  ok(all.every((n) => code.indexOf('typeof ' + n + ' === ') !== -1), '[閘門] 15 支名稱都與 Code.gs 登記的一致');
}

// ════════════════════════════════════════════════════════════════════
// 1. 試用期：工（非管）not_open；寫入的列 test＝TRUE（F-04）
// ════════════════════════════════════════════════════════════════════
const I1 = ID('EI'), I1B = ID('EI'), I2 = ID('EI');
{
  ok(['engPriceList', 'engFeeList', 'engStmtList'].every((a) => P(a, {}, 'eng1').error === 'not_open'), '[試用] 工（非管）打單價表、費用、對帳單 → not_open');
  const r = P('engPriceSave', { id: I1, item_id: I1, name: '冷氣清洗', unit: '台', cat: '冷氣', price: 1200, eff_from: '2026-01-01', note: '示範' });
  ok(r.ok && r.data.id === I1 && r.data.ver === 1 && r.data.item.price === 1200 && r.data.item.effFrom === '2026-01-01' && r.data.item.name === '冷氣清洗' && r.data.item.history.length === 1, '[單價] 新品項：今天的單價、版本歷史', r);
  ok(stRow('eng_prices', I1).test === true && stRow('eng_prices', I1).created_by === actorOf('admin'), '[試用] 新增的單價 test＝TRUE（看 live_fee，不看第一批 live）');
}

// ════════════════════════════════════════════════════════════════════
// 2. 單價表：新增、改名、調價、作廢、冪等、conflict（4.3、P3）
// ════════════════════════════════════════════════════════════════════
{
  const S = (p) => () => P('engPriceSave', Object.assign({ id: ID('EI'), name: '示範品項', unit: '式', price: 100, eff_from: '2026-01-01' }, p));
  rej('[單價] 名稱空', S({ name: ' ' }), 'bad_request', 'name');
  rej('[單價] 名稱 41 字', S({ name: '字'.repeat(41) }), 'bad_request', 'name');
  rej('[單價] 單位空', S({ unit: '' }), 'bad_request', 'unit');
  rej('[單價] 單位 11 字', S({ unit: '字'.repeat(11) }), 'bad_request', 'unit');
  rej('[單價] 分類 21 字', S({ cat: '字'.repeat(21) }), 'bad_request', 'cat');
  rej('[單價] 單價 "1,200"', S({ price: '1,200' }), 'amount_invalid', 'price');
  rej('[單價] 單價 1.5', S({ price: 1.5 }), 'amount_invalid', 'price');
  rej('[單價] 單價負數', S({ price: -1 }), 'amount_invalid', 'price');
  rej('[單價] 單價 10,000,000', S({ price: 10000000 }), 'amount_invalid', 'price');
  rej('[單價] 新品項沒填單價', S({ price: undefined }), 'amount_invalid', 'price');
  rej('[單價] 生效日格式錯', S({ eff_from: '2026/1/1' }), 'bad_date', 'eff_from');
  rej('[單價] 新品項沒填生效日', S({ eff_from: undefined }), 'bad_date', 'eff_from');
  rej('[單價] 編號格式錯', S({ id: 'EI-1' }), 'bad_request', 'id');
  rej('[單價] item_id 指到不存在的品項', S({ item_id: ID('EI') }), 'not_found', 'item_id');
  ok(P('engPriceSave', { id: I2, item_id: I2, name: '示範工資', unit: '式', cat: '水電', price: 0, eff_from: '2026-01-01' }).data.item.price === 0, '[單價] 單價 0 元可以（例：保固免費項目）');
  const n0 = rows('eng_prices').length;
  const dup = P('engPriceSave', { id: I1, item_id: I1, name: '冷氣清洗', unit: '台', price: 1200, eff_from: '2026-01-01' });
  ok(dup.ok && dup.data.dup === true && rows('eng_prices').length === n0, '[單價] 新品項同編號重送 → dup:true、不多一列', dup);
  rej('[試用] 工（非管）寫單價 → not_open', () => P('engPriceSave', { id: I1, item_id: I1, name: '冷氣清洗', unit: '台', price: 1200, eff_from: '2026-01-01' }, 'eng2'), 'not_open');
  // 調價（P3）
  const T = (p) => () => P('engPriceSet', Object.assign({ id: ID('EI'), item_id: I1, price: 1500, eff_from: '2027-02-01' }, p));
  rej('[調價] 單價 "1,500"', T({ price: '1,500' }), 'amount_invalid', 'price');
  rej('[調價] 生效日空', T({ eff_from: '' }), 'bad_date', 'eff_from');
  rej('[調價] 品項不存在', T({ item_id: ID('EI') }), 'not_found', 'item_id');
  rej('[調價] 原因 201 字', T({ note: '字'.repeat(201) }), 'bad_request', 'note');
  const set = P('engPriceSet', { id: I1B, item_id: I1, price: 1500, eff_from: '2027-02-01', note: '示範：材料漲價' });
  ok(set.ok && set.data.id === I1B && set.data.item.price === 1200 && set.data.item.next.price === 1500 && set.data.item.next.effFrom === '2027-02-01' && set.data.item.history.length === 2, '[調價] 2027-02-01 起 1,500：今天仍 1,200、next 帶「2/1 起 1,500」', set);
  ok(logs().some((l) => l.action === 'engPriceSet' && /1,200 → 1,500/.test(l.summary)), '[調價] eng_log 記前後單價（M3 留紀錄）');
  rej('[P3] 再新增一個 2027-02-01 的版本', T({}), 'price_dup_date', 'eff_from');
  ok(P('engPriceSet', { id: I1B, item_id: I1, price: 1500, eff_from: '2027-02-01' }).data.dup === true, '[調價] 同編號重送 → dup:true（不算撞日期）');
  rej('[調價] 同編號、別的品項', () => P('engPriceSet', { id: I1B, item_id: I2, price: 1, eff_from: '2027-03-01' }), 'conflict');
  // 改名（每個版本一起改；ver＝最後建立的版本）
  const lst = P('engPriceList').data.items.find((x) => x.itemId === I1);
  rej('[改名] 用舊 ver', () => P('engPriceSave', { id: I1, item_id: I1, ver: 99, name: '冷氣清洗（分離式）', unit: '台', cat: '冷氣' }), 'conflict');
  rej('[改名] 沒帶 ver', () => P('engPriceSave', { id: I1B, item_id: I1, name: '冷氣清洗（分離式）', unit: '台' }), 'conflict');
  const rn = P('engPriceSave', { id: I1, item_id: I1, ver: lst.ver, req_id: 'rq-rn', name: '冷氣清洗（分離式）', unit: '台', cat: '冷氣' });
  ok(rn.ok && rn.data.item.name === '冷氣清洗（分離式）' && stRow('eng_prices', I1).name === '冷氣清洗（分離式）' && stRow('eng_prices', I1B).name === '冷氣清洗（分離式）' && rn.data.item.price === 1200, '[改名] 兩個版本一起改名；單價不動', rn);
  ok(P('engPriceSave', { id: I1, item_id: I1, ver: lst.ver, req_id: 'rq-rn', name: '冷氣清洗（分離式）', unit: '台', cat: '冷氣' }).data.dup === true, '[改名] 同 req_id 重送 → dup:true');
  // 作廢版本
  const tmp = ID('EI');
  ok(P('engPriceSet', { id: tmp, item_id: I2, price: 600, eff_from: '2026-06-01' }).ok, '[作廢] （前置）示範工資 2026-06-01 起 600');
  eq(P('engPriceList', { at: '2026-12-24' }).data.items.find((x) => x.itemId === I2).price, 600, '[作廢] 作廢前今天 600');
  const V = (p) => () => P('engPriceVoid', Object.assign({ id: tmp, ver: 1 }, p));
  rej('[作廢] 沒寫原因', V({}), 'reason_required', 'reason');
  rej('[作廢] 原因 201 字', V({ reason: '字'.repeat(201) }), 'bad_request', 'reason');
  rej('[作廢] 用舊 ver', V({ ver: 7, reason: '示範' }), 'conflict');
  rej('[作廢] 不存在', V({ id: ID('EI'), reason: '示範' }), 'not_found');
  const vv = P('engPriceVoid', { id: tmp, ver: 1, req_id: 'rq-pv', reason: '示範：打錯' });
  ok(vv.ok && vv.data.item.price === 0 && vv.data.item.history.find((h) => h.id === tmp).state === 'void', '[作廢] 作廢 600 → 回到 0 元那個版本', vv);
  rej('[作廢] 再作廢', V({ ver: 2, reason: '示範' }), 'bad_state');
  ok(P('engPriceSet', { id: ID('EI'), item_id: I2, price: 500, eff_from: '2026-06-01' }).ok, '[作廢] 作廢的版本不擋同一天再加新的');
  // 清單：at、q、cat、include_void
  const L1 = P('engPriceList', { at: '2027-01-31' }).data;
  ok(L1.items.length === 2 && L1.items.find((x) => x.itemId === I1).price === 1200 && J(L1.cats) === J(['冷氣', '水電']), '[清單] 兩個品項、分類清單', L1);
  eq(P('engPriceList', { cat: '水電' }).data.items.map((x) => x.itemId), [I2], '[清單] 依分類篩');
  eq(P('engPriceList', { q: '分離式' }).data.items.map((x) => x.itemId), [I1], '[清單] 搜尋名稱');
  eq(P('engPriceList', { at: 'x' }).error, 'bad_date', '[清單] at 格式錯 → bad_date');
  ok(P('engPriceList').data.items.find((x) => x.itemId === I2).history.every((h) => h.state === 'active') && P('engPriceList', { include_void: true }).data.items.find((x) => x.itemId === I2).history.some((h) => h.state === 'void'), '[清單] 歷史預設不含作廢版本；include_void 才有');
}

// ════════════════════════════════════════════════════════════════════
// 3. 費用存檔：每個擋點（3.3）、金額只由後端算（4.1）、冪等、改、連報修單
// ════════════════════════════════════════════════════════════════════
const RD = ID('ER');
{
  ok(P('engRepairCreate', { id: RD, site: SD, title: '示範報修', reported_on: '2026-12-20', photos: [up('admin', 'photo')] }).ok, '[前置] D 店一張報修單');
  const F = (o) => () => P('engFeeSave', feeP(o));
  rej('[費用] 編號格式錯', F({ id: 'EF-1' }), 'bad_request', 'id');
  rej('[費用] 店不合法', F({ site: 'U:nope' }), 'bad_request', 'site');
  rej('[費用] 店空', F({ site: '' }), 'bad_request', 'site');
  rej('[費用] 標題空', F({ title: '' }), 'bad_request', 'title');
  rej('[費用] 標題 61 字', F({ title: '字'.repeat(61) }), 'bad_request', 'title');
  rej('[費用] 日期格式錯', F({ fee_on: '2026-02-30' }), 'bad_date', 'fee_on');
  rej('[費用] 日期晚於今天＋60（12/24＋61 天）', F({ fee_on: '2027-02-23' }), 'bad_date', 'fee_on');
  ok(P('engFeeSave', feeP({ fee_on: '2027-02-22', id: ID('EF') })).ok, '[費用] 日期剛好今天＋60 天可以');
  rej('[費用] 備註 501 字', F({ note: '字'.repeat(501) }), 'bad_request', 'note');
  rej('[費用] 沒有明細', F({ lines: [] }), 'bad_request', 'lines');
  rej('[費用] 明細不是陣列', F({ lines: 'x' }), 'bad_request', 'lines');
  rej('[C3] qty 1.234', F({ lines: [line('x', 1.234, 100)] }), 'bad_qty', 'lines[0].qty');
  rej('[C3] qty 0', F({ lines: [line('x', 0, 100)] }), 'bad_qty', 'lines[0].qty');
  rej('[C3] qty "2"', F({ lines: [line('x', '2', 100)] }), 'bad_qty', 'lines[0].qty');
  rej('[C3] price 1.5', F({ lines: [line('x', 1, 1.5)] }), 'amount_invalid', 'lines[0].price');
  rej('[C3] price "1,500"', F({ lines: [line('x', 1, '1,500')] }), 'amount_invalid', 'lines[0].price');
  rej('[一定要守 1] price " 1500 "（空白）', F({ lines: [line('x', 1, ' 1500 ')] }), 'amount_invalid', 'lines[0].price');
  rej('[一定要守 1] price 負數', F({ lines: [line('x', 1, -100)] }), 'amount_invalid', 'lines[0].price');
  rej('[一定要守 1] price 沒填（不會變 0）', F({ lines: [{ name: 'x', unit: '式', qty: 1 }] }), 'amount_invalid', 'lines[0].price');
  rej('[一定要守 1] qty 負數', F({ lines: [line('x', -1, 100)] }), 'bad_qty', 'lines[0].qty');
  rej('[C4] qty 1 × 0（保固免費）', F({ lines: [line('保固', 1, 0)] }), 'bad_amount', 'lines');
  rej('[一定要守 1] 合計超過 99,999,999', F({ lines: Array.from({ length: 11 }, (_, i) => line('項' + i, 1, 9999999)) }), 'bad_amount', 'lines');
  rej('[一定要守 1] 一列超過 99,999,999', F({ lines: [line('x', 9999.99, 9999999)] }), 'bad_amount', 'lines[0].qty');
  rej('[費用] 51 列', F({ lines: Array.from({ length: 51 }, () => line('x', 1, 1)) }), 'bad_request', 'lines');
  rej('[bad_item] 品項不存在', F({ lines: [{ item_id: ID('EI'), qty: 1, price: 1 }] }), 'bad_item', 'lines[0].item_id');
  rej('[費用] 連到別家店的報修單', F({ repair_id: RD }), 'bad_request', 'repair_id');
  rej('[費用] 連到不存在的報修單', F({ site: SD, repair_id: ID('ER') }), 'bad_request', 'repair_id');
  rej('[費用] 報修單編號格式錯', F({ site: SD, repair_id: 'ER-x' }), 'bad_request', 'repair_id');
  rej('[費用] 原始報價單是別人上傳的', F({ quote_files: [up('eng1')] }), 'file_invalid', 'quote_files');
  rej('[費用] 原始報價單檔號不存在', F({ quote_files: ['EZZZZZZZZZZZZ'] }), 'file_invalid', 'quote_files');
  rej('[費用] 原始報價單超過 10 個', F({ quote_files: Array.from({ length: 11 }, () => up()) }), 'bad_request', 'quote_files');
  rej('[費用] 改不存在的費用（帶 ver）', F({ ver: 1 }), 'not_found');
  // 作廢的品項 → bad_item
  const IX = ID('EI');
  ok(P('engPriceSave', { id: IX, item_id: IX, name: '示範停售品項', unit: '個', price: 10, eff_from: '2026-01-01' }).ok && P('engPriceVoid', { id: IX, ver: 1, reason: '示範：停售' }).ok, '[bad_item] （前置）品項唯一的版本作廢');
  rej('[bad_item] 品項作廢', F({ lines: [{ item_id: IX, qty: 1, price: 10 }] }), 'bad_item', 'lines[0].item_id');
  // 成功：金額只由後端算；前端送的 amount、total 不看
  const id = ID('EF'), q = up();
  const r = P('engFeeSave', { id, req_id: 'rq-f1', site: SD, title: '冷藏櫃壓縮機更換', fee_on: '2026-12-20', repair_id: RD, note: '示範備註', total: 1, quote_files: [q],
    lines: [{ item_id: I1, qty: 2, price: 1500, amount: 1, table_price: 1 }, { name: '管線', unit: '米', qty: 1.5, price: 999, amount: 1 }] });
  ok(r.ok && r.data.fee.total === 4499 && J(r.data.fee.lines.map((l) => l.amount)) === J([3000, 1499]), '[C1] 費用存檔：3,000＋1,499＝4,499（前端送的 amount 1、total 1 不看）', r);
  const l0 = r.data.fee.lines[0];
  ok(l0.itemId === I1 && l0.name === '冷氣清洗（分離式）' && l0.unit === '台' && l0.tablePrice === 1200 && l0.price === 1500 && l0.diff === true && r.data.fee.lines[1].tablePrice === null && r.data.fee.lines[1].diff === false, '[費用] 挑品項：名稱單位帶單價表；table_price＝費用日期當天 1,200；單價照打 1,500（diff）', r.data.fee.lines);
  ok(r.data.fee.state === 'draft' && r.data.fee.stateName === '等簽回' && r.data.fee.store === NAME[SD] && r.data.repair && r.data.repair.id === RD && r.data.stmt === null && r.data.fee.quoteFiles[0].id === q, '[費用] 回傳：等簽回、店名、連到的報修單、原始報價單', r.data);
  ok(sb.engFilesGet_(q).bound_type === 'fee_quote' && sb.engFilesGet_(q).bound_id === id, '[費用] 原始報價單綁成 fee_quote');
  ok(stRow('eng_fees', id).test === true && stRow('eng_fees', id).total === 4499, '[試用] 費用 test＝TRUE；存的 total 是後端算的');
  const n1 = rows('eng_fees').length;
  ok(P('engFeeSave', { id, site: SD, title: 'x', fee_on: '2026-12-20', lines: [line('x', 1, 1)] }).data.dup === true && rows('eng_fees').length === n1 && stRow('eng_fees', id).title === '冷藏櫃壓縮機更換', '[冪等] 同編號重送新增 → dup:true、不多一筆、不改內容');
  // 改（等簽回才可以）
  const u = P('engFeeSave', { id, ver: 1, req_id: 'rq-f1u', site: SD, title: '冷藏櫃壓縮機更換', fee_on: '2026-12-21', repair_id: RD, lines: [{ item_id: I1, qty: 1, price: 1200 }], quote_files: [q] });
  ok(u.ok && u.data.ver === 2 && u.data.fee.total === 1200 && u.data.fee.lines.length === 1 && u.data.fee.lines[0].diff === false, '[改] 等簽回可改：重算合計 1,200', u);
  ok(P('engFeeSave', { id, ver: 1, req_id: 'rq-f1u', site: SD, title: '冷藏櫃壓縮機更換', fee_on: '2026-12-21', lines: [line('x', 1, 1)] }).data.dup === true && stRow('eng_fees', id).total === 1200, '[冪等] 同 req_id 重送改 → dup:true、內容不變');
  const cf = rej('[改] 用舊 ver', () => P('engFeeSave', { id, ver: 1, req_id: 'rq-other', site: SD, title: 'x', fee_on: '2026-12-21', lines: [line('x', 1, 1)] }), 'conflict');
  ok(cf.current && cf.current.fee && cf.current.fee.ver === 2 && cf.current.fee.total === 1200, '[改] conflict 附 current（整包最新的費用）', cf.current && cf.current.fee);
  // 簽回（3.3）
  const spare = up();   // 先上傳好（上傳本身會寫檔案索引，不能放在被比對快照的那段裡）
  const G = (o) => () => P('engFeeSign', Object.assign({ id, ver: 2, signed_on: '2026-12-22', files: [spare] }, o));
  rej('[簽回] 沒附檔', G({ files: [] }), 'need_signed_file', 'files');
  rej('[簽回] 沒給 files', G({ files: undefined }), 'need_signed_file', 'files');
  rej('[簽回] files 不是陣列', G({ files: 'x' }), 'bad_request', 'files');
  rej('[簽回] 別人上傳的檔', G({ files: [up('eng1')] }), 'file_invalid', 'files');
  rej('[簽回] 已經綁在別處的檔（原始報價單）', G({ files: [q] }), 'file_invalid', 'files');
  rej('[簽回] 簽回日晚於今天', G({ signed_on: '2026-12-25' }), 'bad_date', 'signed_on');
  rej('[簽回] 簽回日格式錯', G({ signed_on: '12/22' }), 'bad_date', 'signed_on');
  rej('[簽回] 用舊 ver', G({ ver: 1 }), 'conflict');
  rej('[簽回] 不存在', G({ id: ID('EF') }), 'not_found');
  const sf = up();
  const sg = P('engFeeSign', { id, ver: 2, req_id: 'rq-sg', signed_on: '2026-12-22', files: [sf] });
  ok(sg.ok && sg.data.fee.state === 'signed' && sg.data.fee.signedOn === '2026-12-22' && sg.data.fee.signedFiles[0].id === sf && sb.engFilesGet_(sf).bound_type === 'fee_signed', '[簽回] → 已簽回、簽回檔綁成 fee_signed', sg);
  ok(logs().some((l) => l.action === 'engFeeSign' && l.target_id === id && /1,200 元/.test(l.summary)), '[簽回] eng_log 記金額');
  ok(P('engFeeSign', { id, ver: 2, req_id: 'rq-sg', signed_on: '2026-12-22', files: [sf] }).data.dup === true, '[簽回] 同 req_id 重送 → dup:true');
  rej('[F-09] 已簽回再改', () => P('engFeeSave', { id, ver: 3, site: SD, title: 'x', fee_on: '2026-12-21', lines: [line('x', 1, 1)] }), 'bad_state');
  ok(P('engFeeSave', { id, ver: 3, site: SD, title: 'x', fee_on: '2026-12-21', lines: [line('x', 1, 1)] }).message === '已簽回，金額以簽回的報價單為準', '[F-09] 訊息：已簽回，金額以簽回的報價單為準');
  rej('[簽回] 已簽回再簽一次', G({ ver: 3 }), 'bad_state');
  ok(sb.engFileCanRead_(A, sf).ok === true && ['ops', 'fin', 'both', 'plain'].every((x) => sb.engFileCanRead_(w.T(x), sf).error === 'forbidden'), '[檔案] 管讀得到簽回單；營、財、營＋財、沒碼 forbidden');
  // Get、not_found
  const g = P('engFeeGet', { id });
  ok(g.ok && g.data.fee.id === id && g.data.fee.lines[0].tablePrice === 1200 && g.data.repair.title === '示範報修', '[Get] 形狀：fee、repair、stmt', g.data);
  rej('[Get] 不存在', () => P('engFeeGet', { id: ID('EF') }), 'not_found');
  globalThis.FD1 = id;
}

// ════════════════════════════════════════════════════════════════════
// 4. 準備 S1：A、B、C 三家店各一組 F1（1/5，2,000）、F2（1/20，3,000，等簽回）、F3（12/28，500）
//    A 店另有 12 月一筆，12 月對帳單在 F3 簽回前就確認了（「較早月份漏掉的也收」）
// ════════════════════════════════════════════════════════════════════
const F = {};
{
  F.A0 = ID('EF');
  ok(P('engFeeSave', feeP({ id: F.A0, site: SA, title: '示範十二月', fee_on: '2026-12-10', lines: [line('示範工資', 1, 1000)] })).ok && sign(F.A0, '2026-12-20').ok, '[前置] A 店 12 月一筆 1,000 已簽回');
  w.setToday('2027-01-02');
  const dec = P('engStmtGenerate', { month: '2026-12', site_key: SA });
  ok(dec.ok && dec.data.created.length === 1 && dec.data.created[0].total === 1000, '[前置] A 店 12 月對帳單', dec);
  globalThis.DEC = dec.data.created[0].id;
  ok(P('engStmtConfirm', { id: DEC, ver: verOf('eng_stmts', DEC) }).ok, '[前置] A 店 12 月對帳單確認');
  w.setToday('2027-01-06');
  [['A', SA], ['B', SB], ['C', SC]].forEach(([k, site]) => {
    F[k + '3'] = ID('EF'); F[k + '1'] = ID('EF'); F[k + '2'] = ID('EF');
    const r3 = P('engFeeSave', feeP({ id: F[k + '3'], site, title: '示範 F3', fee_on: '2026-12-28', lines: [line('示範工資', 1, 500)] }));
    const r1 = P('engFeeSave', feeP({ id: F[k + '1'], site, title: '示範 F1', fee_on: '2027-01-05', lines: [{ item_id: I1, qty: 1, price: 1500 }, line('示範工資', 1, 500)] }));
    const r2 = P('engFeeSave', feeP({ id: F[k + '2'], site, title: '示範 F2', fee_on: '2027-01-20', lines: [line('示範工資', 2, 1500)] }));
    ok(r3.ok && r1.ok && r2.ok && r1.data.fee.total === 2000 && r2.data.fee.total === 3000 && r3.data.fee.total === 500 && sign(F[k + '3'], '2027-01-03').ok && sign(F[k + '1'], '2027-01-06').ok, '[前置] ' + k + ' 店：F1 2,000、F3 500 已簽回；F2 3,000 等簽回');
  });
}

// ════════════════════════════════════════════════════════════════════
// 5. S1、S5、F-13：2/1 產生 1 月
// ════════════════════════════════════════════════════════════════════
const ST = {};
{
  w.setToday('2027-02-01');
  rej('[S5] 今天 2/1 要產生 2 月', () => P('engStmtGenerate', { month: '2027-02' }), 'bad_month', 'month');
  rej('[S5] 月份格式錯', () => P('engStmtGenerate', { month: '2027-1' }), 'bad_month', 'month');
  rej('[S5] 沒給月份', () => P('engStmtGenerate', {}), 'bad_month', 'month');
  const g = P('engStmtGenerate', { month: '2027-01' });
  ok(g.ok && g.data.month === '2027-01' && g.data.refreshed.length === 0 && g.data.skipped.length === 0, '[S1] 產生 1 月：成功', g);
  const by = {}; g.data.created.forEach((x) => { by[x.siteKey] = x; });
  ok([SA, SB, SC].every((s) => by[s] && by[s].rev === 1 && by[s].total === 2500 && by[s].feeN === 2 && by[s].replaces === '' && by[s].store === NAME[s]), '[S1] A、B、C 各一張新草稿 rev 1、2 筆、total 2,500', g.data.created);
  ok(by[SD] && by[SD].total === 1200 && by[SD].feeN === 1 && g.data.created.length === 4, '[S1] D 店 12 月那筆 1,200（12 月沒產生過對帳單）一起收進 1 月；共 4 張', g.data.created);
  ST.A = by[SA].id; ST.B = by[SB].id; ST.C = by[SC].id; ST.D = by[SD].id;
  ok([F.A1, F.A3].every((f) => stRow('eng_fees', f).stmt_id === ST.A && stRow('eng_fees', f).state === 'signed') && stRow('eng_fees', F.A2).stmt_id === '' && stRow('eng_fees', F.A2).state === 'draft', '[一定要守 2] F1、F3 收進草稿；等簽回的 F2 不收（stmt_id 空）');
  const sg = P('engStmtGet', { id: ST.A }).data.stmt;
  ok(sg.state === 'draft' && sg.genBy === 'manual' && sg.total === 2500 && J(sg.lines.map((l) => [l.feeId, l.feeOn, l.total])) === J([[F.A3, '2026-12-28', 500], [F.A1, '2027-01-05', 2000]]) && sg.deadline === '2027-02-05', '[S1] 明細依日期：F3（12/28 照印原日期）、F1；確認期限 2/5', sg);
  ok(sg.lines[1].detail === '冷氣清洗（分離式） 1 台 × 1,500；示範工資 1 式 × 500' && sg.lines[1].items.length === 2 && sg.lines[1].signedOn === '2027-01-06' && sg.lines[1].signedFiles.length === 1 && typeof sg.lines[1].signedFiles[0] === 'string', '[S1] 明細文字、items、簽回日、簽回檔號（字串陣列，同規格 5.7）', sg.lines[1]);
  ok(stRow('eng_stmts', ST.A).test === true, '[試用] 對帳單 test＝TRUE');
  ok(sb.engStore_().all('eng_settings').some((s) => s.key === 'fee_gen:2027-01'), '[產生] 全部店產生 → 記 fee_gen:2027-01');
  // F-13：同一天再按一次不會多開
  const s0 = snap();
  const g2 = P('engStmtGenerate', { month: '2027-01' });
  ok(g2.ok && g2.data.created.length === 0 && g2.data.refreshed.length === 0 && g2.data.skipped.length === 0, '[F-13] 同一天再按一次 → 不多開、不補', g2.data);
  ok(J(ALL().filter((n) => n !== 'eng_settings').map((n) => [n, rows(n)])) === J(JSON.parse(s0).filter(([n]) => n !== 'eng_settings')), '[F-13] 再按一次：除了 fee_gen 的時間，eng_* 一格沒變');
  const g3 = P('engStmtGenerate', { month: '2026-12' });
  ok(g3.ok && g3.data.created.length === 0 && g3.data.skipped.length === 0, '[S1] 12 月（A 店已確認、F3 已收進 1 月）→ 沒事做', g3.data);
}

// ════════════════════════════════════════════════════════════════════
// 6. S2（A 店）、S3（B 店）、S4（C 店）
// ════════════════════════════════════════════════════════════════════
{
  w.setToday('2027-02-03');
  // S2：F2 於 2/3 簽回，再按「產生上月對帳單」（只做 A 店）
  ok(sign(F.A2, '2027-02-03').ok, '[S2] （前置）A 店 F2 簽回');
  const g = P('engStmtGenerate', { month: '2027-01', site_key: SA });
  ok(g.ok && g.data.created.length === 0 && g.data.refreshed.length === 1 && g.data.refreshed[0].id === ST.A && g.data.refreshed[0].total === 5500 && g.data.refreshed[0].added === 1 && g.data.refreshed[0].feeN === 3, '[S2] refresh：補 F2，total 5,500', g.data);
  eq(stRow('eng_stmts', ST.A).total, 5500, '[S2] 存的 total 也是 5,500');
  // S3：B 店 1 月確認（不含 F2）
  const cb = P('engStmtConfirm', { id: ST.B, ver: verOf('eng_stmts', ST.B), req_id: 'rq-cb' });
  ok(cb.ok && cb.data.stmt.state === 'confirmed' && cb.data.stmt.total === 2500 && cb.data.stmt.confirmedOn === '2027-02-03' && cb.data.stmt.dueOn === '2027-02-18' && cb.data.stmt.confirmedBy === '系統管理者', '[S3] B 店 1 月確認：2,500、2/3 確認、付款期限 2/18（15 天）', cb.data.stmt);
  ok([F.B1, F.B3].every((f) => stRow('eng_fees', f).state === 'billed'), '[確認] 費用全部 → billed（已列入對帳單）');
  const snapB = stRow('eng_stmts', ST.B).snap;
  ok(Array.isArray(snapB) && snapB.length === 2 && snapB[1].fee_id === F.B1 && snapB[1].total === 2000 && snapB[1].lines.length === 2 && snapB[1].signed_on === '2027-01-06' && snapB[1].signed_files.length === 1, '[確認] 寫 snap：每筆的日期、標題、明細、合計、簽回日、簽回檔', snapB);
  ok(P('engStmtConfirm', { id: ST.B, ver: cb.data.ver - 1, req_id: 'rq-cb' }).data.dup === true && verOf('eng_stmts', ST.B) === cb.data.ver, '[冪等] 確認同 req_id 重送 → dup:true、ver 不再變');
  rej('[確認] 已確認再確認', () => P('engStmtConfirm', { id: ST.B, ver: cb.data.ver, req_id: 'rq-cb2' }), 'bad_state');
  // S4：C 店 1 月確認 → 作廢（原因「F3 金額打錯」）→ 作廢 F3 → 新開 F3′ 450 並簽回 → 產生 1 月
  const cc = P('engStmtConfirm', { id: ST.C, ver: verOf('eng_stmts', ST.C) });
  ok(cc.ok && [F.C1, F.C3].every((f) => stRow('eng_fees', f).state === 'billed'), '[S4] （前置）C 店 1 月確認');
  rej('[S4] F3 在已確認的對帳單裡 → 不能作廢費用', () => P('engFeeVoid', { id: F.C3, ver: verOf('eng_fees', F.C3), reason: '示範' }), 'bad_state');
  rej('[作廢對帳單] 沒寫原因', () => P('engStmtVoid', { id: ST.C, ver: cc.data.ver }), 'reason_required', 'reason');
  rej('[作廢對帳單] 用舊 ver', () => P('engStmtVoid', { id: ST.C, ver: 1, reason: '示範' }), 'conflict');
  const vc = P('engStmtVoid', { id: ST.C, ver: cc.data.ver, req_id: 'rq-vc', reason: 'F3 金額打錯' });
  ok(vc.ok && vc.data.stmt.state === 'void' && vc.data.stmt.voidReason === 'F3 金額打錯' && vc.data.stmt.total === 2500 && vc.data.stmt.lines.length === 2, '[S4] 作廢：原因寫進去；作廢的那張照樣看得到（明細讀 snap）', vc.data.stmt);
  ok([F.C1, F.C3].every((f) => stRow('eng_fees', f).state === 'signed' && stRow('eng_fees', f).stmt_id === ''), '[S4] 作廢後費用 billed → signed、stmt_id 清空（可再被收）');
  ok(logs().some((l) => l.action === 'engStmtVoid' && l.target_id === ST.C && /F3 金額打錯/.test(l.summary) && l.by === actorOf('admin')), '[F-11] 作廢原因與操作人在 eng_log');
  rej('[作廢對帳單] 再作廢一次', () => P('engStmtVoid', { id: ST.C, ver: vc.data.ver, reason: '示範' }), 'bad_state');
  ok(P('engFeeVoid', { id: F.C3, ver: verOf('eng_fees', F.C3), reason: '示範：金額打錯' }).ok, '[S4] 作廢 F3');
  F.C3b = ID('EF');
  ok(P('engFeeSave', feeP({ id: F.C3b, site: SC, title: '示範 F3（更正）', fee_on: '2026-12-28', lines: [line('示範工資', 1, 450)] })).ok && sign(F.C3b, '2027-02-03').ok, '[S4] 新開 F3′ 450 並簽回');
  const g4 = P('engStmtGenerate', { month: '2027-01', site_key: SC });
  const c2 = g4.data.created[0];
  ok(g4.ok && g4.data.created.length === 1 && c2.rev === 2 && c2.replaces === ST.C && c2.total === 2450 && c2.feeN === 2, '[S4] 新草稿 rev 2、replaces＝rev 1、total 2,450', g4.data);
  ok(stRow('eng_fees', F.C1).stmt_id === c2.id && stRow('eng_fees', F.C3b).stmt_id === c2.id && stRow('eng_fees', F.C3).stmt_id === '', '[S4] 收 F1、F3′（F1 由 billed 回 signed 再被收進 rev 2）');
  const o1 = P('engStmtGet', { id: ST.C }).data.stmt, o2 = P('engStmtGet', { id: c2.id }).data.stmt;
  ok(o1.replacedBy === c2.id && o2.replaces === ST.C && o1.state === 'void' && o2.rev === 2, '[F-11] 兩張都查得到；rev 1 replacedBy rev 2', [o1.replacedBy, o2.replaces]);
  ST.C2 = c2.id;
  // T5：2/4 還有三張 1 月草稿（A、C rev 2、D）
  w.setToday('2027-02-04');
  const al = P('engExtAlerts').data.fee;
  ok(al.items.some((i) => i.level === 'warn' && i.text === '1 月對帳單還有 3 張沒確認（請在 2/5 前）' && i.view === 'stmts' && i.params.month === '2027-01'), '[F-15] 2/4：橘色「請在 2/5 前」', al.items.map((i) => i.level + i.text));
  w.setToday('2027-02-06');
  const al2 = P('engExtAlerts').data.fee;
  ok(al2.items[0].level === 'error' && al2.items[0].text === '已過 2/5，1 月對帳單還有 3 張沒確認' && al2.badge === al2.items.length, '[F-15] 2/6：紅色「已過 2/5」排最前；badge＝則數', al2.items.map((i) => i.level + i.text));
  ok(al2.items.some((i) => i.view === 'fees' && i.params.id === F.B2 && /等加盟主簽回（第 \d+ 天）/.test(i.text)), '[F-15] 等簽回的費用每筆一則', al2.items.map((i) => i.text));
  eq(P('batchRead', { items: [{ action: 'engExtAlerts' }] }).data.results[0].data.fee.badge, al2.badge, '[F-15] batchRead 取到同樣的 badge');
}

// ════════════════════════════════════════════════════════════════════
// 7. S3 後半：B 店 F2 於 2/10 簽回 → 1 月已確認 → skipped locked
// ════════════════════════════════════════════════════════════════════
{
  w.setToday('2027-02-10');
  ok(sign(F.B2, '2027-02-10').ok, '[S3] （前置）B 店 F2 簽回');
  const g = P('engStmtGenerate', { month: '2027-01' });
  ok(g.ok && g.data.created.length === 0 && g.data.refreshed.length === 0 && J(g.data.skipped) === J([{ siteKey: SB, store: NAME[SB], reason: 'locked' }]), '[S3] 再產生 1 月 → B 店 skipped locked', g.data);
  ok(stRow('eng_fees', F.B2).stmt_id === '' && stRow('eng_fees', F.B2).state === 'signed', '[S3] F2 等 2 月對帳單（沒被收進已確認的 1 月）');
  // 付款期限與逾期（B 店 1 月：2/3 確認、2/18 到期）
  w.setToday('2027-02-18');
  eq(P('engStmtList', { month: '2027-01' }).data.rows.find((r) => r.id === ST.B).overdueDays, 0, '[期限] 2/18 不算逾期');
  w.setToday('2027-02-19');
  const L = P('engStmtList', { month: '2027-01' }).data;
  ok(L.rows.find((r) => r.id === ST.B).overdueDays === 1 && L.sum.overdueN === 1 && J(P('engStmtList', { month: '2027-01', filter: 'overdue' }).data.rows.map((r) => r.id)) === J([ST.B]), '[期限] 2/19 逾期 1 天；四格 overdueN 1；filter overdue 只有 B', L.sum);
  ok(P('engExtAlerts').data.fee.items.some((i) => i.level === 'warn' && i.params.id === ST.B && i.text === NAME[SB] + ' 1 月對帳單逾期未付（1 天）'), '[F-15] 逾期未付出現在首頁');
}

// ════════════════════════════════════════════════════════════════════
// 8. 3/1 排程：產生 2 月（B 店 F2）；連跑三次結果相同（一定要守 5）
// ════════════════════════════════════════════════════════════════════
{
  w.setToday('2027-03-01');
  const j1 = sb.engFeeMonthJob_();
  ok(j1.ok && j1.data.month === '2027-02' && j1.data.created.length === 1 && j1.data.created[0].siteKey === SB && j1.data.created[0].total === 3000 && j1.data.created[0].rev === 1, '[S3] 3/1 排程產生 2 月：B 店 F2 3,000（fee_on 1/20 照印）', j1);
  ST.B2 = j1.data.created[0].id;
  const s2 = stRow('eng_stmts', ST.B2);
  ok(s2.gen_by === 'auto' && s2.created_by === 'system' && s2.test === true && s2.state === 'draft', '[排程] gen_by auto、操作人 system、試用期＝test 草稿（規格 7）', s2);
  ok(P('engStmtGet', { id: ST.B2 }).data.stmt.lines[0].feeOn === '2027-01-20', '[S3] 2 月對帳單明細印原本日期 1/20');
  ok(sb.engStore_().all('eng_settings').some((s) => s.key === 'fee_gen:2027-02'), '[排程] 寫 fee_gen:2027-02');
  const a1 = snap();
  const j2 = sb.engFeeMonthJob_(), a2 = snap();
  const j3 = sb.engFeeMonthJob_(), a3 = snap();
  ok(J(j2) === J({ ok: true, data: { skipped: 'done', month: '2027-02' } }) && J(j3) === J(j2), '[排程] 第二、三次 → {skipped:"done"}', [j2, j3]);
  ok(a1 === a2 && a2 === a3, '[排程] 連跑三次：第一次之後 eng_* 一格沒變（不產生第二張草稿、不動已確認的）');
  ok(sb.engFeeMonthJob_('2027-03-02').data.skipped === 'done', '[排程] 2 號再跑（同一個上個月）→ done');
  eq(sb.engFeeMonthJob_('3/1').error, 'bad_request', '[排程] 日期參數格式錯 → bad_request');
  // 未初始化 → not_inited（另一個世界：只有第一批）
  const w2 = buildWorld();
  w2.post('engSetup', {}, w2.admin);
  eq(w2.sb.engFeeMonthJob_().error, 'not_inited', '[排程] fee 功能未初始化 → not_inited（kit 當成還沒部署、安靜成功）');
  const w3 = buildWorld();
  eq(w3.sb.engFeeMonthJob_().error, 'not_inited', '[排程] 連第一批都沒初始化 → not_inited');
  w2.post('engExtSetup', { feature: 'fee' }, w2.admin);
  const e = w2.sb.engFeeMonthJob_();
  ok(e.ok && J(e.data.created) === '[]' && J(e.data.refreshed) === '[]' && J(e.data.skipped) === '[]', '[S6] 沒有任何費用的月份 → 三個空陣列、ok（不是錯誤，不開零元單）', e);
  ok(w2.sb.engFeeMonthJob_().data.skipped === 'done' && (w2.app.sheets.eng_stmts._rows().length === 1), '[S6] 空的月份也記「做過」；沒有任何對帳單列');
}

// ════════════════════════════════════════════════════════════════════
// 9. 確認的擋點：no_fees、not_signed（F-08）、ver
// ════════════════════════════════════════════════════════════════════
{
  const ver = () => verOf('eng_stmts', ST.A);
  rej('[確認] 用舊 ver', () => P('engStmtConfirm', { id: ST.A, ver: 1 }), 'conflict');
  rej('[確認] 不存在', () => P('engStmtConfirm', { id: 'ES-NOPE00-0000', ver: 1 }), 'not_found');
  // 夾一筆未簽回的（改資料模擬）
  tamper('eng_fees', F.A2, (o) => { o.state = 'draft'; });
  const r = rej('[F-08] 草稿裡夾一筆未簽回的', () => P('engStmtConfirm', { id: ST.A, ver: ver() }), 'not_signed');
  ok(J(r.hits) === J([{ id: F.A2, title: '示範 F2' }]), '[F-08] not_signed 附 hits[{id,title}]', r.hits);
  tamper('eng_fees', F.A2, (o) => { o.state = 'signed'; });
  // 簽回檔不見了（檔案狀態被改）
  const sf = stRow('eng_fees', F.A1).signed_files[0];
  w.setFileState(sf, 'deleting');
  const r2 = rej('[F-08] 簽回檔已不是 bound', () => P('engStmtConfirm', { id: ST.A, ver: ver() }), 'not_signed');
  ok(r2.hits.length === 1 && r2.hits[0].id === F.A1, '[F-08] hits 指出是 F1', r2.hits);
  w.setFileState(sf, 'bound');
  tamper('eng_fees', F.A1, (o) => { o.signed_files = []; });
  rej('[F-08] 費用的簽回檔清單是空的', () => P('engStmtConfirm', { id: ST.A, ver: ver() }), 'not_signed');
  tamper('eng_fees', F.A1, (o) => { o.signed_files = [sf]; });
  // no_fees（改資料模擬空草稿）
  const keep = stRow('eng_stmts', ST.A).fee_ids;
  tamper('eng_stmts', ST.A, (o) => { o.fee_ids = []; });
  rej('[確認] 草稿沒有費用', () => P('engStmtConfirm', { id: ST.A, ver: ver() }), 'no_fees');
  tamper('eng_stmts', ST.A, (o) => { o.fee_ids = keep; });
  const c = P('engStmtConfirm', { id: ST.A, ver: ver() });
  ok(c.ok && c.data.stmt.total === 5500 && c.data.stmt.lines.length === 3, '[確認] A 店 1 月（三筆 5,500）確認成功', c.data && c.data.stmt);
}

// ════════════════════════════════════════════════════════════════════
// 10. 確認後鎖定（一定要守 3、F-10）：改單價、作廢價格、改費用、甚至直接改費用列，對帳單數字逐欄不變
// ════════════════════════════════════════════════════════════════════
{
  const view = () => { const s = P('engStmtGet', { id: ST.B }).data.stmt; return J({ total: s.total, lines: s.lines, dueOn: s.dueOn, store: s.store, rev: s.rev }); };
  const before = view(), rowBefore = J(stRow('eng_stmts', ST.B));
  ok(P('engPriceSet', { id: ID('EI'), item_id: I1, price: 9999, eff_from: '2027-01-01', note: '示範：改價' }).ok, '[鎖定] 單價表改價（1/1 起 9,999，蓋到 F1 的日期）');
  const firstVer = stRow('eng_prices', I1);
  ok(P('engPriceVoid', { id: I1, ver: firstVer.ver, reason: '示範：作廢原本的價' }).ok, '[鎖定] 作廢 F1 當時用的價格版本');
  rej('[鎖定] 已列入的費用改內容', () => P('engFeeSave', feeP({ id: F.B1, ver: verOf('eng_fees', F.B1), site: SB, lines: [line('x', 1, 1)] })), 'bad_state');
  rej('[鎖定] 已列入的費用作廢', () => P('engFeeVoid', { id: F.B1, ver: verOf('eng_fees', F.B1), reason: '示範' }), 'bad_state');
  const spare = up();
  rej('[鎖定] 已列入的費用重新簽回', () => P('engFeeSign', { id: F.B1, ver: verOf('eng_fees', F.B1), signed_on: '2027-03-01', files: [spare] }), 'bad_state');
  rej('[鎖定] 已確認的對帳單再按產生（B 店）', () => P('engStmtConfirm', { id: ST.B, ver: verOf('eng_stmts', ST.B) }), 'bad_state');
  eq(view(), before, '[F-10] 改價、作廢價格版本、各種被擋的修改之後：對帳單總額、每列明細、期限、店名、版次逐欄相同');
  const fb = P('engFeeGet', { id: F.B1 }).data.fee;
  ok(fb.total === 2000 && fb.lines[0].price === 1500 && fb.lines[0].tablePrice === 1200, '[F-10] 費用本身的金額、當時的單價表價格也不變（快照）', fb.lines);
  // 直接改試算表上的費用列（模擬資料被動過）→ 對帳單仍讀 snap
  tamper('eng_fees', F.B1, (o) => { o.total = 1; o.lines = [{ item_id: '', name: '被改', unit: '式', qty: 1, price: 1, amount: 1, table_price: null }]; o.title = '被改'; });
  eq(view(), before, '[一定要守 3] 費用列被直接改掉，已確認的對帳單（讀 snap）數字逐欄不變');
  tamper('eng_fees', F.B1, (o) => { o.total = 2000; o.lines = JSON.parse(J(stRow('eng_stmts', ST.B).snap[1].lines)); o.title = '示範 F1'; });
  ok(J(stRow('eng_stmts', ST.B)) === rowBefore, '[一定要守 3] 對帳單列本身一格都沒被動到');
}

// ════════════════════════════════════════════════════════════════════
// 11. 付款登錄與撤回（3.4、F-12、M2）
// ════════════════════════════════════════════════════════════════════
{
  const ver = () => verOf('eng_stmts', ST.B);
  const Y = (o) => () => P('engStmtPay', Object.assign({ id: ST.B, ver: ver(), paid: true, paid_on: '2027-02-15' }, o));
  rej('[付款] paid 不是布林', Y({ paid: 'yes' }), 'bad_request', 'paid');
  rej('[付款] 付款日早於確認日', Y({ paid_on: '2027-02-02' }), 'bad_date', 'paid_on');
  rej('[付款] 付款日晚於今天', Y({ paid_on: '2027-03-02' }), 'bad_date', 'paid_on');
  rej('[付款] 付款日格式錯', Y({ paid_on: '2/15' }), 'bad_date', 'paid_on');
  rej('[付款] 備註 201 字', Y({ note: '字'.repeat(201) }), 'bad_request', 'note');
  rej('[付款] 草稿不能登錄付款', () => P('engStmtPay', { id: ST.C2, ver: verOf('eng_stmts', ST.C2), paid: true, paid_on: '2027-03-01' }), 'bad_state');
  rej('[付款] 已確認的不能撤回付款', () => P('engStmtPay', { id: ST.B, ver: ver(), paid: false, reason: '示範' }), 'bad_state');
  rej('[付款] 用舊 ver', Y({ ver: 1 }), 'conflict');
  const p = P('engStmtPay', { id: ST.B, ver: ver(), req_id: 'rq-pay', paid: true, paid_on: '2027-02-15', note: '示範：轉帳' });
  ok(p.ok && p.data.stmt.state === 'paid' && p.data.stmt.paidOn === '2027-02-15' && p.data.stmt.payNote === '示範：轉帳' && p.data.stmt.overdueDays === 0, '[付款] 登錄付款 → 已付', p.data.stmt);
  ok(P('engStmtPay', { id: ST.B, ver: p.data.ver - 1, req_id: 'rq-pay', paid: true, paid_on: '2027-02-15' }).data.dup === true, '[付款] 同 req_id 重送 → dup:true');
  rej('[付款] 已付再付', Y({}), 'bad_state');
  const vp = rej('[F-12] 已付 → 作廢', () => P('engStmtVoid', { id: ST.B, ver: ver(), reason: '示範' }), 'bad_state');
  eq(vp.message, '已登錄付款，要先撤回付款', '[F-12] 訊息：要先撤回付款');
  rej('[F-12] 撤回付款沒寫原因', () => P('engStmtPay', { id: ST.B, ver: ver(), paid: false }), 'reason_required', 'reason');
  const un = P('engStmtPay', { id: ST.B, ver: ver(), req_id: 'rq-unpay', paid: false, reason: '示範：入錯帳' });
  ok(un.ok && un.data.stmt.state === 'confirmed' && un.data.stmt.paidOn === '' && un.data.stmt.dueOn === '2027-02-18' && un.data.stmt.total === 2500, '[F-12] 有原因 → 回 confirmed、付款日清空；金額與期限不變', un.data.stmt);
  ok(logs().some((l) => l.action === 'engStmtUnpay' && l.target_id === ST.B && /入錯帳/.test(l.summary)), '[F-12] 撤回原因寫進 eng_log');
  // M2：設定改成 30 天後，2/3 確認的那張仍是 2/18；之後確認的才用 30 天
  const at = P('engExtMe').data.settingsAt.fee_due_days;
  ok(P('engExtSettingSave', { key: 'fee_due_days', value: 30, expected_at: at }).ok, '[M2] （前置）付款期限改成 30 天');
  eq(P('engStmtGet', { id: ST.B }).data.stmt.dueOn, '2027-02-18', '[M2] 已確認的那張期限不跟著變（仍 2/18）');
  const c2 = P('engStmtConfirm', { id: ST.B2, ver: verOf('eng_stmts', ST.B2) });
  ok(c2.ok && c2.data.stmt.dueOn === '2027-03-31', '[M2] 之後確認的用 30 天：3/1＋30 → 3/31', c2.data && c2.data.stmt);
  ok(P('engStmtPay', { id: ST.B, ver: ver(), paid: true, paid_on: '2027-03-01' }).ok, '[付款] 撤回後可再登錄');
}

// ════════════════════════════════════════════════════════════════════
// 12. 作廢費用（3.3）：已簽回在草稿裡 → 從草稿拿掉、重算；草稿變空 → 自動作廢
// ════════════════════════════════════════════════════════════════════
{
  const d1 = ID('EF'), d2 = ID('EF');
  ok(P('engFeeSave', feeP({ id: d1, site: SE, fee_on: '2027-02-10', lines: [line('示範工資', 1, 700)] })).ok && P('engFeeSave', feeP({ id: d2, site: SE, fee_on: '2027-02-11', lines: [line('示範工資', 1, 300)] })).ok && sign(d1, '2027-02-20').ok && sign(d2, '2027-02-20').ok, '[作廢] （前置）E 店 2 月兩筆已簽回');
  const g = P('engStmtGenerate', { month: '2027-02', site_key: SE });
  const sid = g.data.created[0].id;
  ok(g.data.created[0].total === 1000, '[作廢] （前置）E 店 2 月草稿 1,000');
  rej('[作廢費用] 沒寫原因', () => P('engFeeVoid', { id: d1, ver: verOf('eng_fees', d1) }), 'reason_required', 'reason');
  rej('[作廢費用] 用舊 ver', () => P('engFeeVoid', { id: d1, ver: 1, reason: '示範' }), 'conflict');
  rej('[作廢費用] 不存在', () => P('engFeeVoid', { id: ID('EF'), ver: 1, reason: '示範' }), 'not_found');
  const v1 = P('engFeeVoid', { id: d1, ver: verOf('eng_fees', d1), req_id: 'rq-fv1', reason: '示範：重複開' });
  ok(v1.ok && v1.data.fee.state === 'void' && v1.data.fee.voidReason === '示範：重複開' && v1.data.fee.stmtId === '' && v1.data.stmt === null, '[作廢費用] 已簽回 → 作廢、離開對帳單', v1.data.fee);
  const s1 = stRow('eng_stmts', sid);
  ok(s1.state === 'draft' && J(s1.fee_ids) === J([d2]) && s1.total === 300, '[作廢費用] 同一個鎖內從草稿拿掉、重算 total 300', s1);
  ok(P('engFeeVoid', { id: d1, ver: v1.data.ver - 1, req_id: 'rq-fv1', reason: '示範：重複開' }).data.dup === true, '[作廢費用] 同 req_id 重送 → dup:true');
  rej('[作廢費用] 已作廢再作廢', () => P('engFeeVoid', { id: d1, ver: verOf('eng_fees', d1), reason: '示範' }), 'bad_state');
  ok(P('engFeeVoid', { id: d2, ver: verOf('eng_fees', d2), reason: '示範：也作廢' }).ok, '[作廢費用] 作廢最後一筆');
  const s2 = stRow('eng_stmts', sid);
  ok(s2.state === 'void' && s2.void_reason === '裡面的費用都作廢了' && s2.total === 0, '[作廢費用] 草稿變空 → 自動作廢（void_reason「裡面的費用都作廢了」）', s2);
  const g2 = P('engStmtGenerate', { month: '2027-02', site_key: SE });
  ok(g2.ok && g2.data.created.length === 0, '[作廢費用] 再產生 E 店 2 月 → 沒有可列入的（作廢的費用不收、不開零元單）', g2.data);
  // 等簽回的直接作廢
  const d3 = ID('EF');
  ok(P('engFeeSave', feeP({ id: d3, site: SE })).ok && P('engFeeVoid', { id: d3, ver: 1, reason: '示範' }).data.fee.state === 'void', '[作廢費用] 等簽回 → 作廢');
  rej('[作廢費用] 作廢後改', () => P('engFeeSave', feeP({ id: d3, ver: 2, site: SE })), 'bad_state');
  const spare = up();
  rej('[作廢費用] 作廢後簽回', () => P('engFeeSign', { id: d3, ver: 2, signed_on: '2027-03-01', files: [spare] }), 'bad_state');
}

// ════════════════════════════════════════════════════════════════════
// 13. S7：新店專案已對應門市 → 歸到同一張
// ════════════════════════════════════════════════════════════════════
{
  const pid = 'EP-MJC4P1-0001';
  ok(P('engProjectCreate', { id: pid, store_name: '示範新豐店', brand: 'mzt', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'], use_tpl: false }).ok, '[S7] （前置）新店專案');
  const st = sb.engStore_(), pr = st.find('eng_projects', pid); pr.unit = SD.slice(2); st.save('eng_projects', pr);
  const f4 = ID('EF'), f5 = ID('EF');
  ok(P('engFeeSave', feeP({ id: f4, site: 'P:' + pid, fee_on: '2027-02-12', lines: [line('示範工資', 1, 100)] })).ok && P('engFeeSave', feeP({ id: f5, site: SD, fee_on: '2027-02-13', lines: [line('示範工資', 1, 200)] })).ok && sign(f4, '2027-02-20').ok && sign(f5, '2027-02-20').ok, '[S7] F4 掛 P:專案、F5 掛門市');
  const g = P('engStmtGenerate', { month: '2027-02', site_key: SD });
  ok(g.ok && g.data.created.length === 1 && g.data.created[0].siteKey === SD && g.data.created[0].total === 300 && g.data.created[0].feeN === 2, '[S7] 同一張對帳單（siteKey＝門市）', g.data);
  ok(P('engFeeList', { site: 'P:' + pid, filter: 'all' }).data.rows.some((r) => r.id === f5), '[S7] 費用清單用專案篩也會歸到門市');
}

// ════════════════════════════════════════════════════════════════════
// 14. 清單：engFeeList、engStmtList
// ════════════════════════════════════════════════════════════════════
{
  const all = P('engFeeList', { filter: 'all' }).data, dr = P('engFeeList', { filter: 'draft' }).data;
  ok(J(all.counts) === J(dr.counts) && all.rows.every((r) => r.state !== 'void') && dr.rows.every((r) => r.state === 'draft') && P('engFeeList', { filter: 'void' }).data.rows.every((r) => r.state === 'void'), '[清單] counts 不隨篩選變；all 不含作廢、void 另外看', all.counts);
  const rA = P('engFeeList', { site: SA, month: '2027-01' }).data.rows;
  ok(rA.length === 2 && rA.every((r) => r.feeOn.slice(0, 7) === '2027-01' && r.stmt && r.stmt.id === ST.A && r.stmt.state === 'confirmed' && r.stateName === '已列入對帳單'), '[清單] 依店與月份（看 fee_on）；每列帶所在對帳單', rA);
  eq([P('engFeeList', { filter: 'x' }).error, P('engFeeList', { month: '2027-1' }).error], ['bad_request', 'bad_request'], '[清單] filter、month 不認得 → bad_request');
  const sl = P('engStmtList', { month: '2027-01' }).data;
  ok(sl.month === '2027-01' && sl.deadline === '2027-02-05' && sl.sum.draftN === 2 && sl.sum.confirmedN === 1 && sl.sum.paidN === 1 && sl.sum.total === 5500 + 2500 + 2450 + 1200 && sl.sum.unpaid === 5500, '[清單] 1 月：草稿 2（C rev2、D）、已確認 1（A）、已付 1（B）；合計與未付', sl.sum);
  ok(sl.rows.every((r) => r.state !== 'void') && P('engStmtList', { month: '2027-01', filter: 'void' }).data.rows.map((r) => r.id).indexOf(ST.C) !== -1, '[清單] 預設不含作廢的；filter void 看得到 C 店 rev 1');
  eq(P('engStmtList').data.month, '2027-02', '[清單] 沒給月份＝上個月（今天 3/1 → 2 月）');
  eq(P('engStmtList', { month: '2027-13' }).error, 'bad_request', '[清單] 月份不合法 → bad_request');
  rej('[Get] 對帳單不存在', () => P('engStmtGet', { id: 'ES-NOPE00-0000' }), 'not_found');
}

// ════════════════════════════════════════════════════════════════════
// 15. 不變量（一定要守 4）：同店同月最多一張未作廢；同一筆費用不在兩張未作廢的對帳單；billed ↔ 已確認／已付
// ════════════════════════════════════════════════════════════════════
function invariants(label) {
  const st = sb.engStore_(), stmts = st.vis('eng_stmts'), fees = st.vis('eng_fees');
  const live = stmts.filter((s) => s.state !== 'void'), seen = {}, perKey = {}, bad = [];
  live.forEach((s) => {
    const k = s.site_key + '|' + s.month; perKey[k] = (perKey[k] || 0) + 1;
    s.fee_ids.forEach((fid) => { if (seen[fid]) bad.push('兩張都有 ' + fid); seen[fid] = s.id; });
  });
  Object.keys(perKey).forEach((k) => { if (perKey[k] > 1) bad.push('同店同月兩張 ' + k); });
  fees.forEach((f) => {
    if (f.stmt_id && seen[f.id] !== f.stmt_id) bad.push('stmt_id 對不上 ' + f.id);
    if (!f.stmt_id && seen[f.id]) bad.push('對帳單有、費用沒指回去 ' + f.id);
    const s = f.stmt_id ? stmts.find((x) => x.id === f.stmt_id) : null;
    if (f.state === 'billed' && !(s && (s.state === 'confirmed' || s.state === 'paid'))) bad.push('billed 但不在已確認的 ' + f.id);
    if (s && (s.state === 'confirmed' || s.state === 'paid') && f.state !== 'billed') bad.push('已確認的對帳單裡有非 billed ' + f.id);
    if (f.state === 'void' && f.stmt_id) bad.push('作廢的費用還在對帳單 ' + f.id);
  });
  live.forEach((s) => { const sum = (s.snap && s.snap.length ? s.snap : s.fee_ids.map((fid) => fees.find((f) => f.id === fid))).reduce((a, f) => a + f.total, 0); if (sum !== s.total) bad.push('合計對不上 ' + s.id); });
  ok(bad.length === 0, '[不變量] ' + label, bad);
}
invariants('全部流程之後');

// ════════════════════════════════════════════════════════════════════
// 16. 清測試資料、開始正式使用（一定要守 6、F-05、F-06）
// ════════════════════════════════════════════════════════════════════
{
  const left = P('engExtGoLive', { feature: 'fee', confirm: '開始正式使用' });
  ok(left.error === 'test_rows_left' && left.tables.eng_fees > 0 && left.tables.eng_stmts > 0 && left.tables.eng_prices > 0, '[F-06] 還有測試資料 → test_rows_left＋各表筆數', left);
  const OTHER = ['eng_vendors', 'eng_repairs', 'eng_events', 'eng_projects', 'eng_owners', 'eng_stations', 'eng_todos', 'eng_changes', 'eng_bills', 'eng_diary', 'eng_hv_items', 'eng_defects', 'eng_docs', 'eng_delays', 'eng_tpl'].filter((n) => rows(n));
  const o0 = snapOf(OTHER);
  const repairFiles = J(sb.engStore_().all('eng_files').filter((f) => ['fee_quote', 'fee_signed'].indexOf(f.bound_type) === -1));
  const signedFile = stRow('eng_fees', F.B1).signed_files[0];
  const pr = P('engExtPurge', { feature: 'fee', confirm: '清除測試資料' });
  ok(pr.ok && pr.data.purged.eng_fees > 0 && pr.data.purged.eng_stmts > 0 && pr.data.purged.eng_prices > 0 && pr.data.purged.eng_files > 0, '[F-05] 清測試：單價、費用、對帳單、綁到它們的檔', pr);
  ok(snapOf(OTHER) === o0, '[一定要守 6] 報修、廠商、事件與第一批的表一格都沒動');
  ok(J(sb.engStore_().all('eng_files').filter((f) => ['fee_quote', 'fee_signed'].indexOf(f.bound_type) === -1)) === repairFiles, '[一定要守 6] 不是費用的檔（報修照片）不動');
  ok(sb.engFileCanRead_(A, signedFile).ok === false && P('engFeeGet', { id: F.B1 }).error === 'not_found' && P('engStmtGet', { id: ST.B }).error === 'not_found', '[F-05] 被清的費用、對帳單、簽回檔都讀不到');
  ok(P('engExtGoLive', { feature: 'fee', confirm: '開始正式使用' }).ok, '[F-06] 清乾淨 → 開始正式使用');
  // 正式後：工（非管）可以用、資料 test＝FALSE
  const I = ID('EI'), f = ID('EF');
  ok(P('engPriceSave', { id: I, item_id: I, name: '示範正式品項', unit: '台', price: 100, eff_from: '2027-01-01' }, 'eng1').ok && stRow('eng_prices', I).test === false, '[F-04] 正式後工新增單價 test＝FALSE');
  ok(P('engFeeSave', feeP({ id: f, site: SA, fee_on: '2027-02-20' }), 'eng1').ok && stRow('eng_fees', f).test === false && sign(f, '2027-02-25', 'eng1').ok, '[F-04] 正式後工新增費用並簽回 test＝FALSE');
  ok(P('engFeeGet', { id: f }, 'eng2').ok && sb.engFileCanRead_(w.T('eng2'), stRow('eng_fees', f).signed_files[0]).ok === true, '[正式] 同部門同事（乙）看得到費用與簽回檔');
  rej('[正式] 同事乙用同一個編號重送新增 → 不是原作者', () => P('engFeeSave', feeP({ id: f, site: SA }), 'eng2'), 'conflict');
  rej('[F-06] 上線後清測試', () => P('engExtPurge', { feature: 'fee', confirm: '清除測試資料' }), 'already_live');
  const gg = P('engStmtGenerate', { month: '2027-02' }, 'eng1');
  ok(gg.ok && gg.data.created.length === 1 && gg.data.created[0].rev === 1 && stRow('eng_stmts', gg.data.created[0].id).test === false, '[正式] 正式後產生的對帳單 test＝FALSE；被清掉的測試版次不算（rev 1）', gg.data);
  invariants('正式後');
}

// ════════════════════════════════════════════════════════════════════
// 17. 3F-S2／S4：新店專案後來對應到門市 → 同店同月仍只有一張有效對帳單（用重新歸戶後的鍵比）；已簽回沒列入的費用有首頁提醒
//     另開一個全新的世界，不影響上面各節的數字
// ════════════════════════════════════════════════════════════════════
{
  const w2 = buildWorld(), sb2 = w2.sb;
  const P2 = (a, p) => w2.post(a, p || {}, w2.admin);
  const st2 = () => sb2.engStore_();
  const row2 = (t, id) => st2().all(t).find((o) => o.id === id);
  let n2 = 0; const ID2 = (pre) => { n2++; return pre + '-MJF3' + String(n2).padStart(2, '0') + '-' + String(n2).padStart(4, '0'); };
  let f2 = 0;
  const up2 = () => { f2++; const hex = crypto.createHash('sha256').update('b3f2' + f2).digest('hex'); const actor = sb2.engEnter_(w2.admin, 'edit').actor;
    const r = sb2.engFileRegister_(actor, { kind: 'doc', mime: 'application/pdf', bytes: 2000 + f2, sha256: hex, name: 'x' }); sb2.engFileCommit_(r.id, { bytes: 2000 + f2, sha256: hex }); return r.id; };
  const signed2 = (o) => { const id = ID2('EF'); const r = P2('engFeeSave', Object.assign({ id, title: '示範費用', fee_on: '2026-11-07', lines: [line('示範工資', 1, 500)] }, o)); if (!r.ok) throw new Error(J(r));
    const s = P2('engFeeSign', { id, ver: row2('eng_fees', id).ver, req_id: 'rs-' + id, signed_on: '2026-11-25', files: [up2()] }); if (!s.ok) throw new Error(J(s)); return id; };
  const projectOf = (pid) => P2('engProjectCreate', { id: pid, store_name: '示範新店', brand: 'mzt', kind: '加盟店', budget: 1000000, owner: { name: '示範加盟主', phone: '0900-000-009' }, plans: ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'], use_tpl: false });
  const mapTo = (pid, unitSite) => { const st = st2(), pr = st.find('eng_projects', pid); pr.unit = unitSite.slice(2); st.save('eng_projects', pr); };
  /** 不變量（歸戶後的鍵）：同店同月最多一張未作廢；一筆費用不在兩張有效對帳單 */
  const inv2 = (label) => {
    const st = st2(), live = st.vis('eng_stmts').filter((s) => s.state !== 'void'), per = {}, seen = {}, bad = [];
    live.forEach((s) => { const k = sb2.engExtSiteKey_(st, s.site_key) + '|' + s.month; per[k] = (per[k] || 0) + 1; s.fee_ids.forEach((fid) => { if (seen[fid]) bad.push('兩張都有 ' + fid); seen[fid] = 1; }); });
    Object.keys(per).forEach((k) => { if (per[k] > 1) bad.push('歸戶後同店同月兩張 ' + k); });
    ok(bad.length === 0, '[不變量·歸戶後] ' + label, bad);
  };
  ok(P2('engSetup').ok && P2('engExtSetup', { feature: 'fee' }).ok && P2('engExtSetup', { feature: 'repair' }).ok, '[3F-S2] （前置）新世界初始化');
  const stores = P2('engExtMe').data.sites.filter((s) => s.kind === 'store').map((s) => s.site);
  const [, , , U1, U2] = stores;
  w2.setToday('2026-12-24');

  // ---- 情境 1（審查員 adv.mjs 第 3 段）：P: 草稿 → 專案對應門市 → 門市新費用 → 再產生／排程再跑 ----
  const pid = 'EP-MJF3P1-0001'; ok(projectOf(pid).ok, '[3F-S2] （前置）新店專案');
  const fNovP = signed2({ site: 'P:' + pid, fee_on: '2026-11-07' });                 // 500
  const fOctP = signed2({ site: 'P:' + pid, fee_on: '2026-10-07', lines: [line('示範工資', 1, 100)] });
  const gOct = P2('engStmtGenerate', { month: '2026-10', site_key: 'P:' + pid });   // 只做這一家：不記「這個月做過」
  const gNov = P2('engStmtGenerate', { month: '2026-11' });
  ok(gOct.ok && gNov.ok && gOct.data.created.length === 1 && gNov.data.created.length === 1 && gNov.data.created[0].siteKey === 'P:' + pid, '[3F-S2] 專案費用簽回 → 產生 → 草稿的鍵是 P:專案', gNov.data);
  const sidNov = gNov.data.created[0].id, sidOct = gOct.data.created[0].id;
  mapTo(pid, U1);
  const fNovU = signed2({ site: U1, fee_on: '2026-11-08', lines: [line('示範工資', 1, 200)] });
  const g2 = P2('engStmtGenerate', { month: '2026-11' });
  ok(g2.ok && g2.data.created.length === 0 && g2.data.refreshed.length === 1 && g2.data.refreshed[0].id === sidNov && g2.data.refreshed[0].added === 1 && g2.data.refreshed[0].siteKey === U1 && g2.data.refreshed[0].total === 700, '[3F-S2] 專案對應門市後再產生 → 不開新單、補進同一張草稿（總額 700）', g2.data);
  const novLive = P2('engStmtList', { month: '2026-11' }).data.rows;
  eq(novLive.map((r) => [r.id, r.siteKey, r.state, r.total, r.feeN]), [[sidNov, U1, 'draft', 700, 2]], '[3F-S2] 11 月只有一張有效單；歸戶鍵已更新成門市；2 筆、700 元');
  ok(row2('eng_stmts', sidNov).site_key === U1 && J(row2('eng_stmts', sidNov).fee_ids) === J([fNovP, fNovU]), '[3F-S2] 草稿存下來的 site_key 是 U:門市、fee_ids 兩筆');
  // 按「重新整理」（只做這一家，用舊鍵或新鍵都一樣）動到的就是那一張
  const fNovU2 = signed2({ site: U1, fee_on: '2026-11-09', lines: [line('示範工資', 1, 50)] });
  const gOld = P2('engStmtGenerate', { month: '2026-11', site_key: 'P:' + pid });
  ok(gOld.ok && gOld.data.created.length === 0 && gOld.data.refreshed.length === 1 && gOld.data.refreshed[0].id === sidNov && gOld.data.refreshed[0].total === 750, '[3F-S2] 用專案鍵按重新整理 → 動到的就是那一張（750）', gOld.data);
  // 排程：10 月那張（P: 鍵）還是草稿；之後對應完成才簽回的門市費用，由排程補進同一張
  const fOctU = signed2({ site: U1, fee_on: '2026-10-09', lines: [line('示範工資', 1, 30)] });
  const job = sb2.engFeeMonthJob_('2026-11-03');
  ok(job.ok && job.data.month === '2026-10' && job.data.created.length === 0 && job.data.refreshed.length === 1 && job.data.refreshed[0].id === sidOct && job.data.refreshed[0].total === 130, '[3F-S2] 排程跑 10 月 → 不開新單、補進同一張（130）', job);
  ok(sb2.engFeeMonthJob_('2026-11-03').data.skipped === 'done', '[3F-S2] 排程同月第二次 → skipped done');
  eq(P2('engStmtList', { month: '2026-10' }).data.rows.map((r) => [r.id, r.siteKey, r.total]), [[sidOct, U1, 130]], '[3F-S2] 10 月也只有一張，歸戶鍵更新');
  inv2('情境 1 之後');
  // 已作廢的單不動：作廢 10 月那張後，舊 P: 鍵的作廢單、新的草稿版次接續
  const v = P2('engStmtVoid', { id: sidOct, ver: row2('eng_stmts', sidOct).ver, reason: '示範：重開' });
  const gRe = P2('engStmtGenerate', { month: '2026-10', site_key: U1 });
  ok(v.ok && gRe.ok && gRe.data.created.length === 1 && gRe.data.created[0].rev === 2 && gRe.data.created[0].replaces === sidOct, '[3F-S2] 作廢後重開 → 版次 2、接續作廢的那張（同店歸戶後比對）', gRe.data);
  inv2('作廢重開之後');

  // ---- 情境 2：舊鍵的單已確認 → 同店同月不可再開第二張、已確認單逐欄不變；新費用留到下一張 ----
  const pid2 = 'EP-MJF3P2-0001'; ok(projectOf(pid2).ok, '[3F-S2] （前置）第二個新店專案');
  const fOld = signed2({ site: 'P:' + pid2, fee_on: '2026-11-07', lines: [line('示範工資', 1, 400)] });
  const gA = P2('engStmtGenerate', { month: '2026-11', site_key: 'P:' + pid2 });
  const sidC = gA.data.created[0].id;
  ok(P2('engStmtConfirm', { id: sidC, ver: row2('eng_stmts', sidC).ver, req_id: 'rq-f3-c' }).ok, '[3F-S2] （前置）舊鍵的 11 月單已確認');
  const lockedBefore = J(row2('eng_stmts', sidC));
  mapTo(pid2, U2);
  const fNew = signed2({ site: U2, fee_on: '2026-11-12', lines: [line('示範工資', 1, 90)] });
  const gB = P2('engStmtGenerate', { month: '2026-11' });
  ok(gB.ok && gB.data.created.filter((x) => x.siteKey === U2).length === 0 && gB.data.refreshed.filter((x) => x.siteKey === U2).length === 0 && gB.data.skipped.some((x) => x.siteKey === U2 && x.reason === 'locked'), '[3F-S2] 舊單已確認 → 同店同月不開第二張（skipped locked）', gB.data);
  ok(J(row2('eng_stmts', sidC)) === lockedBefore, '[3F-S2] 已確認的那張逐欄不變（含 site_key 仍是 P:、ver、更新時間）');
  ok(row2('eng_fees', fNew).state === 'signed' && row2('eng_fees', fNew).stmt_id === '', '[3F-S2] 新簽回的費用留著（還沒列入任何單）');
  const jobB = sb2.engFeeMonthJob_('2026-12-02');   // 11 月已做過 → done
  ok(jobB.ok && jobB.data.skipped === 'done', '[3F-S2] 排程：11 月已記做過 → 不重做');
  inv2('情境 2（鎖住）之後');
  // S4：已簽回沒列入 → 首頁 info 提醒（11 月已做過，所以算）
  const al = P2('engExtAlerts').data.fee;
  const inf0 = al.items.filter((i) => i.level === 'info');
  // 開放前修正 F8：這筆（fNew）是因為該店 11 月的單已確認、要等下個月才會自動列入 → 不算「漏掉」，不進這則提醒（原本這裡斷言有 1 筆 info）
  ok(inf0.length === 0, '[F8] 該店當月單已確認、新簽回的費用要等下個月 → 不進「還沒列入」提醒', al);
  // 另一家店（沒有已確認的單）11 月已產生過、之後才簽回一筆 11 月的費用 → 才是真的漏掉：info 提醒、點了到對帳單清單（2026-11）
  const fStray = signed2({ site: U1, fee_on: '2026-11-20', lines: [line('示範工資', 1, 70)] });
  const al1 = P2('engExtAlerts').data.fee;
  const inf = al1.items.filter((i) => i.level === 'info');
  ok(inf.length === 1 && inf[0].text === '有 1 筆已簽回的費用還沒列入對帳單' && inf[0].view === 'stmts' && inf[0].params.month === '2026-11' && inf[0].sub === '到對帳單清單按「產生」才會列入・最早是 2026 年 11 月的', '[3F-S4][F8] 有 1 筆已簽回沒列入（沒有已確認的單）→ info 提醒（副句年份寫全：2026 年 11 月）、點了到對帳單清單（2026-11）', al1);
  ok(al1.badge === al1.items.filter((i) => i.level !== 'info').length && al1.items[al1.items.length - 1].level === 'info', '[3F-S4] info 不算 badge、排最後', al1);
  void fStray;
  // 下個月（今天 2027-01-05）：產生 12 月 → 11/12 那筆被收進 12 月那張（新簽回的費用留到下一張）
  w2.setToday('2027-01-05');
  const gD = P2('engStmtGenerate', { month: '2026-12' });
  ok(gD.ok && gD.data.created.some((x) => x.siteKey === U2 && x.feeN === 1 && x.total === 90), '[3F-S2] 下個月的單收進留著的費用（90 元）', gD.data);
  eq(row2('eng_fees', fNew).state, 'signed', '[3F-S2] 費用仍在草稿單裡（已簽回、尚未確認）');
  const al2 = P2('engExtAlerts').data.fee;
  ok(al2.items.every((i) => i.level !== 'info'), '[3F-S4] 都列入單之後 info 提醒消失', al2);
  inv2('下個月之後');
  void fOld; void fOctU; void fOctP;
}

// ════════════════════════════════════════════════════════════════════
// 18. 3F-S4：提醒的判斷（純函式）— 上個月那份還沒做過就不提醒（不是漏，是還沒到）
// ════════════════════════════════════════════════════════════════════
{
  const a = sb.engFeeAlertItems_({ unlisted: [{ month: '2026-11' }, { month: '2026-10' }, { month: '2026-11' }] }, '2026-12-24');
  eq(a.items.map((i) => [i.level, i.text, i.view, i.params]), [['info', '有 3 筆已簽回的費用還沒列入對帳單', 'stmts', { month: '2026-10' }]], '[3F-S4] 3 筆（跨兩個月）→ 一則 info，點了到最早那個月');
  eq(a.badge, 0, '[3F-S4] 只有 info → badge 0（不算紅字）');
  const b = sb.engFeeAlertItems_({ drafts: [{ month: '2026-11' }], unlisted: [{ month: '2026-11' }] }, '2026-12-24');
  eq(b.items.map((i) => i.level), ['error', 'info'], '[3F-S4] 有 error 時 info 排最後');
  eq(sb.engFeeAlertItems_({ unlisted: [] }, '2026-12-24'), { badge: 0, items: [] }, '[3F-S4] 沒有 → 空');
}

// ════════════════════════════════════════════════════════════════════
// 19. 開放前修正 F7：同店同月歸戶後有多張草稿 → 留最早建立的當主單、費用全併進去、其餘草稿作廢（原因「已併入 主單編號」）；已確認／已付的單完全不動
//     每個情境各開一個全新的世界；產生（按鈕）與排程（engFeeMonthJob_）都測
// ════════════════════════════════════════════════════════════════════
{
  const mkWorld = (tag) => {
    const w3 = buildWorld(), sb3 = w3.sb;
    const P3 = (a, p) => w3.post(a, p || {}, w3.admin);
    const row3 = (t, id) => sb3.engStore_().all(t).find((o) => o.id === id);
    let n3 = 0; const ID3 = (pre) => { n3++; return pre + '-MJF7' + String(n3).padStart(2, '0') + '-' + String(n3).padStart(4, '0'); };
    let f3 = 0;
    const up3 = () => { f3++; const hex = crypto.createHash('sha256').update('f7' + tag + f3).digest('hex'); const actor = sb3.engEnter_(w3.admin, 'edit').actor;
      const r = sb3.engFileRegister_(actor, { kind: 'doc', mime: 'application/pdf', bytes: 3000 + f3, sha256: hex, name: 'x' }); sb3.engFileCommit_(r.id, { bytes: 3000 + f3, sha256: hex }); return r.id; };
    const signed3 = (o) => { const id = ID3('EF'); const r = P3('engFeeSave', Object.assign({ id, title: '示範費用', fee_on: '2026-11-07', lines: [line('示範工資', 1, 500)] }, o)); if (!r.ok) throw new Error(J(r));
      const s = P3('engFeeSign', { id, ver: row3('eng_fees', id).ver, req_id: 'rs-' + id, signed_on: '2026-11-25', files: [up3()] }); if (!s.ok) throw new Error(J(s)); return id; };
    const proj3 = (pid) => { const r = P3('engProjectCreate', { id: pid, store_name: '示範新店', brand: 'mzt', kind: '加盟店', budget: 1000000, owner: { name: '示範加盟主', phone: '0900-000-009' }, plans: ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'], use_tpl: false }); if (!r.ok) throw new Error(J(r)); };
    const map3 = (pid, unitSite) => { const st = sb3.engStore_(), pr = st.find('eng_projects', pid); pr.unit = unitSite.slice(2); st.save('eng_projects', pr); };
    const gen3 = (month, site) => P3('engStmtGenerate', site ? { month, site_key: site } : { month });
    const tick = () => { w3.clock.ms += 60000; };
    P3('engSetup'); P3('engExtSetup', { feature: 'fee' }); P3('engExtSetup', { feature: 'repair' });
    const stores = P3('engExtMe').data.sites.filter((s) => s.kind === 'store').map((s) => s.site);
    w3.setToday('2026-12-24');
    /** 有效單的不變量：同店（歸戶後）同月一張、一筆費用只在一張有效單、各張合計＝費用相加；回問題清單 */
    const inv3 = () => {
      const st = sb3.engStore_(), live = st.vis('eng_stmts').filter((s) => s.state !== 'void'), fees = st.vis('eng_fees'), per = {}, seen = {}, bad = [];
      live.forEach((s) => {
        const k = sb3.engExtSiteKey_(st, s.site_key) + '|' + s.month; per[k] = (per[k] || 0) + 1;
        let sum = 0; s.fee_ids.forEach((fid) => { if (seen[fid]) bad.push('兩張都有 ' + fid); seen[fid] = s.id; const f = fees.find((x) => x.id === fid); if (!f || f.stmt_id !== s.id) bad.push('費用 ' + fid + ' 沒指回 ' + s.id); sum += f ? f.total : 0; });
        if (sum !== s.total) bad.push('合計不符 ' + s.id);
      });
      Object.keys(per).forEach((k) => { if (per[k] > 1) bad.push('同店同月 ' + per[k] + ' 張 ' + k); });
      fees.filter((f) => f.stmt_id).forEach((f) => { const s = live.find((x) => x.id === f.stmt_id); if (!s) bad.push('費用 ' + f.id + ' 指向的單不是有效單'); });
      return bad;
    };
    return { w3, sb3, P3, row3, signed3, proj3, map3, gen3, tick, stores, inv3 };
  };

  // ---- 兩張草稿：門市 U1 先有一張（最早建立）、專案 P: 也有一張，專案對應到 U1 之後 U1 又簽回新費用 ----
  {
    const W = mkWorld('a'), U1 = W.stores[3];
    ok(true, '[F7] 情境 a 前置：世界就緒');
    W.proj3('EP-MJF7PA-0001');
    W.signed3({ site: U1, fee_on: '2026-11-05', lines: [line('示範工資', 1, 1000)] });
    const gU = W.gen3('2026-11', U1); W.tick();
    W.signed3({ site: 'P:EP-MJF7PA-0001', fee_on: '2026-11-06', lines: [line('示範工資', 1, 2000)] });
    const gP = W.gen3('2026-11', 'P:EP-MJF7PA-0001'); W.tick();
    const sU = gU.data.created[0].id, sP = gP.data.created[0].id;
    ok(gU.ok && gP.ok && sU !== sP, '[F7-a] 前置：門市一張草稿（1000）、專案一張草稿（2000）', [gU.data, gP.data]);
    W.map3('EP-MJF7PA-0001', U1);
    ok(W.inv3().length >= 1, '[F7-a] 對應門市之後、還沒再產生：歸戶後同店同月有 2 張草稿（現況的問題）', W.inv3());
    const fNew = W.signed3({ site: U1, fee_on: '2026-11-08', lines: [line('示範工資', 1, 8000)] });
    const g = W.gen3('2026-11');
    ok(g.ok && g.data.created.length === 0 && g.data.refreshed.length === 1 && g.data.refreshed[0].id === sU && g.data.refreshed[0].added === 1 && g.data.refreshed[0].total === 11000 && g.data.refreshed[0].feeN === 3, '[F7-a] 產生：主單＝最早建立的那張（門市那張）、補進 1 筆新的、合計 11000、3 筆', g.data);
    ok(g.data.merged.length === 1 && g.data.merged[0].id === sP && g.data.merged[0].into === sU && g.data.merged[0].moved === 1, '[F7-a] 回傳 merged：專案那張併進門市那張（搬 1 筆）', g.data.merged);
    ok(W.row3('eng_stmts', sP).state === 'void' && W.row3('eng_stmts', sP).void_reason === '已併入 ' + sU, '[F7-a] 被併的草稿作廢、原因＝「已併入 ' + sU + '」', W.row3('eng_stmts', sP));
    ok(W.row3('eng_stmts', sU).state === 'draft' && W.row3('eng_stmts', sU).rev === 1 && W.row3('eng_stmts', sU).site_key === U1 && W.row3('eng_stmts', sU).total === 11000, '[F7-a] 主單仍是草稿、版次不變、歸戶鍵＝門市、合計 11000');
    eq(W.row3('eng_stmts', sU).fee_ids.slice().sort(), W.sb3.engStore_().vis('eng_fees').filter((f) => f.stmt_id === sU).map((f) => f.id).sort(), '[F7-a] 主單 fee_ids＝所有指向它的費用（不重複不遺漏）');
    ok(W.row3('eng_fees', fNew).stmt_id === sU, '[F7-a] 新費用也在主單');
    eq(W.inv3(), [], '[F7-a] 不變量：同店同月只剩一張有效單、費用不重複、合計相符');
    ok(W.sb3.engStore_().all('eng_log').some((l) => l.target_id === sP && /已併入/.test(l.note || l.detail || J(l))), '[F7-a] 操作紀錄寫了作廢與原因');
    // 冪等：再按一次什麼都不變
    const s0 = J([W.sb3.engStore_().all('eng_stmts'), W.sb3.engStore_().all('eng_fees')]);
    const g2 = W.gen3('2026-11');
    ok(g2.ok && g2.data.created.length === 0 && g2.data.refreshed.length === 0 && g2.data.merged.length === 0 && g2.data.skipped.length === 0 && J([W.sb3.engStore_().all('eng_stmts'), W.sb3.engStore_().all('eng_fees')]) === s0, '[F7-a] 重跑冪等：不開、不補、不併、資料列逐欄不變', g2.data);
    // 版次規則照既有：作廢主單後重新產生，版次＝1＋同店同月所有版本（含作廢）最大的 rev
    const vv = W.P3('engStmtVoid', { id: sU, ver: W.row3('eng_stmts', sU).ver, reason: '示範：重開' });
    const g3 = W.gen3('2026-11', U1);
    ok(vv.ok && g3.ok && g3.data.created.length === 1 && g3.data.created[0].rev === 2 && g3.data.created[0].total === 11000 && g3.data.created[0].replaces === sU, '[F7-a] 版次規則照舊：作廢主單後重開 rev 2、費用全收回（11000）', g3.data);
    eq(W.inv3(), [], '[F7-a] 重開之後不變量仍成立');
  }

  // ---- 三張草稿：門市 + 兩個專案都對應到同一家門市；只做這一家（site_key）也會併 ----
  {
    const W = mkWorld('b'), U1 = W.stores[4];
    W.proj3('EP-MJF7PB-0001'); W.proj3('EP-MJF7PB-0002');
    W.signed3({ site: U1, fee_on: '2026-11-05', lines: [line('示範工資', 1, 1000)] });
    const g1 = W.gen3('2026-11', U1); W.tick();
    W.signed3({ site: 'P:EP-MJF7PB-0001', fee_on: '2026-11-06', lines: [line('示範工資', 1, 2000)] });
    const g2 = W.gen3('2026-11', 'P:EP-MJF7PB-0001'); W.tick();
    W.signed3({ site: 'P:EP-MJF7PB-0002', fee_on: '2026-11-07', lines: [line('示範工資', 1, 4000)] });
    const g3 = W.gen3('2026-11', 'P:EP-MJF7PB-0002');
    const sids = [g1, g2, g3].map((g) => g.data.created[0].id);
    W.map3('EP-MJF7PB-0001', U1); W.map3('EP-MJF7PB-0002', U1);
    ok(W.inv3().length >= 1, '[F7-b] 前置：對應之後有 3 張草稿並存', W.inv3());
    const g = W.gen3('2026-11', U1);   // 沒有任何新費用，只做這一家：照樣併
    ok(g.ok && g.data.created.length === 0 && g.data.refreshed.length === 0 && g.data.merged.length === 2 && g.data.merged.every((m) => m.into === sids[0] && m.total === 7000 && m.feeN === 3), '[F7-b] 三張併成一張（主單＝最早建立的、合計 7000、3 筆）；沒有新費用也會併', g.data);
    eq(['draft', 'void', 'void'], sids.map((id) => W.row3('eng_stmts', id).state), '[F7-b] 只剩最早的一張有效');
    ok(sids.slice(1).every((id) => W.row3('eng_stmts', id).void_reason === '已併入 ' + sids[0]), '[F7-b] 兩張被併的作廢原因都寫主單編號');
    eq(W.inv3(), [], '[F7-b] 不變量成立（合計＝1000＋2000＋4000）');
    const gAgain = W.gen3('2026-11');
    ok(gAgain.ok && gAgain.data.merged.length === 0 && gAgain.data.refreshed.length === 0 && gAgain.data.created.length === 0, '[F7-b] 重跑冪等', gAgain.data);
  }

  // ---- 其中一張已確認：完全不動（草稿也不併）；新費用等下個月 ----
  {
    const W = mkWorld('c'), U1 = W.stores[3];
    W.proj3('EP-MJF7PC-0001'); W.proj3('EP-MJF7PC-0002');
    W.signed3({ site: 'P:EP-MJF7PC-0001', fee_on: '2026-11-06', lines: [line('示範工資', 1, 2000)] });
    const g1 = W.gen3('2026-11', 'P:EP-MJF7PC-0001'); W.tick();
    const sLocked = g1.data.created[0].id;
    ok(W.P3('engStmtConfirm', { id: sLocked, ver: W.row3('eng_stmts', sLocked).ver, req_id: 'rq-f7c' }).ok, '[F7-c] 前置：專案 1 的單已確認');
    W.signed3({ site: U1, fee_on: '2026-11-05', lines: [line('示範工資', 1, 1000)] });
    const g2 = W.gen3('2026-11', U1); W.tick();
    W.signed3({ site: 'P:EP-MJF7PC-0002', fee_on: '2026-11-07', lines: [line('示範工資', 1, 4000)] });
    const g3 = W.gen3('2026-11', 'P:EP-MJF7PC-0002');
    const sD1 = g2.data.created[0].id, sD2 = g3.data.created[0].id;
    W.map3('EP-MJF7PC-0001', U1); W.map3('EP-MJF7PC-0002', U1);
    const fNew = W.signed3({ site: U1, fee_on: '2026-11-08', lines: [line('示範工資', 1, 8000)] });
    const before = J(['eng_stmts', 'eng_fees'].map((t) => W.sb3.engStore_().all(t).filter((o) => o.id !== fNew)));
    const lockedBefore = J(W.row3('eng_stmts', sLocked));
    const g = W.gen3('2026-11');
    ok(g.ok && g.data.created.length === 0 && g.data.refreshed.length === 0 && g.data.merged.length === 0 && g.data.skipped.some((x) => x.siteKey === U1 && x.reason === 'locked'), '[F7-c] 有已確認的單 → 不併、不補、不開新單；新費用 skipped locked（等下個月）', g.data);
    ok(J(W.row3('eng_stmts', sLocked)) === lockedBefore, '[F7-c] 已確認的單逐欄不變（深比對）');
    ok(W.row3('eng_stmts', sD1).state === 'draft' && W.row3('eng_stmts', sD2).state === 'draft', '[F7-c] 兩張草稿都沒被作廢');
    ok(J(['eng_stmts', 'eng_fees'].map((t) => W.sb3.engStore_().all(t).filter((o) => o.id !== fNew))) === before && W.row3('eng_fees', fNew).stmt_id === '', '[F7-c] 其餘單與費用逐欄不變、新費用沒被收');
    // 已付款的單也一樣
    ok(W.P3('engStmtPay', { id: sLocked, ver: W.row3('eng_stmts', sLocked).ver, paid: true }).ok, '[F7-c] 前置：登錄已付款');
    const paidBefore = J(W.row3('eng_stmts', sLocked)), draftsBefore = J([W.row3('eng_stmts', sD1), W.row3('eng_stmts', sD2)]);
    const g2b = W.gen3('2026-11');
    ok(g2b.ok && g2b.data.merged.length === 0 && J(W.row3('eng_stmts', sLocked)) === paidBefore && J([W.row3('eng_stmts', sD1), W.row3('eng_stmts', sD2)]) === draftsBefore, '[F7-c] 已付款的單：同樣完全不動、草稿不併', g2b.data);
  }

  // ---- 排程路徑：engFeeMonthJob_ 也要併；第二次跑 skipped done ----
  {
    const W = mkWorld('d'), U1 = W.stores[3];
    W.proj3('EP-MJF7PD-0001');
    W.signed3({ site: U1, fee_on: '2026-11-05', lines: [line('示範工資', 1, 1000)] });
    const g1 = W.gen3('2026-11', U1); W.tick();
    W.signed3({ site: 'P:EP-MJF7PD-0001', fee_on: '2026-11-06', lines: [line('示範工資', 1, 2000)] });
    const g2 = W.gen3('2026-11', 'P:EP-MJF7PD-0001');
    const s1 = g1.data.created[0].id, s2 = g2.data.created[0].id;
    W.map3('EP-MJF7PD-0001', U1);
    W.signed3({ site: U1, fee_on: '2026-11-09', lines: [line('示範工資', 1, 300)] });
    const job = W.sb3.engFeeMonthJob_('2026-12-02');
    ok(job.ok && job.data.month === '2026-11' && job.data.merged.length === 1 && job.data.merged[0].id === s2 && job.data.merged[0].into === s1 && job.data.refreshed.length === 1 && job.data.refreshed[0].total === 3300, '[F7-d] 排程：併進最早那張（合計 3300）', job.data);
    ok(W.row3('eng_stmts', s2).state === 'void' && W.row3('eng_stmts', s2).void_reason === '已併入 ' + s1, '[F7-d] 排程併掉的草稿作廢、原因寫主單編號');
    eq(W.inv3(), [], '[F7-d] 不變量成立');
    ok(W.sb3.engFeeMonthJob_('2026-12-02').data.skipped === 'done', '[F7-d] 排程第二次 → skipped done（冪等）');
  }
}

// ════════════════════════════════════════════════════════════════════
// 20. 開放前修正 F8：副句年份寫全；因當月單已確認而「等下個月」的費用不進「還沒列入」提醒（情境見第 17 節）
// ════════════════════════════════════════════════════════════════════
{
  const a = sb.engFeeAlertItems_({ unlisted: [{ month: '2027-01' }] }, '2027-02-20');
  eq(a.items[0].sub, '到對帳單清單按「產生」才會列入・最早是 2027 年 1 月的', '[F8] 副句：最早是 2027 年 1 月的（年份照資料，與其他地方的寫法一致）');
  eq(sb.engFeeAlertItems_({ unlisted: [{ month: '2026-12' }] }, '2027-02-20').items[0].sub, '到對帳單清單按「產生」才會列入・最早是 2026 年 12 月的', '[F8] 去年的月份也寫年份');
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
