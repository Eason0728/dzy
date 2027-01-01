// node test/apv-dup-types.mock.test.mjs —— 同一個 client_id、內容不同：單位請款、人事異動、差旅餐費（開關 APV_DUP_CHECK_TYPES；docs/approvals/adv-cost-unit.md 第 10 節）
// 走 doPost（.gs 進 vm＋假試算表）。差旅明細用前端真的 travel-state.js 組 body。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshApp, peopleWith, J, counter, post, rowsOf, formRow, tp } from './fixtures/apv-adv-harness.mjs';

const st = await import('../modules/approvals/travel-state.js');
const { ok, done } = counter();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = '13d53483';   // 改版前的 main（開關沒開時要跟它回一模一樣的東西）

// ── 共用 ─────────────────────────────────────────────
let seq = 0;
let shaSeq = 0;
const SHA = (tag) => crypto.createHash('sha256').update('photo:' + tag).digest('hex');
const newCid = () => `client-dup-${++seq}-x`;
function up(app, emp, kind, tag) {
  const r = app.sb.apvFileRegister_(emp, { kind: kind || 'receipt', bytes: 1000, sha256: SHA(tag || `u${++shaSeq}`) });
  if (!r.ok || !app.sb.apvFileCommit_(r.id).ok) throw new Error('upload 失敗 ' + J(r));
  return r.id;
}
const clone = (x) => JSON.parse(J(x));
function make(on, o = {}) {
  const app = freshApp(Object.assign({ v2: '1', travel: '1', people: peopleWith({}, []) }, o));
  app.props.APV_TRAVEL_STAY_ON = '1';
  if (on !== undefined) app.props.APV_DUP_CHECK_TYPES = on;
  return app;
}
const ALL = 'unitpay,personnel,travel';
const SHEETS = ['apv_forms', 'apv_events', 'apv_files', 'apv_revisions', 'apv_trip_snap', 'apv_geo'];
const snapshot = (app) => J(SHEETS.map((n) => (app.sheets[n] ? app.sheets[n]._data : [])));
const submit = (app, who, p) => post(app, who, 'apvSubmit', p);

// ── 三種單的送件內容 ──────────────────────────────────
const unitBody = (o) => Object.assign({ pay_date: '2026-12-25', category: 'repair', amount: 8600, desc: '測試維修', vendor_name: '範例 冷凍行' }, o || {});
function unit(app, o = {}) {
  const who = o.who || 'DZY902';
  return { who, p: { client_id: newCid(), type: 'unitpay', body: unitBody(o.body), files: [up(app, who, 'receipt', o.tag)] } };
}
const personBody = (kind, o) => Object.assign(kind === 'leave'
  ? { kind, effective: '2026-12-31', from: { unit: '光復店', title: '正職' }, to: {}, reason: '測試原因' }
  : kind === 'transfer'
    ? { kind, effective: '2026-12-31', from: { unit: '光復店', title: '正職', pay: 30000 }, to: { unit: 'mala-hq', title: '專員' }, reason: '測試原因' }
    : { kind, effective: '2026-12-31', from: { unit: '光復店', title: '正職', pay: 30000 }, to: { pay: 32000 }, reason: '測試原因' }, o || {});
/** 本人離職（簽名檔每次重傳） */
function selfLeave(app, who = 'DZY901') {
  const sign = up(app, who, 'sign');
  return { who, p: { client_id: newCid(), type: 'personnel', body: personBody('leave', { sign_file: sign }), files: [] } };
}
function hrSend(app, kind, subject = 'DZY901', body) {
  return { who: 'DZY911', p: { client_id: newCid(), type: 'personnel', subject, body: personBody(kind, body), files: [] } };
}
function paperLeave(app, tag) {
  const paper = up(app, 'DZY911', 'receipt', tag);
  return { who: 'DZY911', paper, p: { client_id: newCid(), type: 'personnel', subject: 'DZY927', body: personBody('leave', { paper_files: [paper] }), files: [paper] } };
}

const DAYS = ['2026-12-09', '2026-12-10', '2026-12-11'];
function seedTrips(app, who) {
  const iso = new Date(app.now - 60000).toISOString();
  const r = app.sb.apvTravelSnapPut_(who, DAYS.map((date) => ({ date, state: 'none', fetched_at: iso, fresh_at: iso, rows: [] })));
  if (!r.ok) throw new Error('snap ' + J(r));
}
function geo(app, who, it, meters, status) {
  const from = st.endpointBody(it.from), to = st.endpointBody(it.to);
  const r = app.sb.apvTravelGeoPut_(who, { at: new Date(app.now).toISOString(), from_text: from.text || '', to_text: to.text || '', from_key: app.sb.apvTravelPlaceKey_(from), to_key: app.sb.apvTravelPlaceKey_(to),
    from_label: '地圖起點', to_label: '地圖終點', meters: status === 'ok' ? meters : '', status, err: status === 'ok' ? '' : 'test' }, []);
  if (!r.ok) throw new Error('geo ' + J(r));
  return { id: r.id, state: status === 'ok' ? 'ok' : 'fail', key: st.geoKey(it) };
}
/** 用前端真的元件組一張差旅單。spec 每筆：{k:'drive'|'manual'|'tra'|'hsr'|'bus'|'taxi'|'metro'|'park'|'stay', date, …} */
function travel(app, specs, o = {}) {
  const who = o.who || 'DZY901';
  seedTrips(app, who);
  const S = st.newState(DAYS[2]);
  S.date_from = DAYS[0]; S.date_to = DAYS[2]; S.desc = o.desc || '測試出差';
  specs.forEach((x, i) => {
    const date = x.date || DAYS[i % 2];
    if (x.k === 'drive' || x.k === 'manual') {
      const it = st.newItem('transit', date);
      it.from = { mode: 'text', text: x.from || `新竹市某路 ${i + 1} 號`, lm: '', lmName: '' };
      it.to = { mode: 'text', text: x.to || `台中市某路 ${i + 2} 號`, lm: '', lmName: '' };
      it.round = x.round !== false; it.note = x.note || `備註${i}`;
      it.geo = geo(app, who, it, x.meters || 40000 + i * 100, x.k === 'drive' ? 'ok' : 'not_found');
      if (x.k === 'manual') it.manual = x.manual || '33.5';
      S.items.push(it);
    } else if (x.k === 'park') {
      const it = st.newItem('park', date);
      it.paid = String(x.paid || 120); it.file = up(app, who, 'receipt', x.tag); it.note = x.note === undefined ? `停車${i}` : x.note;
      S.items.push(it);
    } else if (x.k === 'stay') {
      const it = st.newItem('stay', DAYS[0]);
      it.nights = String(x.nights || 1); it.paid = String(x.paid || 1500); it.reason = x.reason || '已向主管提報'; it.file = up(app, who, 'receipt', x.tag);
      S.items.push(it);
    } else {
      const it = st.newItem('transit', date);
      it.tmode = x.k; it.st_from = x.st_from || '1210'; it.st_to = x.st_to || '3300'; it.paid = String(x.paid || 100);
      it.file = up(app, who, 'receipt', x.tag); it.note = x.note === undefined ? `車資${i}` : x.note;
      S.items.push(it);
    }
  });
  return { who, S, p: { client_id: newCid(), type: 'travel', body: st.buildBody(S), files: st.filesOf(S) } };
}
const FIVE = [{ k: 'drive' }, { k: 'manual' }, { k: 'tra' }, { k: 'park' }, { k: 'metro' }];

/** 送第一次（要成功），回 {id, f} */
function first(app, f) {
  const r = submit(app, f.who, f.p);
  if (!r.ok) throw new Error('首次送件失敗 ' + J(r));
  return { id: r.data.id, f };
}
/** 同一個 client_id 改過內容再送 */
function edited(sent, change) {
  const p = clone(sent.f.p);
  if (change) change(p);
  return p;
}
const again = (app, sent, change) => submit(app, sent.f.who, edited(sent, change));
function same(app, sent, label, change) {
  const p = edited(sent, change);   // 先改（可能會上傳新照片），再記表內容
  const before = snapshot(app);
  const r = submit(app, sent.f.who, p);
  ok(r.ok && r.data.id === sent.id && snapshot(app) === before, label, r);
}
function differ(app, sent, label, change) {
  const p = edited(sent, change);
  const before = snapshot(app);
  const r = submit(app, sent.f.who, p);
  const f = formRow(app, sent.id);
  ok(!r.ok && r.error === 'duplicate_mismatch' && r.id === sent.id && r.status === f.status && r.message.includes(sent.id) && snapshot(app) === before, label, r);
}

// ===== 1. 開關沒設：三種單內容不同仍回原單，回應只有 id／status／route（單位請款另有 charge_unit）=====
for (const value of [undefined, '', '  ', 'advance,purchase,expense']) {
  const app = make(value);
  const u = first(app, unit(app)), h = first(app, hrSend(app, 'raise')), t = first(app, travel(app, FIVE));
  for (const [name, sent, change] of [['單位請款', u, (p) => { p.body.amount = 1; }], ['人事異動', h, (p) => { p.body.to.pay = 99999; }], ['差旅', t, (p) => { p.body.desc = '改過'; }]]) {
    const before = snapshot(app);
    const r = again(app, sent, change);
    ok(r.ok && r.data.id === sent.id && J(Object.keys(r).sort()) === J(['data', 'ok']) && J(Object.keys(r.data).sort()) === J((name === '單位請款' ? ['charge_unit'] : []).concat(['id', 'route', 'status'])) && (name !== '單位請款' || r.data.charge_unit.unit === formRow(app, sent.id).unit) && snapshot(app) === before,
      `開關＝${J(value)}：${name}改了內容仍回原單（回應欄位與改版前相同、不寫任何表）`, r);
  }
}

// ===== 1b. 開關沒設：跟改版前的 .gs 同一組輸入、回應逐位元組相同 =====
{
  let baseDir = null;
  try {
    const files = execFileSync('git', ['ls-tree', '--name-only', BASE, 'apps-script/platform/'], { cwd: path.join(HERE, '..'), encoding: 'utf8' }).trim().split('\n');
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dzy-base-gs-'));
    files.filter((f) => f.endsWith('.gs')).forEach((f) => fs.writeFileSync(path.join(baseDir, path.basename(f)), execFileSync('git', ['show', `${BASE}:${f}`], { cwd: path.join(HERE, '..'), maxBuffer: 32 * 1024 * 1024 })));
  } catch (e) { baseDir = null; }
  if (!baseDir) console.log(`（略過與 ${BASE} 對照：這個副本沒有那個版本）`);
  else {
    const run = (dir) => {
      seq = 9000; shaSeq = 9000;
      const app = make(undefined, dir ? { dir } : {});
      const out = [];
      // 單位請款的回應 2027-01-02 起多 charge_unit（實際歸屬單位；unitpay-cost-unit.md 第 4.2 節）：先驗值再拿掉，其餘照舊逐位元組比
      const push = (r) => {
        const d = r.data, isU = !!d && rowsOf(app, 'apv_forms').some((x) => x.id === d.id && x.type === 'unitpay');
        if (!dir && isU) { if (!d.charge_unit || d.charge_unit.unit !== formRow(app, d.id).unit) throw new Error('charge_unit 不對 ' + J(r)); delete d.charge_unit; }
        out.push(r);
      };
      const forms = [unit(app), hrSend(app, 'raise'), hrSend(app, 'transfer', 'DZY922'), selfLeave(app, 'DZY922'), paperLeave(app), travel(app, FIVE)];
      const adv = { who: 'DZY902', p: { client_id: newCid(), type: 'advance', body: { spend_date: '2026-12-10', category: 'supplies', amount: 500, desc: '文具' }, files: [up(app, 'DZY902')] } };
      forms.push(adv);
      forms.forEach((f) => {
        push(submit(app, f.who, f.p));
        push(submit(app, f.who, f.p));
        const c = clone(f.p); c.body.desc = '改過'; c.body.reason = '改過'; if (c.body.amount) c.body.amount += 1;
        push(submit(app, f.who, c));
        push(submit(app, f.who, Object.assign(clone(f.p), { files: [] })));
      });
      push(submit(app, 'DZY902', Object.assign(clone(forms[0].p), { type: 'advance' })));
      // 檔號每次隨機：照出現順序換成流水號
      const ids = new Map();
      return J([out, rowsOf(app, 'apv_forms').length]).replace(/F[0-9A-Za-z-]{10,}/g, (m) => { if (!ids.has(m)) ids.set(m, `file${ids.size}`); return ids.get(m); });
    };
    const now = run(null), was = run(baseDir);
    ok(now === was && now.includes('duplicate_mismatch') && now.includes('APV-'), `開關沒設：同一組 29 次送件，回應與 ${BASE} 逐位元組相同（含個人代墊的衝突回應）`, [now.slice(0, 600), was.slice(0, 600)]);
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
}

// ===== 2. 只開 unitpay：人事、差旅不受影響 =====
{
  const app = make('unitpay');
  const u = first(app, unit(app)), h = first(app, hrSend(app, 'raise')), t = first(app, travel(app, FIVE));
  differ(app, u, '只開 unitpay：單位請款改金額 → 擋下', (p) => { p.body.amount = 1; });
  same(app, h, '只開 unitpay：人事異動改內容仍回原單', (p) => { p.body.to.pay = 99999; });
  same(app, t, '只開 unitpay：差旅改內容仍回原單', (p) => { p.body.desc = '改過'; });
  const app2 = make(' personnel , travel ');
  const u2 = first(app2, unit(app2)), h2 = first(app2, hrSend(app2, 'raise'));
  same(app2, u2, '只開 personnel,travel（含空白）：單位請款不比', (p) => { p.body.amount = 1; });
  differ(app2, h2, '只開 personnel,travel：人事改薪資 → 擋下', (p) => { p.body.to.pay = 99999; });
}

// ===== 3／4. 單位請款 =====
{
  const app = make(ALL);
  const u = first(app, unit(app, { tag: 'invoice-A' }));
  same(app, u, '單位請款原樣重送 → 回原單');
  same(app, u, '單位請款：說明前後空白、廠商名稱多空白 → 回原單', (p) => { p.body.desc = '  測試維修 '; p.body.vendor_name = ' 範例   冷凍行 '; });
  same(app, u, '單位請款：金額送字串 → 回原單', (p) => { p.body.amount = '8600'; });
  same(app, u, '單位請款：同一張照片移除後重附（檔號不同、雜湊相同）→ 回原單', (p) => { p.files = [up(app, 'DZY902', 'receipt', 'invoice-A')]; });
  same(app, u, '單位請款：重新整理後再問（沒照片、帶 sent_files）→ 回原單', (p) => { p.sent_files = p.files; p.files = []; });
  same(app, u, '單位請款：沒照片也沒 sent_files → 不比照片、回原單', (p) => { p.files = []; });
  for (const [k, v] of [['pay_date', '2026-12-26'], ['category', 'supplies'], ['amount', 8601], ['desc', '別的維修'], ['vendor_name', '另一家行']]) differ(app, u, `單位請款改 ${k} → 擋下`, (p) => { p.body[k] = v; });
  const other = up(app, 'DZY902', 'receipt', 'invoice-B');
  differ(app, u, '單位請款換一張單據 → 擋下', (p) => { p.files = [other]; });
  differ(app, u, '單位請款重新整理後 sent_files 是別張 → 擋下', (p) => { p.sent_files = [other]; p.files = []; });
  differ(app, u, '單位請款多附一張 → 擋下', (p) => { p.files = p.files.concat([other]); });
  differ(app, u, '單位請款 body 不是物件 → 擋下', (p) => { p.body = null; });
  const msg = again(app, u, (p) => { p.body.amount = 1; }).message;
  ok(msg.includes('撤回原單') && msg.includes('我的單') && !msg.includes('8600') && !msg.includes('8,600'), '訊息叫他看原單、撤回後重送；不帶金額', msg);
  // 兩張照片順序
  const two = unit(app); two.p.files.push(up(app, 'DZY902'));
  same(app, first(app, two), '單位請款：兩張照片換順序 → 回原單', (p) => { p.files.reverse(); });
}

// ===== 3／4／5／6. 人事異動 =====
{
  const app = make(ALL);
  const self = first(app, selfLeave(app));
  same(app, self, '本人離職原樣重送 → 回原單');
  same(app, self, '★本人離職每次換新簽名檔 → 回原單', (p) => { p.body.sign_file = up(app, 'DZY901', 'sign'); });
  same(app, self, '本人離職：原因前後空白、空字串欄位、subject 帶自己（小寫）→ 回原單', (p) => { p.body.reason = ' 測試原因 '; p.body.from.pay = ''; p.subject = 'dzy901'; });
  differ(app, self, '本人離職改最後上班日 → 擋下', (p) => { p.body.effective = '2026-12-30'; p.body.sign_file = up(app, 'DZY901', 'sign'); });
  differ(app, self, '本人離職改原因 → 擋下', (p) => { p.body.reason = '另一個原因'; });

  const tr = first(app, hrSend(app, 'transfer'));
  same(app, tr, '調職原樣重送 → 回原單');
  same(app, tr, '調職：文字加空白、subject 小寫 → 回原單', (p) => { p.subject = ' dzy901 '; p.body.from.unit = ' 光復店 '; p.body.to.title = ' 專員 '; });
  differ(app, tr, '調職換對象 → 擋下', (p) => { p.subject = 'DZY922'; });
  differ(app, tr, '同一個 client_id 改成別種（調職改離職）→ 擋下', (p) => { p.body = personBody('leave'); });
  differ(app, tr, '調職改生效日 → 擋下', (p) => { p.body.effective = '2027-01-01'; });
  differ(app, tr, '調職改原因 → 擋下', (p) => { p.body.reason = 'x'; });
  for (const [side, k, v] of [['from', 'unit', '別店'], ['from', 'title', '兼職'], ['from', 'pay', 31000], ['to', 'unit', 'ck'], ['to', 'title', '組長'], ['to', 'pay', 1]]) differ(app, tr, `調職改 ${side}.${k} → 擋下`, (p) => { p.body[side][k] = v; });
  const raise = first(app, hrSend(app, 'raise'));
  differ(app, raise, '調薪改新薪資 → 擋下', (p) => { p.body.to.pay = 33000; });
  const msg = again(app, raise, (p) => { p.body.to.pay = 33000; });
  ok(!/32000|33000|30000|測試原因/.test(msg.message), '人事的擋下訊息不帶薪資或原因', msg);

  const paper = paperLeave(app, 'paper-A');
  const pl = first(app, paper);
  same(app, pl, '替同仁離職（紙本照）原樣重送 → 回原單');
  same(app, pl, '紙本照同一張重附 → 回原單', (p) => { const n = up(app, 'DZY911', 'receipt', 'paper-A'); p.body.paper_files = [n]; p.files = [n]; });
  differ(app, pl, '紙本照換一張 → 擋下', (p) => { const n = up(app, 'DZY911', 'receipt', 'paper-B'); p.body.paper_files = [n]; p.files = [n]; });
  differ(app, pl, '紙本照拿掉 → 擋下', (p) => { delete p.body.paper_files; p.files = []; });
  // 對象之後才開通帳號／離職：原樣重送仍回原單
  const col = app.sheets.staff._data[0].indexOf('status');
  const emp = app.sheets.staff._data[0].indexOf('emp_no');
  const set = (who, v) => { app.sheets.staff._data.find((r) => r[emp] === who)[col] = v; };
  set('DZY927', 'active');
  same(app, pl, '對象之後才開通帳號：原樣重送仍回原單');
  set('DZY901', 'left');
  same(app, tr, '對象離職後原樣重送 → 回原單');
  // 送件人調職
  const u = first(app, unit(app));
  app.sheets.staff._data.find((r) => r[emp] === 'DZY902')[app.sheets.staff._data[0].indexOf('unit')] = 'mzt-gf';
  same(app, u, '送件人調職後原樣重送 → 回原單');
}

// ===== 3／4. 差旅 =====
{
  const app = make(ALL);
  const t = first(app, travel(app, FIVE.concat([{ k: 'stay', tag: 'hotel-A' }])));
  same(app, t, '差旅原樣重送（開車地圖、手填、台鐵、停車、捷運、住宿）→ 回原單');
  same(app, t, '差旅明細換順序 → 回原單', (p) => { p.body.items.reverse(); });
  same(app, t, '差旅：事由與備註前後空白、地點全半形與空白不同、金額送字串 → 回原單', (p) => {
    p.body.desc = ' 測試出差 '; p.body.items[0].from.text = ' 新竹市某路　１號 '; p.body.items[3].paid = String(p.body.items[3].paid); p.body.items[3].note = ` ${p.body.items[3].note} `;
  });
  same(app, t, '差旅：換一個 geo_id（重查地圖）→ 回原單', (p) => { p.body.items[0].geo_id = 'G-other'; p.body.items[1].geo_fail_id = 'G-other2'; });
  same(app, t, '差旅：捷運公車前端帶了起迄站（後端存單時清掉）→ 回原單', (p) => { p.body.items[4].st_from = '1210'; p.body.items[4].st_to = '3300'; });
  same(app, t, '差旅：住宿發票同一張重附 → 回原單', (p) => { p.body.items[5].file = up(app, 'DZY901', 'receipt', 'hotel-A'); });
  const cases = [
    ['起日', (b) => { b.date_from = DAYS[1]; }], ['迄日', (b) => { b.date_to = DAYS[1]; }], ['事由', (b) => { b.desc = '別的事'; }],
    ['開車日期', (b) => { b.items[0].date = DAYS[2]; }], ['開車起點', (b) => { b.items[0].from.text = '別的起點'; }], ['開車終點', (b) => { b.items[0].to.text = '別的終點'; }],
    ['單程來回', (b) => { b.items[0].round = false; }], ['開車備註', (b) => { b.items[0].note = '新備註'; }], ['手填公里', (b) => { b.items[1].manual_km = 40; }],
    ['車種', (b) => { b.items[2].mode = 'hsr'; }], ['起站', (b) => { b.items[2].st_from = '1000'; }], ['迄站', (b) => { b.items[2].st_to = '4400'; }],
    ['車資', (b) => { b.items[2].paid = 101; }], ['車資日期', (b) => { b.items[2].date = DAYS[2]; }], ['車資備註', (b) => { b.items[2].note = ''; }],
    ['停車金額', (b) => { b.items[3].paid = 121; }], ['停車日期', (b) => { b.items[3].date = DAYS[2]; }], ['停車備註', (b) => { b.items[3].note = '新'; }],
    ['住宿晚數', (b) => { b.items[5].nights = 2; }], ['住宿發票金額', (b) => { b.items[5].paid = 1501; }], ['住宿事由', (b) => { b.items[5].reason = '別的'; }], ['住宿日期', (b) => { b.items[5].date = DAYS[1]; }],
    ['少一筆', (b) => { b.items.pop(); }], ['多一筆', (b) => { b.items.push(clone(b.items[3])); }]
  ];
  for (const [name, fn] of cases) differ(app, t, `差旅改「${name}」→ 擋下`, (p) => fn(p.body));
  differ(app, t, '差旅換一張收據 → 擋下', (p) => { p.body.items[3].file = up(app, 'DZY901'); });

  // 7. 原單收下之後後端那邊變了：原樣重送仍回原單
  app.now += 30 * 24 * 3600 * 1000;
  same(app, t, '差旅：出差單快照過期 → 原樣重送回原單');
  app.props.APV_TRAVEL_ON = '';
  same(app, t, '差旅：開關關掉 → 原樣重送回原單');
  differ(app, t, '差旅：開關關掉後改內容 → 仍擋下', (p) => { p.body.desc = 'x'; });
  const before = submit(app, 'DZY901', Object.assign(clone(t.f.p), { client_id: newCid() }));
  ok(!before.ok && before.message.includes('還沒開放'), '（開關關掉時新送仍照舊擋）', before);
}
{
  // 費率、地標變動：存單的快照不影響比對（只比同仁填的）
  const app = make('travel');
  const t = first(app, travel(app, [{ k: 'drive' }, { k: 'park' }]));
  app.sheets.apv_travel_cfg && app.sheets.apv_travel_cfg._data.push([9, J({ rate_c: 999, park_cap: 1, meal_amt: 1, stay_cap: 1, landmarks: [] }), '', '']);
  same(app, t, '差旅：費率與上限改版後原樣重送 → 回原單');
}
for (const mode of ['tra', 'hsr', 'bus', 'taxi', 'metro']) {
  const app = make('travel');
  const t = first(app, travel(app, [{ k: mode }]));
  same(app, t, `差旅「${mode}」原樣重送 → 回原單`);
}

// ===== 10. 退回再送與第 1 版 =====
{
  const app = make(ALL);
  const u = first(app, unit(app));
  const g = post(app, 'admin', 'apvGet', { id: u.id }).data.form;
  const approver = g.route.steps.find((s) => s.status === 'pending').candidates[0].emp;
  const rej = post(app, approver, 'apvDecide', { id: u.id, rev: g.rev, step: g.step, decision: 'reject', note: '測試退回' });
  const rs = post(app, 'DZY902', 'apvResubmit', { id: u.id, rev: g.rev, step: null, body: unitBody({ amount: 7000 }), files: [up(app, 'DZY902')] });
  ok(rej.ok && rs.ok && Number(formRow(app, u.id).rev) === 2, '（前置）退回、改成 7,000 再送', [rej, rs]);
  same(app, u, '退回再送後：第 1 版內容（舊畫面重送）→ 回原單');
  differ(app, u, '退回再送後：拿第 2 版內容用原 client_id 送 → 擋下', (p) => { p.body.amount = 7000; });
  const revs = app.sheets.apv_revisions._data;
  revs.splice(revs.findIndex((r) => r[0] === u.id && Number(r[1]) === 1), 1);
  const r = again(app, u, (p) => { p.body.amount = 7000; });
  ok(r.ok && r.data.id === u.id, '第 1 版列不見 → 回原單（不拿後來的版本頂替）', r);
  const f = again(app, u, (p) => { p.retry = true; });
  ok(f.ok && f.data.existing === true && f.data.compared === undefined, '第 1 版列不見＝沒比到 → 不回 compared', f);
}

// ===== 11. 換單種、別人用同一個 client_id =====
{
  const app = make(ALL);
  const u = first(app, unit(app));
  differ(app, u, '同一個 client_id 換單種（單位請款 → 人事）→ 擋下', (p) => { p.type = 'personnel'; p.body = personBody('leave'); });
  differ(app, u, '同一個 client_id 換單種（單位請款 → 差旅）→ 擋下', (p) => { p.type = 'travel'; p.body = { v: 1, items: [] }; });
  const other = unit(app, { who: 'DZY903' });
  other.p.client_id = u.f.p.client_id;
  const r = submit(app, 'DZY903', other.p);
  ok(r.ok && r.data.id !== u.id && rowsOf(app, 'apv_forms').length === 2, '別人用同一個 client_id → 不受影響、建自己的單', r);
}

// ===== 原單撤回／作廢 =====
for (const [action, status, who] of [['apvWithdraw', 'withdrawn', 'DZY902'], ['apvVoid', 'voided', 'admin']]) {
  for (const on of [undefined, ALL]) {
    const app = make(on);
    const u = first(app, unit(app));
    const g = post(app, 'admin', 'apvGet', { id: u.id }).data.form;
    const w = post(app, who, action, { id: u.id, rev: g.rev, step: g.step, reason: '測試' });
    if (!w.ok) throw new Error(action + ' ' + J(w));
    const r = again(app, u);
    ok(r.ok && r.data.status === status && r.data.id === u.id, `原單${status}（開關${on ? '開' : '關'}）：原樣重送回原單、status 照實回`, r);
    const c = again(app, u, (p) => { p.body.amount = 1; });
    if (on) ok(!c.ok && c.error === 'duplicate_mismatch' && c.status === status && !c.message.includes('撤回原單'), `原單${status}：改內容 → 衝突帶 status，訊息不叫他撤回`, c);
    else ok(c.ok && c.data.status === status, `原單${status}（開關關）：改內容仍回原單、status 照實回`, c);
    const n = submit(app, 'DZY902', Object.assign(clone(u.f.p), { client_id: newCid(), files: [up(app, 'DZY902')] }));
    ok(n.ok && n.data.id !== u.id && n.data.status === 'signing', `原單${status}：換新 client_id 可以重送`, n);
  }
}

// ===== retry 旗標：只有帶了才回 existing =====
for (const on of [undefined, ALL]) {
  const app = make(on);
  const u = first(app, unit(app));
  const plain = again(app, u), flagged = again(app, u, (p) => { p.retry = true; });
  ok(plain.ok && plain.data.existing === undefined && flagged.ok && flagged.data.existing === true && flagged.data.id === u.id, `帶 retry 才回 existing（開關${on ? '開' : '關'}）`, [plain, flagged]);
  ok(plain.data.compared === undefined && flagged.data.compared === (on ? true : undefined), `compared 只在 retry 且真的比過才回（開關${on ? '開' : '關'}）`, [plain, flagged]);
  const fresh = unit(app); fresh.p.retry = true;
  const r = submit(app, 'DZY902', fresh.p);
  ok(r.ok && r.data.existing === undefined, '沒收到過的 client_id 帶 retry：照常建單、不回 existing', r);
}
{
  const app = make(ALL);
  const adv = { who: 'DZY902', p: { client_id: newCid(), type: 'advance', body: { spend_date: '2026-12-10', category: 'supplies', amount: 500, desc: '文具' }, files: [up(app, 'DZY902')] } };
  const a = first(app, adv);
  const r = again(app, a, (p) => { p.body.amount = 501; });
  ok(!r.ok && r.error === 'duplicate_mismatch' && J(Object.keys(r).sort()) === J(['error', 'id', 'message', 'ok']) && r.message.includes('要另外送一張'), '個人代墊的衝突回應不變（不帶 status、訊息照舊）', r);
  const plain = again(app, a), flagged = again(app, a, (p) => { p.retry = true; });
  ok(J(Object.keys(plain.data).sort()) === J(['id', 'route', 'status']) && flagged.data.existing === true && flagged.data.compared === true, '個人代墊：不帶 retry 不多鍵；帶 retry 回 compared', [plain, flagged]);
}

// ===== 12. 隨機 400 輪（固定種子）：原樣重送全部回原單、改一處全部擋下 =====
{
  let s = 20261229;
  const rnd = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 16) % n; };
  const pick = (a) => a[rnd(a.length)];
  let sameN = 0, sameBad = [], diffN = 0, diffBad = [];
  let app = null;
  for (let round = 0; round < 400; round++) {
    if (round % 8 === 0) app = make(ALL);
    else app.now += 1000;
    if (round % 8 === 4) app.now = tp('2026-12-16 10:00');   // 換一天：照片每日上限
    const specs = [];
    const count = 1 + rnd(4);
    for (let i = 0; i < count; i++) specs.push({ k: pick(['drive', 'manual', 'tra', 'hsr', 'bus', 'taxi', 'metro', 'park']), paid: 1 + rnd(200), round: !!rnd(2), note: `備註 ${round}-${i}`, from: `起點${round}-${i}`, to: `終點${round}-${i}` });
    if (!rnd(4)) specs.push({ k: 'stay', nights: 1 + rnd(2), paid: 500 + rnd(2000) });
    const t = travel(app, specs, { desc: `出差 ${round}`, who: ['DZY901', 'DZY922', 'DZY923', 'DZY913', 'DZY914', 'DZY915', 'DZY917', 'DZY918'][round % 8] });
    const u = unit(app, { who: ['DZY902', 'DZY903', 'DZY913', 'DZY919', 'DZY920', 'DZY917', 'DZY914', 'DZY915'][round % 8], body: { amount: 1 + rnd(90000), desc: `維修 ${round}`, category: pick(['repair', 'supplies']) } });
    const list = [['travel', t], ['unitpay', u], ['leave', selfLeave(app, ['DZY901', 'DZY922', 'DZY923', 'DZY913', 'DZY914', 'DZY915', 'DZY917', 'DZY918'][round % 8])],
      ['raise', hrSend(app, 'raise', 'DZY901', { reason: `原因 ${round}`, to: { pay: 30000 + rnd(9000) } })], ['transfer', hrSend(app, 'transfer', 'DZY901', { reason: `原因 ${round}` })]];
    for (const [kind, f] of list) {
      const sent = first(app, f);
      const before = rowsOf(app, 'apv_forms').length;
      const r = again(app, sent, (p) => { if (kind === 'leave') p.body.sign_file = up(app, f.who, 'sign'); if (p.body.items) p.body.items.reverse(); });
      sameN++;
      if (!(r.ok && r.data.id === sent.id)) sameBad.push([round, kind, r]);
      const changes = kind === 'travel'
        ? [(p) => { p.body.desc += '改'; }, (p) => { p.body.items.pop(); }, (p) => { const it = p.body.items[rnd(p.body.items.length)]; if (it.k === 'drive') it.round = !it.round; else it.paid += 1; },
          (p) => { const it = p.body.items[rnd(p.body.items.length)]; if (it.k === 'stay') it.reason += '改'; else it.note = `${it.note || ''}改`; }]
        : kind === 'unitpay' ? [(p) => { p.body.amount += 1; }, (p) => { p.body.desc += '改'; }, (p) => { p.body.vendor_name += '改'; }]
          : kind === 'leave' ? [(p) => { p.body.effective = '2027-01-02'; }, (p) => { p.body.reason += '改'; }]
            : [(p) => { p.body.reason += '改'; }, (p) => { p.body.from.pay += 1; }, (p) => { p.body.effective = '2027-01-02'; }];
      for (const change of changes) {
        const d = again(app, sent, change);
        diffN++;
        if (!(!d.ok && d.error === 'duplicate_mismatch' && d.id === sent.id)) diffBad.push([round, kind, String(change), d]);
      }
      if (rowsOf(app, 'apv_forms').length !== before) diffBad.push([round, kind, '多開了單']);
    }
  }
  ok(sameN === 2000 && !sameBad.length, `隨機 400 輪：原樣重送 ${sameN} 次全部回原單（誤判 0）`, sameBad.slice(0, 3));
  ok(diffN > 5000 && !diffBad.length, `隨機 400 輪：改一處 ${diffN} 次全部擋下（漏判 0）`, diffBad.slice(0, 3));
}

// ===== 前端送的每個欄位都要列為「比」或「不比」（之後加新欄位忘了加進比對，這裡會紅） =====
{
  const app = make(ALL);
  const t = travel(app, FIVE.concat([{ k: 'stay' }]));
  const known = { drive: ['k', 'date', 'from', 'to', 'round', 'manual_km', 'note'].concat(['geo_id', 'geo_fail_id']), transit: ['k', 'date', 'mode', 'st_from', 'st_to', 'paid', 'file', 'note'], park: ['k', 'date', 'paid', 'file', 'note'], stay: ['k', 'date', 'nights', 'paid', 'file', 'reason'] };
  const unknown = [];
  t.p.body.items.forEach((it) => Object.keys(it).forEach((k) => { if (known[it.k].indexOf(k) === -1) unknown.push(`${it.k}.${k}`); }));
  Object.keys(t.p.body).forEach((k) => { if (['v', 'date_from', 'date_to', 'desc', 'items'].indexOf(k) === -1) unknown.push(k); });
  const src = fs.readFileSync(path.join(HERE, '..', 'modules', 'approvals', 'views', 'submit.js'), 'utf8');
  const uKeys = /if \(isU\) \{ ([^}]*) \}/.exec(src);
  ok(!unknown.length && uKeys && J((uKeys[1].match(/b\.\w+/g) || []).sort()) === J(['b.pay_date', 'b.spend_date', 'b.vendor_name']), '差旅、單位請款送出的欄位都在比／不比清單裡', [unknown, uKeys && uKeys[1]]);
  const person = /const b = \{ kind, effective: v\.effective, from: \{\}, to: \{\}, reason: v\.reason\.trim\(\) \};/.test(src);
  const sides = Array.from(new Set(src.match(/b\.(from|to)\.\w+/g))).sort();
  ok(person && J(sides) === J(['b.from.pay', 'b.from.title', 'b.from.unit', 'b.to.pay', 'b.to.title', 'b.to.unit']), '人事異動送出的欄位都在比／不比清單裡', sides);
}

done();
