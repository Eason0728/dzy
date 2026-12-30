// node test/apv-travel-calc.test.mjs —— 差旅餐費計算核心（ApprovalTravel.gs 純函式）
// 規則與手算表：docs/approvals/travel-spec.md 第 5、6 節（M1–M12、D1–D5、T1–T5、P1–P4、1,852 範例）＋第 14.2 節點名邊界。
// 每個案例在註解或標題寫手算式。⚠ 姓名、工號全是假資料（測試甲、DZY9xx；dzy 是 public repo）。

'use strict';

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);

const sb = {};
vm.createContext(sb);
['ApprovalTravelFare.gs', 'ApprovalTravel.gs'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sb, { filename: f }));

// ── 共用假資料 ──
const EMP = 'DZY901';
const NOW = Date.parse('2026-12-20T10:00:00+08:00');          // 台北今天＝2026-12-20
const MIN = 60 * 1000;
const CFG = sb.apvTravelCfgSnap_(null).cfg;                    // 預設：4.5 元、240、100、6 小時、30 天
const K = (p) => sb.apvTravelPlaceKey_(p);
const D16 = '2026-12-16', D17 = '2026-12-17', D18 = '2026-12-18';

function tripDay(rows, o) { return Object.assign({ state: rows.length ? 'ok' : 'none', fetched_at: NOW - 5 * MIN, fresh_at: NOW - 10 * MIN, rows }, o || {}); }
const ap = (place, hours) => ({ place, why: '測試事由', hours, start: '', end: '', status: 'approved', store: 'hq' });
const pend = (place, hours) => ({ place, why: '測試事由', hours, start: '', end: '', status: 'pending', store: 'hq' });
const NONE = () => tripDay([]);
function geo(id, from, to, meters, o) {
  return Object.assign({ id, owner: EMP, from_key: K(from), to_key: K(to), from_text: from.text || '', to_text: to.text || '', from_label: '地圖起點', to_label: '地圖終點', meters, status: 'ok' }, o || {});
}
const HQ = { text: '總部' }, VEND = { text: '某廠商地址' };
const GEOS = {
  G1: geo('G1', HQ, VEND, 168000),          // 168.0 km
  G2: geo('G2', HQ, VEND, 23400),           // 23.4 km
  G3: geo('G3', { text: 'A地' }, { text: 'B地' }, 23500),   // 23.5 km
  GF: geo('GF', { text: 'C地' }, { text: 'D地' }, null, { status: 'not_found' }),
  GQ: geo('GQ', { text: 'C地' }, { text: 'E地' }, null, { status: 'quota' }),
  GO: geo('GO', { text: 'C地' }, { text: 'D地' }, 1000),    // 同起訖、狀態 ok（不能拿來手填）
  GX: geo('GX', HQ, VEND, 168000, { owner: 'DZY902' }),      // 別人查的
  GL: geo('GL', { lm: 'L1' }, VEND, 50000),                  // 地標起點 50.0 km
  GW: geo('GW', { text: '新竹市光復路1段' }, { text: '竹北市' }, 12000)
};
const tripsFor = (map) => map;
function run(o) {
  const body = Object.assign({ v: 1, date_from: D16, date_to: D16, desc: '測試出差' }, o.body);
  const days = {};
  if (o.trips) Object.assign(days, o.trips);
  else {
    // 預設：起訖每天都有「查無出差單」快照
    for (let ms = Date.parse(body.date_from + 'T00:00:00Z'); !isNaN(ms) && ms <= Date.parse(body.date_to + 'T00:00:00Z'); ms += 86400000) {
      days[new Date(ms).toISOString().slice(0, 10)] = NONE();
    }
  }
  const base = Object.assign({ cfg: CFG, emp: EMP, now_ms: NOW, trips: days, geos: GEOS, others: [] }, o, { body, trips: days });
  if (!('file_sha' in o)) base.file_sha = autoSha(body, base.others);
  return sb.apvTravelCalc_(base);
}
// 假的檔案帳：預設每個檔號各有一個不同的內容雜湊（sha256(檔號)＝每張都是不同照片）；要測「同一張照片」就自己傳 file_sha
const shaOfId = (id) => crypto.createHash('sha256').update('photo:' + id).digest('hex');
function autoSha(body, others) {
  const m = {};
  const take = (b) => {
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch (_) { return; } }
    ((b && Array.isArray(b.items)) ? b.items : []).forEach((it) => { if (it && typeof it.file === 'string' && it.file.trim()) m[it.file.trim()] = shaOfId(it.file.trim()); });
  };
  take(body);
  (others || []).forEach((x) => take(x && x.body));
  return m;
}
const codes = (r) => r.errors.map((e) => e.code);
const drive = (geo_id, round, o) => Object.assign({ k: 'drive', date: D16, from: HQ, to: VEND, round, geo_id }, o || {});
let fileSeq = 0;   // 每筆預設一張不同的照片（同一張不能用兩筆）
const tra = (mode, a, b, paid, o) => Object.assign({ k: 'transit', date: D16, mode, st_from: a, st_to: b, paid, file: 'FT' + (++fileSeq) }, o || {});
const park = (paid, o) => Object.assign({ k: 'park', date: D16, paid, file: 'FP' + (++fileSeq) }, o || {});

// ============================================================
// 設定
// ============================================================
ok(J(CFG) === J({ ver: 0, rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['光復', '金山', '六張犁', '瑞光', '美村', '文心', '總部', '鼎兆元'], fare_ver: 'TDX-2026-10-04' }), '預設快照（含 Q4 推薦的「鼎兆元」、票價版本）', CFG);
{
  const n = sb.apvTravelCfgNorm_({ rate: 4.5, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['光復', ' 光復 ', '文心'], landmarks: [{ name: '測試地標', lat: 24.8, lng: 121.0 }] });
  ok(n.ok && n.cfg.rate_c === 450 && J(n.cfg.nomeal_keys) === J(['光復', '文心']) && n.cfg.landmarks[0].on === true, '存設定：4.5 元 → rate_c 450；關鍵字去空白去重', n);
  ok(sb.apvTravelCfgNorm_({ rate: '4.55', park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [] }).cfg.rate_c === 455, '存設定：4.55 元 → 455（2 位小數）');
  const bad = sb.apvTravelCfgNorm_({ rate: 4.555, park_cap: -1, meal_amt: 10001, meal_min_h: 25, deadline_days: 0, nomeal_keys: ['一二三四五六七八九十一'], landmarks: [{ name: '海上', lat: 30, lng: 130 }] });
  ok(!bad.ok && ['rate', 'park_cap', 'meal_amt', 'meal_min_h', 'deadline_days', 'nomeal_keys.0', 'landmarks.0.lat', 'landmarks.0.lng'].every((p) => bad.errors.some((e) => e.path === p)), '存設定：範圍外每欄都回錯（費率 3 位小數、停車負數、餐費超過、門檻 25、期限 0、關鍵字 11 字、座標不在台灣）', bad.errors);
  const miss = sb.apvTravelCfgSnap_({ ver: 3, cfg: { rate_c: 450, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [] } });
  ok(!miss.ok && miss.errors.some((e) => e.path === 'cfg.park_cap'), '設定表缺停車上限 → 回錯（不補預設、不當 0、不當無上限）', miss);
  const s2 = sb.apvTravelCfgSnap_({ ver: '2', cfg: JSON.stringify({ rate_c: 500, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['總部'] }) });
  ok(s2.ok && s2.cfg.ver === 2 && s2.cfg.rate_c === 500, '設定表一列（cfg_json 字串、ver 字串）→ 快照 ver 2、rate_c 500', s2);
  const r = run({ body: { items: [park(100)] }, cfg: Object.assign({}, CFG, { park_cap: undefined }) });
  ok(r.calc === null && codes(r).includes('cfg_bad'), '計算時設定缺值 → cfg_bad、不算', r.errors);
  const r2 = run({ body: { items: [park(100)] }, cfg: Object.assign({}, CFG, { fare_ver: 'TDX-2020-01-01' }) });
  ok(r2.calc === null && codes(r2).includes('fare_ver_mismatch'), '舊單票價版本≠現在票價表 → 回錯，不偷用新票價重算');
}

// ============================================================
// 6.1 開車騎車：amount＝floor((km10×rate_c×legs＋500)÷1000)
// ============================================================
{
  // D1：168.0 km 來回：1680×450×2＝1,512,000；(1,512,000＋500)÷1000＝1512.5 → 1512
  const r = run({ body: { items: [drive('G1', true)] } });
  const c = r.calc.items[0].calc;
  ok(J(c) === J({ src: 'map', km10: 1680, legs: 2, rate_c: 450, amount: 1512, from_label: '地圖起點', to_label: '地圖終點', flags: [] }), 'D1 地圖 168.0 km 來回 → 1,512', c);
  // D2：23.4 km 單程：234×450＝105,300 → 105.3 → 105
  ok(run({ body: { items: [drive('G2', false)] } }).calc.items[0].calc.amount === 105, 'D2 23.4 km 單程 → 105');
  // D3：23.5 km 來回：235×450×2＝211,500 → 211.5 → 四捨五入 212
  ok(run({ body: { items: [drive('G3', true, { from: { text: 'A地' }, to: { text: 'B地' } })] } }).calc.items[0].calc.amount === 212, 'D3 23.5 km 來回 → 211.5 進位 212');
  // D4：地圖找不到 → 手填 30.0 km 來回：300×450×2＝270,000 → 270，旗標 manual_km
  const d4 = run({ body: { items: [{ k: 'drive', date: D16, from: { text: 'C地' }, to: { text: 'D地' }, round: true, manual_km: 30, geo_fail_id: 'GF' }] } });
  ok(d4.errors.length === 0 && J(d4.calc.items[0].calc) === J({ src: 'manual', km10: 300, legs: 2, rate_c: 450, amount: 270, from_label: '地圖起點', to_label: '地圖終點', flags: ['manual_km'] }), 'D4 手填 30.0 km 來回 → 270、manual_km', d4);
  ok(d4.calc.items[0].manual_km === 30 && d4.calc.items[0].geo_fail_id === 'GF', 'D4 正規化明細保留手填公里與失敗紀錄');
  // 額度用完（quota）也可手填：12.3 km 單程：123×450＝55,350 → 55.35 → 55
  const q = run({ body: { items: [{ k: 'drive', date: D16, from: { text: 'C地' }, to: { text: 'E地' }, round: false, manual_km: '12.3', geo_fail_id: 'GQ' }] } });
  ok(q.errors.length === 0 && q.calc.items[0].calc.amount === 55, '額度用完手填 12.3 km 單程 → 55', q.errors);
  // 地標：50.0 km 單程：500×450＝225,000 → 225，旗標 map_landmark
  const lm = run({ body: { items: [{ k: 'drive', date: D16, from: { lm: 'L1' }, to: VEND, round: false, geo_id: 'GL' }] } });
  ok(lm.errors.length === 0 && lm.calc.items[0].calc.src === 'landmark' && lm.calc.items[0].calc.amount === 225 && J(lm.calc.items[0].calc.flags) === J(['map_landmark']), '地標起點 50.0 km 單程 → 225、map_landmark', lm);
  // 起訖文字全形／空白不同仍認同一筆查詢（比對鍵正規化）：12.0 km 單程 120×450＝54,000 → 54
  const fw = run({ body: { items: [{ k: 'drive', date: D16, from: { text: '新竹市 光復路１段' }, to: { text: '竹北市' }, round: false, geo_id: 'GW' }] } });
  ok(fw.errors.length === 0 && fw.calc.items[0].calc.amount === 54, '全形數字＋空白 → 同一比對鍵，54');

  // 公尺 → 0.1 公里四捨五入：168,049 m → 1680.49 → 1680；168,050 m → 1680.5 → 1681（單程 1681×450＝756,450 → 756.45 → 756）
  const g49 = Object.assign({}, GEOS, { GA: geo('GA', HQ, VEND, 168049), GB: geo('GB', HQ, VEND, 168050) });
  ok(run({ body: { items: [drive('GA', false)] }, geos: g49 }).calc.items[0].calc.km10 === 1680, '168,049 m → 168.0 km');
  const gb = run({ body: { items: [drive('GB', false)] }, geos: g49 }).calc.items[0].calc;
  ok(gb.km10 === 1681 && gb.amount === 756, '168,050 m → 168.1 km，單程 756', gb);
  // 費率 4.55（455）四捨五入：1.0 km 單程 10×455＝4,550 → 4.55 → 5；0.3 km 3×455＝1,365 → 1.365 → 1
  const c455 = Object.assign({}, CFG, { rate_c: 455 });
  const g10 = Object.assign({}, GEOS, { GC: geo('GC', HQ, VEND, 1000), GD: geo('GD', HQ, VEND, 300) });
  ok(run({ body: { items: [drive('GC', false), park(10)] }, cfg: c455, geos: g10 }).calc.items[0].calc.amount === 5, '費率 4.55 × 1.0 km＝4.55 → 5');
  ok(run({ body: { items: [drive('GD', false), park(10)] }, cfg: c455, geos: g10 }).calc.items[0].calc.amount === 1, '費率 4.55 × 0.3 km＝1.365 → 1');

  // 地圖紀錄驗證
  const e = (items, geos) => codes(run({ body: { items }, geos: geos || GEOS }));
  ok(e([drive('GX', true)]).includes('geo_bad'), '別人查的地圖紀錄 → geo_bad');
  ok(e([drive('G1', true, { to: { text: '別的地址' } })]).includes('geo_bad'), '查完後改了終點文字 → geo_bad');
  ok(e([drive('GF', true, { from: { text: 'C地' }, to: { text: 'D地' } })]).includes('geo_bad'), '拿查詢失敗的紀錄當地圖距離 → geo_bad');
  ok(e([drive('G404', true)]).includes('geo_bad'), '不存在的 geo_id → geo_bad');
  ok(e([{ k: 'drive', date: D16, from: { text: 'C地' }, to: { text: 'D地' }, round: true, manual_km: 30, geo_fail_id: 'GO' }]).includes('manual_not_allowed'), '手填但那筆查詢其實成功 → manual_not_allowed');
  ok(e([{ k: 'drive', date: D16, from: { text: 'C地' }, to: { text: 'D地' }, round: true, manual_km: 30 }]).includes('manual_not_allowed'), '手填沒有失敗紀錄 → manual_not_allowed');
  ok(e([{ k: 'drive', date: D16, from: { text: 'X地' }, to: { text: 'D地' }, round: true, manual_km: 30, geo_fail_id: 'GF' }]).includes('manual_not_allowed'), '手填起點跟失敗紀錄不同 → manual_not_allowed');
  const mk = (km) => e([{ k: 'drive', date: D16, from: { text: 'C地' }, to: { text: 'D地' }, round: true, manual_km: km, geo_fail_id: 'GF' }]);
  ok(mk(0.05).includes('bad_km') && mk(500.1).includes('bad_km') && mk(12.34).includes('bad_km') && mk(-3).includes('bad_km') && mk('abc').includes('bad_km'), '手填 0.05／500.1／12.34／負數／文字 → bad_km');
  ok(mk(0.1).length === 0 && mk(500).length === 0, '手填 0.1 與 500 邊界可以');
  ok(e([drive('G1', true, { manual_km: 30 })]).includes('drive_both'), '同時帶 geo_id 與手填 → drive_both');
  ok(e([{ k: 'drive', date: D16, from: HQ, to: VEND, round: true }]).includes('drive_no_km'), '沒查距離 → drive_no_km');
  ok(e([drive('G1', 'yes')]).includes('bad_round'), 'round 不是 true／false → bad_round');
  ok(e([drive('G1', true, { from: { text: '總部', lm: 'L1' } })]).includes('bad_place'), '起點同時給文字與地標 → bad_place');
  // 2026-12-30 規則改：開車騎車可以附收據（選填）
  {
    const bare = run({ body: { items: [drive('G1', true)] } });
    const withF = run({ body: { items: [drive('G1', true, { file: 'F9' })] } });
    ok(bare.errors.length === 0 && !('file' in bare.calc.items[0]), '開車不附照片照樣能送，存的明細沒有 file 鍵', bare.errors);
    ok(withF.errors.length === 0 && withF.calc.items[0].file === 'F9', '開車附照片 → 接受，檔號存進明細', withF.errors);
    ok(withF.amount === bare.amount && J(withF.calc.totals) === J(bare.calc.totals) && J(withF.calc.items[0].calc) === J(bare.calc.items[0].calc), '開車附不附照片，金額、合計、算式完全相同', [bare.amount, withF.amount]);
    ok(e([drive('G1', true, { file: 'x'.repeat(65) })]).includes('need_file') && e([drive('G1', true, { file: 7 })]).includes('need_file'), '開車帶了格式不對的 file → 擋');
    ok(e([drive('G1', true, { file: 'F9' }), park(10, { file: 'F9' })]).includes('file_dup'), '開車與停車用同一個檔號 → file_dup');
    const H = 'a'.repeat(64);
    ok(codes(run({ body: { items: [drive('G1', true, { file: 'FA' }), park(10, { file: 'FB' })] }, file_sha: { FA: H, FB: H } })).includes('file_dup'), '開車與停車照片內容相同 → file_dup');
    ok(codes(run({ body: { items: [drive('G1', true, { file: 'FA' })] }, file_sha: {} })).includes('file_hash_missing'), '開車照片查不到檢查碼 → 不放行');
  }

  // D5／費率快照：設定改成 5 元後，已送出的單用它自己存的 cfg 重算仍是 1,512；被退回再送用新設定 1680×500×2＝1,680,000 → 1,680
  const old = run({ body: { items: [drive('G1', true)] } });
  const NEW = sb.apvTravelCfgSnap_({ ver: 1, cfg: { rate_c: 500, park_cap: 300, meal_amt: 120, meal_min_h: 4, deadline_days: 30, nomeal_keys: [] } }).cfg;
  const again = run({ body: { items: [drive('G1', true)] }, cfg: old.calc.cfg });
  ok(again.calc.items[0].calc.amount === 1512 && again.calc.cfg.rate_c === 450 && again.calc.cfg.ver === 0, 'D5 舊單用自己的 cfg 快照重算 → 仍 1,512、ver 0');
  const resub = run({ body: { items: [drive('G1', true)] }, cfg: NEW });
  ok(resub.calc.items[0].calc.amount === 1680 && resub.calc.cfg.ver === 1, 'D5 再送用新設定 → 1,680、ver 1');
  ok(old.calc.cfg !== CFG && J(old.calc.cfg) === J(CFG), 'calc.cfg 是複本（之後改設定物件不會動到已算好的單）');
}

// ============================================================
// 6.2 大眾運輸（每筆單程）：granted＝min(實付, 自強號票價)
// ============================================================
{
  const one = (it, o) => run(Object.assign({ body: { items: [it] } }, o || {}));
  // T1：台鐵 新竹(1210)→臺中(3300) 實付 300 > 278 → 278，cap_cut
  ok(J(one(tra('tra', '1210', '3300', 300)).calc.items[0].calc) === J({ cap: 278, cap_src: 'tra', granted: 278, flags: ['cap_cut'] }), 'T1 台鐵 新竹→臺中 300 → 278、cap_cut');
  // T2：實付 250 < 278 → 250
  ok(J(one(tra('tra', '1210', '3300', 250)).calc.items[0].calc) === J({ cap: 278, cap_src: 'tra', granted: 250, flags: [] }), 'T2 實付 250 → 250');
  // 剛好等於上限 278 → 278、不標 cap_cut
  ok(J(one(tra('tra', '3300', '1210', 278)).calc.items[0].calc.flags) === '[]', '實付＝上限 278 → 不標 cap_cut（反方向同價）');
  // T3：高鐵 新竹→臺北(1000) 實付 290，自強 253 → 253，cap_cut
  ok(J(one(tra('hsr', '1210', '1000', 290)).calc.items[0].calc) === J({ cap: 253, cap_src: 'tra', granted: 253, flags: ['cap_cut'] }), 'T3 高鐵 新竹→臺北 290 → 253、cap_cut');
  // 客運 臺北→新竹 200 < 253 → 200
  ok(one(tra('bus', '1000', '1210', 200)).calc.items[0].calc.granted === 200, '客運 臺北→新竹 200 → 200');
  // T4：捷運公車 45 → 不設上限 45；帶了起訖站也忽略
  const t4 = one(tra('metro', '1210', '3300', 45));
  ok(J(t4.calc.items[0].calc) === J({ cap: null, cap_src: 'none', granted: 45, flags: [] }) && t4.calc.items[0].st_from === '', 'T4 捷運 45 → 45、不套上限、起訖站清空', t4.calc.items[0]);
  ok(one(tra('metro', '', '', 1500)).calc.items[0].calc.granted === 1500, '捷運公車 1,500（高於任何區間）照給');
  // T5：計程車 新竹→新竹（同站）180 → Q2 推薦 A：照給＋no_fare
  ok(J(one(tra('taxi', '1210', '1210', 180)).calc.items[0].calc) === J({ cap: null, cap_src: 'no_fare', granted: 180, flags: ['no_fare'] }), 'T5 計程車同站 180 → 180、no_fare（Q2＝A）');
  sb.APV_TRAVEL_Q2_SAME_STATION = 'B';
  const t5b = one(tra('taxi', '1210', '1210', 180));
  ok(t5b.calc.items[0].calc.granted === 0 && codes(t5b).includes('zero_total'), 'Q2 改 B：同站上限 0 → 0（整張 0 元不能送）');
  sb.APV_TRAVEL_Q2_SAME_STATION = 'C';
  ok(J(one(tra('taxi', '1210', '1210', 180)).calc.items[0].calc.flags) === '[]', 'Q2 改 C：同站照給、不標記');
  sb.APV_TRAVEL_Q2_SAME_STATION = 'A';
  // 錯誤
  ok(codes(one(tra('tra', '9999', '3300', 300))).includes('bad_station'), '未知站 → bad_station');
  ok(codes(one(tra('taxi', '', '3300', 300))).includes('bad_station'), '計程車沒選起站 → bad_station');
  ok(codes(one(tra('plane', '1210', '3300', 300))).includes('bad_mode'), '不認得的種類 → bad_mode');
  ok(codes(one(tra('tra', '1210', '3300', 300, { file: '' }))).includes('need_file'), '沒附票根 → need_file');
  ok(codes(one(tra('tra', '1210', '3300', 0))).includes('bad_paid') && codes(one(tra('tra', '1210', '3300', 100001))).includes('bad_paid') && codes(one(tra('tra', '1210', '3300', 12.5))).includes('bad_paid'), '實付 0／100,001／12.5 → bad_paid');
  ok(one(tra('tra', '1210', '3300', '300')).calc.items[0].calc.granted === 278, '實付用數字字串也認');
}

// ============================================================
// 6.3 停車：每日合計上限，照輸入順序分配；left＝park_cap－這天別張已核給
// ============================================================
{
  // P1：一筆 300 → 240，cap_cut
  const p1 = run({ body: { items: [park(300)] } });
  ok(J(p1.calc.items[0].calc) === J({ day_cap_left: 240, granted: 240, flags: ['cap_cut'] }), 'P1 停車 300 → 240、cap_cut', p1.calc.items[0].calc);
  // P2：同天 150＋150 → 150＋min(150, 240−150＝90)＝90，第二筆 cap_cut
  const p2 = run({ body: { items: [park(150), park(150)] } });
  ok(p2.calc.items[0].calc.granted === 150 && J(p2.calc.items[1].calc) === J({ day_cap_left: 90, granted: 90, flags: ['cap_cut'] }) && p2.calc.totals.park === 240, 'P2 同天 150＋150 → 150＋90＝240');
  // P3：別張（簽核中）那天已核給 200 → left 40 → 40，cap_cut
  const other = { id: 'APV-OLD1', body: { days: [], items: [{ k: 'park', date: D16, paid: 200, calc: { granted: 200 } }] } };
  const p3 = run({ body: { items: [park(100)] }, others: [other] });
  ok(J(p3.calc.items[0].calc) === J({ day_cap_left: 40, granted: 40, flags: ['cap_cut'] }), 'P3 跨張單：240−200＝40 → 40、cap_cut', p3.calc.items[0].calc);
  // 別張已用滿（240）→ 0 → 整張只有這筆就 0 元不能送
  const full = run({ body: { items: [park(100)] }, others: [{ id: 'APV-OLD2', body: { days: [], items: [{ k: 'park', date: D16, calc: { granted: 240 } }] } }] });
  ok(full.calc.items[0].calc.granted === 0 && codes(full).includes('zero_total'), '別張已用滿 240 → 0、整張 0 元不能送');
  // 別張是 body_json 字串也認
  ok(run({ body: { items: [park(100)] }, others: [{ id: 'APV-OLD1', body: JSON.stringify(other.body) }] }).calc.items[0].calc.granted === 40, '別張 body 是字串也認');
  // 再送：原單自己（form_id 相同）不算進「別張」→ 240
  ok(run({ body: { items: [park(300)] }, others: [Object.assign({}, other, { id: 'APV-SELF' })], form_id: 'APV-SELF' }).calc.items[0].calc.granted === 240, '再送時原單自己不扣（form_id 排除）→ 240');
  // 別張不同天不影響
  ok(run({ body: { items: [park(300)] }, others: [{ id: 'X', body: { days: [], items: [{ k: 'park', date: D17, calc: { granted: 200 } }] } }] }).calc.items[0].calc.granted === 240, '別張是別天 → 不影響，240');
  // P4：12/16 200、12/17 200 → 各自上限，共 400
  const p4 = run({ body: { date_to: D17, items: [park(200), park(200, { date: D17 })] } });
  ok(p4.calc.items[0].calc.granted === 200 && p4.calc.items[1].calc.granted === 200 && p4.calc.totals.park === 400, 'P4 跨天 200＋200 → 400');
  // 別張讀不到停車金額 → 回錯（不可當 0 而多給）
  ok(codes(run({ body: { items: [park(100)] }, others: [{ id: 'BAD', body: { days: [], items: [{ k: 'park', date: D16 }] } }] })).includes('other_form_bad'), '別張停車沒有核給值 → other_form_bad');
  ok(codes(run({ body: { items: [park(100)] }, others: [{ id: 'BAD', body: '{壞掉' }] })).includes('other_form_bad'), '別張 body 壞掉 → other_form_bad');
  ok(codes(run({ body: { items: [park(100, { file: undefined })] } })).includes('need_file'), '停車沒附收據 → need_file');
  ok(codes(run({ body: { items: [park(100, { file: 'F7' }), tra('tra', '1210', '3300', 100, { file: 'F7' })] } })).includes('file_dup'), '同一張照片用在兩筆 → file_dup（收據不可省）');
}

// ============================================================
// 5. 餐費（M1–M12＋邊界）
// ============================================================
{
  const meal = (rows, o) => run(Object.assign({ body: { items: [park(10)] }, trips: { [D16]: tripDay(rows) } }, o || {}));
  const m = (r) => r.calc.days[0].meal;
  // M1：已核准「頭份尚順店」8h：非直營 8 ≥ 6 → 100
  ok(J(m(meal([ap('頭份尚順店', 8)]))) === J({ amount: 100, basis: 'trip', reason: '非直營地點出差滿 6 小時', hours_counted: 8 }), 'M1 頭份 8h → 100');
  // M2：「台中美村」含「美村」＝直營 → 0
  ok(J(m(meal([ap('台中美村', 8)]))) === J({ amount: 0, basis: 'none', reason: '直營門市', hours_counted: null }), 'M2 台中美村 → 0、直營門市');
  // M3：「頭份」5.75h < 6 → 0
  ok(J(m(meal([ap('頭份', 5.75)]))) === J({ amount: 0, basis: 'none', reason: '未滿 6 小時', hours_counted: 5.75 }), 'M3 頭份 5.75h → 0、未滿 6 小時');
  // 邊界 5.99 → 0；M4 6（邊界）→ 100；字串 '6' → 100
  ok(m(meal([ap('頭份', 5.99)])).amount === 0, '5.99h → 0');
  ok(m(meal([ap('頭份', 6)])).amount === 100 && m(meal([ap('頭份', '6')])).amount === 100, 'M4 6h（邊界，含字串）→ 100');
  // M5：時數空白＝整天 → 100；0 也算整天
  ok(J(m(meal([ap('竹北喜來登', '')]))) === J({ amount: 100, basis: 'trip', reason: '出差單沒填時數，視為整天', hours_counted: null }), 'M5 時數空白 → 整天 100');
  ok(m(meal([ap('竹北喜來登', null)])).amount === 100 && m(meal([ap('竹北喜來登', 0)])).amount === 100, '時數 null、0 → 整天 100');
  // 同天兩張非直營 5.75＋0.25＝6.00（百分之一小時整數加總，不受浮點影響）→ 100
  ok(m(meal([ap('頭份', 5.75), ap('竹北', 0.25)])).amount === 100, '非直營 5.75＋0.25＝6 → 100');
  ok(m(meal([ap('頭份', 3.1), ap('竹北', 2.9)])).amount === 100, '非直營 3.1＋2.9＝6（浮點 5.999… 也算 6）→ 100');
  // M9：一張出差單地點「台中美村、央廚、頭份」含「美村」＝直營 → 0
  ok(m(meal([ap('台中美村、央廚、頭份', 8)])).amount === 0, 'M9 地點含美村（多地點同一張）→ 0');
  // M10：地點空白 → 視為直營 → 0
  ok(J(m(meal([ap('', 8)]))) === J({ amount: 0, basis: 'none', reason: '出差單沒填地點（視為直營）', hours_counted: null }), 'M10 地點空白 → 0');
  ok(m(meal([ap('　 ', 8)])).amount === 0, '地點只有全形／半形空白 → 視為空白 → 0');
  // 關鍵字：Q4「鼎兆元辦公室」→ 直營 0；「員林太平文心」含文心 → 0；「台中 美 村」去空白後含美村 → 0；「中央廚房」→ 100
  ok(m(meal([ap('鼎兆元辦公室', 8)])).amount === 0, 'Q4 鼎兆元辦公室 → 0');
  ok(m(meal([ap('員林太平文心', 8)])).amount === 0, '員林太平文心（含文心）→ 0');
  ok(m(meal([ap('台中 美　村', 8)])).amount === 0, '台中 美　村（中間有空白）→ 0');
  ok(m(meal([ap('中央廚房', 8)])).amount === 100, '央廚 → 100（照舊規範有補助）');
  // 關鍵字可改：快照裡沒有「美村」→ 台中美村 8h → 100
  ok(m(meal([ap('台中美村', 8)], { cfg: Object.assign({}, CFG, { nomeal_keys: ['光復'] }) })).amount === 100, '關鍵字照快照：拿掉美村 → 100');
  // Q3 同天兩段：直營美村 4h＋非直營頭份 3h
  //   A（推薦）只算非直營 3 < 6 → 0；非直營 6＋直營 2 → 6 ≥ 6 → 100
  ok(m(meal([ap('台中美村', 4), ap('頭份', 3)])).amount === 0, 'Q3=A 直營 4＋非直營 3 → 只算 3 → 0');
  ok(m(meal([ap('台中美村', 2), ap('頭份', 6)])).amount === 100, 'Q3=A 直營 2＋非直營 6 → 100');
  ok(m(meal([ap('台中美村', ''), ap('頭份', 3)])).amount === 0, 'Q3=A 直營那段空白（整天）不算 → 只算非直營 3 → 0');
  sb.APV_TRAVEL_Q3_MIXED_DAY = 'B';
  ok(m(meal([ap('台中美村', 2), ap('頭份', 6)])).amount === 0, 'Q3 改 B：有一段直營就不給 → 0');
  sb.APV_TRAVEL_Q3_MIXED_DAY = 'C';
  ok(m(meal([ap('台中美村', 4), ap('頭份', 3)])).amount === 100, 'Q3 改 C：有非直營、總時數 7 → 100');
  sb.APV_TRAVEL_Q3_MIXED_DAY = 'A';
  // 門檻照快照：meal_min_h 4 → 頭份 5h → 100；餐費金額照快照 120
  ok(m(meal([ap('頭份', 5)], { cfg: Object.assign({}, CFG, { meal_min_h: 4, meal_amt: 120 }) })).amount === 120, '門檻 4 小時、餐費 120（快照）→ 120');
  // 時數壞掉 → 回錯（不猜）
  ok(codes(meal([ap('頭份', 'abc')])).includes('trip_bad') && codes(meal([ap('頭份', -1)])).includes('trip_bad'), '時數不是數字／負數 → trip_bad');
  // 被退回、作廢的出差單不算：只有 rejected → 查無
  ok(m(meal([Object.assign(ap('頭份', 8), { status: 'rejected' })])).reason === '查無出差單', '只有被退回的出差單 → 當查無');

  // M6：查無出差單、沒申請 → 0
  const m6 = run({ body: { items: [park(10)] } });
  ok(J(m6.calc.days[0].meal) === J({ amount: 0, basis: 'none', reason: '查無出差單', hours_counted: null }) && m6.calc.days[0].trip.state === 'none', 'M6 查無、沒申請 → 0');
  // M7（2026-12-16 改規則；以前是「查無＋申請 → 100、no_trip_claim」）：查無出差單不能申請餐費 → 帶 meal_claim 回 claim_no_trip，餐費 0、不產生餐費項
  const CLAIM = { k: 'meal_claim', date: D16 };
  const m7 = run({ body: { items: [CLAIM] } });
  ok(codes(m7).includes('claim_no_trip') && m7.errors.find((e) => e.code === 'claim_no_trip').path === 'items.0' && /查無出差單，不能申請餐費/.test(m7.errors[0].msg)
    && m7.calc.items[0].calc === null && m7.calc.days[0].meal.amount === 0 && m7.calc.days[0].meal.basis === 'none' && m7.calc.totals.meal === 0, 'M7 查無＋帶申請旗標 → claim_no_trip、餐費 0、基準 none', m7);
  // 帶旗標也不能「順便」讓別的明細過關：停車＋申請 → 照樣整張被擋（不靜默忽略）
  ok(codes(run({ body: { items: [park(10), CLAIM] } })).includes('claim_no_trip'), 'M7b 停車＋申請旗標 → 整張被擋 claim_no_trip');
  // 基準單③（驗收三張單之一；改規則前＝查無出差單勾申請 100＋台鐵 278＝378）：
  //   現在查無出差單只有台鐵 278、餐費 0；378 要靠「有已核准出差單」的那天（頭份 8 小時給 100）
  const s3 = run({ body: { items: [tra('tra', '1210', '3300', 300, { note: '台鐵自強號' })] } });
  ok(s3.errors.length === 0 && s3.amount === 278 && s3.calc.totals.transit === 278 && s3.calc.totals.meal === 0, '基準單③（新）查無出差單：台鐵 278、餐費 0 → 278', s3.calc && s3.calc.totals);
  const s3b = run({ body: { items: [tra('tra', '1210', '3300', 300, { note: '台鐵自強號' })] }, trips: { [D16]: tripDay([ap('頭份', 8)]) } });
  ok(s3b.errors.length === 0 && s3b.amount === 378 && s3b.calc.totals.meal === 100, '基準單③（新）有已核准出差單：278＋100＝378（金額同前）', s3b.calc && s3b.calc.totals);
  // M8：只有審核中出差單＋申請 → 擋（claim_no_trip，訊息講審核中）；沒申請 → 餐費 0、原因「出差單審核中」
  const m8 = run({ body: { items: [CLAIM] }, trips: { [D16]: tripDay([pend('頭份', 8)]) } });
  ok(m8.calc.days[0].trip.state === 'pending' && codes(m8).includes('claim_no_trip') && /審核中/.test(m8.errors.find((e) => e.code === 'claim_no_trip').msg) && m8.calc.items[0].calc === null && m8.calc.totals.meal === 0, 'M8 審核中＋申請 → claim_no_trip、餐費 0', m8);
  const m8b = run({ body: { items: [park(10)] }, trips: { [D16]: tripDay([pend('頭份', 8)]) } });
  ok(m8b.errors.length === 0 && m8b.calc.days[0].meal.amount === 0 && m8b.calc.days[0].meal.reason === '出差單審核中' && !m8b.calc.items.some((x) => x.k === 'meal_claim'), 'M8b 審核中、沒申請 → 餐費 0（不產生餐費項）');
  // 讀不到出差單（打卡端連不上，state=unavailable；跟「查無 none」是兩種狀態）：
  //   2026-12-16 主管定案 → 整張單不能送（trip_unavailable、白話訊息），不只是不給餐費；餐費仍 0。
  const UNAV = { state: 'unavailable', fetched_at: NOW - MIN, fresh_at: null, rows: [] };
  const UNAV_MSG = '系統暫時讀不到出差單，請稍後再試；一直不行請找資訊部';
  const un = run({ body: { items: [CLAIM] }, trips: { [D16]: UNAV } });
  ok(un.calc.days[0].trip.state === 'unavailable' && codes(un).includes('trip_unavailable') && un.errors.find((e) => e.code === 'trip_unavailable').msg === UNAV_MSG && !codes(un).includes('claim_no_trip') && un.calc.totals.meal === 0, '讀不到＋申請 → trip_unavailable（白話訊息）、餐費 0、不重複出 claim_no_trip', un.errors);
  const un2 = run({ body: { items: [park(10)] }, trips: { [D16]: UNAV } });
  ok(codes(un2).join() === 'trip_unavailable' && un2.errors[0].msg === UNAV_MSG && un2.calc.days[0].meal.reason === '讀不到出差單' && un2.calc.days[0].meal.amount === 0, '讀不到、沒申請、只有停車 → 整張擋（trip_unavailable），餐費 0', un2.errors);
  const un3 = run({ body: { date_to: D17, items: [park(10)] }, trips: { [D16]: tripDay([ap('頭份', 8)]), [D17]: UNAV } });
  ok(codes(un3).join() === 'trip_unavailable' && un3.errors[0].path === 'days.' + D17, '兩天一有一讀不到 → 整張擋，錯誤指向讀不到那天', un3.errors);
  const un4 = run({ body: { date_to: D17, items: [park(10)] }, trips: { [D16]: UNAV, [D17]: UNAV } });
  ok(un4.errors.filter((e) => e.code === 'trip_unavailable').length === 1, '兩天都讀不到 → 只回一筆 trip_unavailable（不重複）', un4.errors);
  // 沒有打卡帳號對照（no_mapping:true，由 Approvals.gs 重查後傳入）：維持改動前（讀不到只擋餐費申請、其他照給）
  const nm1 = run({ body: { items: [park(10)] }, trips: { [D16]: UNAV }, no_mapping: true });
  ok(nm1.errors.length === 0 && nm1.amount === 10 && nm1.calc.days[0].meal.reason === '讀不到出差單', 'no_mapping：讀不到、沒申請 → 可送、停車照給、餐費 0（同改動前）', nm1.errors);
  const nm2 = run({ body: { items: [CLAIM] }, trips: { [D16]: UNAV }, no_mapping: true });
  ok(codes(nm2).join() === 'claim_no_trip' && /暫時讀不到出差單，不能申請餐費；請稍後再試/.test(nm2.errors[0].msg), 'no_mapping：讀不到＋帶旗標 → claim_no_trip（同改動前那句）', nm2.errors);
  ok(codes(run({ body: { items: [park(10)] }, trips: { [D16]: UNAV }, no_mapping: 'true' })).join() === 'trip_unavailable', 'no_mapping 不是布林 true（字串）→ 不放寬、照擋');
  // 查無出差單、沒申請：交通停車照給、餐費 0（同一天仍可填）
  const nt = run({ body: { items: [park(300), tra('tra', '1210', '3300', 300, { k: 'transit' })] } });
  ok(nt.errors.length === 0 && nt.calc.totals.meal === 0 && nt.calc.totals.park === 240, '查無出差單：停車、台鐵照算，餐費 0');
  // 有已核准出差單不能申請（不管給不給）
  ok(codes(run({ body: { items: [CLAIM] }, trips: { [D16]: tripDay([ap('台中美村', 8)]) } })).includes('claim_has_trip'), '有已核准（直營）出差單還申請 → claim_has_trip');
  ok(codes(run({ body: { items: [CLAIM] }, trips: { [D16]: tripDay([ap('頭份', 8)]) } })).includes('claim_has_trip'), '有已核准（給餐費）出差單還申請 → claim_has_trip（餐費由系統判斷）');
  ok(codes(run({ body: { items: [CLAIM, CLAIM] } })).includes('claim_dup'), '同一天申請兩次 → claim_dup');
  ok(codes(run({ body: { items: [{ k: 'meal_claim', date: D18 }] } })).includes('date_out'), '申請日期不在起訖內 → date_out');
  // M11：12/16 頭份 8h、12/17 查無 → 100＋0＝100
  const m11 = run({ body: { date_to: D17, items: [park(10)] }, trips: { [D16]: tripDay([ap('頭份', 8)]), [D17]: NONE() } });
  ok(m11.calc.days.length === 2 && m11.calc.days[0].meal.amount === 100 && m11.calc.days[1].meal.amount === 0 && m11.calc.totals.meal === 100, 'M11 兩天一有一無 → 餐費合計 100');
  // M12：同一天別張差旅單（簽核中）已給餐費 → 0、meal_dup
  const given = { id: 'APV-OLD3', body: { days: [{ date: D16, meal: { amount: 100, basis: 'trip' } }], items: [] } };
  const m12 = meal([ap('頭份', 8)], { others: [given] });
  ok(J(m(m12)) === J({ amount: 0, basis: 'none', reason: '重複', hours_counted: 8 }) && m12.calc.warns.some((w) => w.code === 'meal_dup' && w.date === D16 && w.other_form === 'APV-OLD3'), 'M12 別張已給 → 0、meal_dup', m12.calc);
  // 申請餐費（已不支援）：那天別張已給 → 一樣是 claim_no_trip、餐費 0（不會因為重複而「變成可以」）
  const m12c = run({ body: { items: [{ k: 'meal_claim', date: D16 }, park(10)] }, others: [given] });
  ok(codes(m12c).includes('claim_no_trip') && m12c.calc.totals.meal === 0, '申請餐費那天別張已給 → 仍 claim_no_trip、餐費 0');
  // 別張那天餐費 0 → 不算已給
  ok(m(meal([ap('頭份', 8)], { others: [{ id: 'Z', body: { days: [{ date: D16, meal: { amount: 0 } }], items: [] } }] })).amount === 100, '別張那天餐費 0 → 不算重複');
}

// ============================================================
// 出差單快照時效（spec 4.4）
// ============================================================
{
  const p = { body: { items: [park(10)] } };
  ok(codes(run(Object.assign({}, p, { trips: {} }))).includes('trip_refresh'), '那天沒有快照 → trip_refresh');
  ok(codes(run(Object.assign({}, p, { trips: { [D16]: tripDay([], { fetched_at: NOW - 2 * 3600000 - 1 }) } }))).includes('trip_refresh'), '快照 2 小時＋1 毫秒前 → trip_refresh');
  ok(run(Object.assign({}, p, { trips: { [D16]: tripDay([], { fetched_at: NOW - 2 * 3600000 }) } })).errors.length === 0, '快照剛好 2 小時 → 可用');
  ok(codes(run(Object.assign({}, p, { trips: { [D16]: tripDay([], { fetched_at: 'abc' }) } }))).includes('trip_refresh'), '快照時間讀不懂 → trip_refresh');
  const st = (fr) => run(Object.assign({}, p, { trips: { [D16]: tripDay([], { fetched_at: NOW - MIN, fresh_at: fr }) } })).calc.warns.filter((w) => w.code === 'trip_stale').length;
  ok(st(NOW - MIN - 30 * MIN) === 1, '打卡端資料比快照早 30 分鐘 → trip_stale');
  ok(st(NOW - MIN - 29 * MIN) === 0, '早 29 分鐘 → 不標');
  ok(st(new Date(NOW - 40 * MIN).toISOString()) === 1, 'ISO 字串時間也認（早 39 分鐘 → trip_stale）');
  ok(st(null) === 1, '資料時間不明 → trip_stale');
  ok(codes(run(Object.assign({}, p, { trips: { [D16]: tripDay([], { state: 'weird' }) } }))).includes('trip_bad'), '快照狀態不認得 → trip_bad');
}

// ============================================================
// 日期、期限（今天 2026-12-20；期限 30 天 → 起日最早 2026-11-20）
// ============================================================
{
  const d = (from, to, o) => run(Object.assign({ body: { date_from: from, date_to: to, items: [park(10, { date: from })] } }, o || {}));
  ok(d('2026-11-20', '2026-11-20').errors.length === 0, '起日＝今天−30（11/20）→ 可以');
  ok(codes(d('2026-11-19', '2026-11-19')).includes('too_late'), '起日＝今天−31（11/19）→ too_late');
  ok(d('2026-11-19', '2026-11-19', { base_date: '2026-12-01', base_range: { date_from: '2026-11-19', date_to: '2026-11-19' } }).errors.length === 0, '再送：原單 12/01 送出、第 1 版也是 11/19 → 期限從 12/01 往前算，11/19 可以');
  ok(codes(d('2026-10-31', '2026-10-31', { base_date: '2026-12-01', base_range: { date_from: '2026-10-31', date_to: '2026-10-31' } })).includes('too_late'), '再送：原單 12/01 → 起日 10/31（−31）→ too_late');
  ok(codes(d('2026-11-19', '2026-11-19', { base_date: '2026-12-25', base_range: { date_from: '2026-11-19', date_to: '2026-11-19' } })).includes('bad_request'), '原單送出日在未來 → bad_request');
  // B2（2026-12-14 外部審查）：沿用原單送出日只限「同一趟」＝這次起訖日整段落在原單第 1 版的起訖日內；超出一天、或讀不到第 1 版 → 整張用今天
  //   今天 12/20、期限 30 → 新送最早 11/20；原單 12/01 送 → 最早 11/01
  const R = (f, t) => ({ base_date: '2026-12-01', base_range: { date_from: f, date_to: t } });
  ok(d('2026-11-15', '2026-11-16', R('2026-11-15', '2026-11-17')).errors.length === 0, 'B2 再送 11/15–11/16 在原單第 1 版 11/15–11/17 內 → 沿用 12/01 → 可以');
  ok(codes(d('2026-11-14', '2026-11-16', R('2026-11-15', '2026-11-17'))).includes('too_late'), 'B2 起日往前超出原單 1 天（11/14）→ 改用今天 → too_late');
  ok(codes(d('2026-11-15', '2026-11-18', R('2026-11-15', '2026-11-17'))).includes('too_late'), 'B2 迄日往後超出原單 1 天（11/18）→ 整張改用今天 → 起日 11/15 too_late');
  ok(codes(d('2026-11-15', '2026-11-15', { base_date: '2026-12-01' })).includes('too_late'), 'B2 讀不到原單第 1 版（沒給 base_range）→ 當新送 → too_late');
  ok(codes(d('2026-11-15', '2026-11-15', { base_date: '2026-12-01', base_range: { date_from: '2026-11-17', date_to: '2026-11-15' } })).includes('too_late'), 'B2 第 1 版起訖顛倒（壞資料）→ 當新送 → too_late');
  ok(d('2026-11-25', '2026-11-25', R('2026-11-01', '2026-11-02')).errors.length === 0, 'B2 超出原單範圍但以今天算仍在期限內（11/25）→ 照新送可以');
  // 報告重現例（換算到今天 12/20）：原單 11/19 送 11/19 → 退回 → 12/20 改成 11/07 再送 → 11/07 < 11/20 → too_late（借原單期限的話最早 10/20 會過）
  ok(codes(d('2026-11-07', '2026-11-07', { base_date: '2026-11-19', base_range: { date_from: '2026-11-19', date_to: '2026-11-19' } })).includes('too_late'), 'B2 重現例：退回單改成另一趟（日期在原單之前）→ too_late');
  ok(d('2026-11-19', '2026-11-19', { base_date: '2026-11-19', base_range: { date_from: '2026-11-19', date_to: '2026-11-19' } }).errors.length === 0, 'B2 重現例對照：同一趟補件（日期不變）→ 可以');
  ok(d('2026-12-20', '2026-12-20').errors.length === 0, '迄日＝今天 → 可以');
  ok(codes(d('2026-12-20', '2026-12-21')).includes('future_date'), '迄日＝明天 → future_date');
  ok(codes(d('2026-12-17', '2026-12-16')).includes('bad_date'), '迄日早於起日 → bad_date');
  ok(codes(d('2026-02-30', '2026-02-30')).includes('bad_date'), '2/30 不存在 → bad_date');
  const d31 = d('2026-11-20', '2026-12-20');
  ok(d31.errors.length === 0 && d31.calc.days.length === 31, '31 天（11/20–12/20）→ 可以、31 天列', d31.errors);
  ok(codes(d('2026-11-19', '2026-12-20', { base_date: '2026-12-10' })).includes('too_many_days'), '32 天 → too_many_days');
  ok(codes(run({ body: { items: [park(10, { date: D17 })] } })).includes('date_out'), '明細日期不在起訖內 → date_out');
  // 台北今天：UTC 12/19 16:30＝台北 12/20 00:30
  ok(sb.apvTravelToday_(Date.parse('2026-12-19T16:30:00Z')) === '2026-12-20' && sb.apvTravelToday_(Date.parse('2026-12-20T15:59:59Z')) === '2026-12-20', '今天用台北時間');
}

// ============================================================
// 6.4 整張：合計、上下限、查重、輸入值一律重算
// ============================================================
{
  // 確認頁示意：D1 1,512＋停車實付 300→240＋M1 100＝1,852
  const r = run({ body: { items: [drive('G1', true), park(300)] }, trips: { [D16]: tripDay([ap('頭份尚順店', 8)]) } });
  ok(r.errors.length === 0 && J(r.calc.totals) === J({ drive: 1512, transit: 0, park: 240, meal: 100, total: 1852 }) && r.amount === 1852, '確認頁示意 1,512＋240＋100＝1,852', r.calc && r.calc.totals);
  ok(J(Object.keys(r.calc)) === J(['v', 'date_from', 'date_to', 'desc', 'cfg', 'days', 'items', 'totals', 'warns']), 'calc 頂層欄位＝spec 1.3');
  ok(J(Object.keys(r.calc.days[0])) === J(['date', 'trip', 'meal']) && J(Object.keys(r.calc.days[0].trip)) === J(['state', 'fetched_at', 'fresh_at', 'rows']), 'days 形狀＝spec 1.3');
  // 多筆多天：12/16 開車 1,512＋台鐵 278；12/17 停車 240＋捷運 45＋餐費（頭份空白時數）100；12/18 查無出差單（以前可申請餐費 100，2026-12-16 起不行）
  //   ＝1,512＋278＋45＋240＋100＝2,175
  const multi = run({
    body: { date_to: D18, items: [drive('G1', true), tra('tra', '1210', '3300', 300), park(300, { date: D17 }), tra('metro', '', '', 45, { date: D17 })] },
    trips: { [D16]: tripDay([ap('台中美村', 8)]), [D17]: tripDay([ap('頭份', '')]), [D18]: NONE() }
  });
  ok(multi.errors.length === 0 && J(multi.calc.totals) === J({ drive: 1512, transit: 323, park: 240, meal: 100, total: 2175 }), '多筆多天（12/18 查無出差單不給餐費）→ 2,175', multi.calc && multi.calc.totals);
  // 前端塞的算好的值一律忽略
  const fake = run({ body: { amount: 999999, totals: { total: 999999 }, items: [Object.assign(drive('G1', true), { km10: 99999, amount: 99999, calc: { amount: 99999 } }), Object.assign(park(300), { granted: 300, calc: { granted: 300 } })] } });
  ok(fake.amount === 1752 && fake.calc.items[0].calc.amount === 1512 && fake.calc.items[1].calc.granted === 240 && fake.calc.items[0].amount === undefined && fake.calc.items[0].km10 === undefined, '前端塞 amount／km10／granted／calc → 全部忽略，照算 1,512＋240＝1,752');
  // dup_item（2026-12-14 審查 B1）：別張有效單同一天同一段路 → 這筆沒備註回 dup_need_note；有備註照算、標 dup_item
  const ob = { id: 'APV-OLD4', body: { days: [], items: [{ k: 'drive', date: D16, from: { text: ' 總 部 ' }, to: VEND, round: false, calc: { amount: 1 } }, { k: 'transit', date: D16, mode: 'tra', st_from: '1210', st_to: '3300', calc: { granted: 278 } }] } };
  const dupN = run({ body: { items: [drive('G1', true), tra('tra', '1210', '3300', 300), tra('tra', '3300', '1210', 300)] }, others: [ob] });
  ok(J(dupN.errors.map((e) => e.path + ':' + e.code)) === J(['items.0.note:dup_need_note', 'items.1.note:dup_need_note']) && dupN.calc.items[0].calc === null && dupN.calc.items[1].calc === null && dupN.calc.totals.total === 278, 'B1 跨單：同起訖開車（來回含別張的單程）、同向同區間台鐵沒備註 → 各回 dup_need_note、不進合計；反方向台鐵不算', dupN.errors);
  const dup = run({ body: { items: [drive('G1', true, { note: '下午再跑一趟' }), tra('tra', '1210', '3300', 300, { note: '回程又去' }), tra('tra', '3300', '1210', 300)] }, others: [ob] });
  const dw = dup.calc.warns.filter((w) => w.code === 'dup_item');
  ok(dup.errors.length === 0 && dw.length === 2 && dw[0].k === 'drive' && dw[1].k === 'transit' && dw.every((w) => w.other_form === 'APV-OLD4' && w.same_item === null) && dw[0].note === '下午再跑一趟' && dup.amount === 1512 + 278 + 278, 'B1 跨單有備註 → 照算、各標一次 dup_item（反方向不算）', dw);
  ok(dup.calc.items[0].calc.flags.includes('dup_item') && dup.calc.items[0].note === '下午再跑一趟' && !dup.calc.items[2].calc.flags.includes('dup_item'), 'B1 該筆旗標 dup_item、備註存進明細');
  ok(run({ body: { items: [drive('G1', true, { date: D16 })] }, others: [{ id: 'Y', body: { days: [], items: [Object.assign({}, ob.body.items[0], { date: D17 })] } }] }).calc.warns.length === 0, '別張同起訖但別天 → 不算');
  // 有錯的明細 calc＝null、不進合計
  const bad = run({ body: { items: [drive('G1', true), park(300, { file: '' })] } });
  ok(bad.calc.items[1].calc === null && bad.calc.totals.park === 0 && codes(bad).includes('need_file'), '有錯的明細 calc＝null、不進合計');
  // 筆數、事由、版本、種類
  // 2026-12-13 規則調整：明細 0–30 筆；0 筆時至少要有一天的餐費核給金額 > 0，否則回錯（不可送出合計 0 元的單）
  {
    const m0 = run({ body: { items: [] }, trips: { [D16]: tripDay([ap('頭份', 8)]) } });
    ok(m0.errors.length === 0 && m0.amount === 100 && m0.calc.items.length === 0 && m0.calc.totals.meal === 100 && m0.calc.totals.total === 100, '0 筆明細＋有已核准出差單（非直營 8 小時）→ 可送，合計＝餐費 100', m0.errors);
    const n0 = run({ body: { items: [] } });
    ok(codes(n0).includes('no_items_no_meal') && n0.errors.length === 1 && n0.amount === 0, '0 筆明細＋當天查無出差單 → 回錯 no_items_no_meal（只一個錯，不重複報 zero_total）', n0.errors);
    const d0 = run({ body: { items: [] }, trips: { [D16]: tripDay([ap('總部', 8)]) } });
    ok(codes(d0).includes('no_items_no_meal'), '0 筆明細＋當天出差單是直營地點（不給餐費）→ 回錯', d0.errors);
    const u0 = run({ body: { items: [] }, trips: { [D16]: tripDay([ap('頭份', 5)]) } });
    ok(codes(u0).includes('no_items_no_meal'), '0 筆明細＋未滿 6 小時（5 小時）→ 回錯', u0.errors);
    const o0 = run({ body: { items: [] }, trips: { [D16]: tripDay([ap('頭份', 8)]) }, others: [{ id: 'Z', body: { days: [{ date: D16, meal: { amount: 100, basis: 'trip' } }], items: [] } }] });
    ok(codes(o0).includes('no_items_no_meal') && o0.calc.days[0].meal.reason === '重複', '0 筆明細＋這天餐費別張單已給（meal_dup 變 0）→ 回錯', o0.errors);
    const bt = run({ body: { items: [{ k: 'meal_claim', date: D16 }] } });
    ok(codes(bt).includes('claim_no_trip') && bt.amount === 0, '只有「申請餐費」一筆（查無出差單）→ 不能送（claim_no_trip，以前可送 100）', bt.errors);
    const ni = run({ body: { items: 'x' } });
    ok(codes(ni).includes('bad_items'), 'items 不是陣列 → bad_items');
    // 合計 0：停車那天上限已被別張單用完 → 這筆核給 0、沒有餐費 → zero_total
    const z = run({ body: { items: [park(100)] }, others: [{ id: 'Z', body: { days: [], items: [{ k: 'park', date: D16, calc: { granted: 240 } }] } }] });
    ok(codes(z).includes('zero_total') && z.amount === 0, '有 1 筆停車但別張單已用滿當天上限 → 核給 0、合計 0 → 回錯 zero_total', z.errors);
  }
  ok(codes(run({ body: { items: Array.from({ length: 31 }, () => park(1)) } })).includes('bad_items'), '31 筆 → bad_items');
  ok(run({ body: { items: Array.from({ length: 30 }, (_, i) => park(1, { file: 'F' + i })) } }).errors.length === 0, '30 筆 → 可以');
  ok(codes(run({ body: { desc: '', items: [park(10)] } })).includes('bad_desc') && codes(run({ body: { desc: 'x'.repeat(201), items: [park(10)] } })).includes('bad_desc'), '事由空白／201 字 → bad_desc');
  ok(codes(run({ body: { v: 2, items: [park(10)] } })).includes('bad_request'), '版本不是 1 → bad_request');
  ok(codes(run({ body: { items: [{ k: 'hotel', date: D16 }] } })).includes('bad_item'), '不認得的明細種類 → bad_item');
  ok(codes(run({ body: { items: [{ k: 'meal_claim', date: D16, file: 'F1' }] } })).includes('no_file'), '申請餐費附照片 → no_file');
  ok(codes(run({ body: { items: [park(10)] }, now_ms: undefined })).includes('bad_request'), '沒給現在時間 → bad_request');
  ok(codes(run({ body: { items: [park(10)] }, emp: '' })).includes('bad_request'), '沒給送件人 → bad_request');
  // 合計上限 10,000,000：30 筆捷運各 100,000＝3,000,000 → 可以（實付上限擋住單筆）
  ok(run({ body: { items: Array.from({ length: 30 }, (_, i) => tra('metro', '', '', 100000, { file: 'F' + i, note: '第 ' + (i + 1) + ' 段' })) } }).amount === 3000000, '30 筆捷運各 100,000（同一天第二筆起帶備註）→ 3,000,000');
  // 旗標中文齊全
  ok(['manual_km', 'map_landmark', 'no_fare', 'cap_cut', 'no_trip_claim', 'trip_pending', 'trip_unavailable', 'trip_stale', 'dup_item', 'meal_dup'].every((k) => typeof sb.APV_TRAVEL_FLAG_LABEL[k] === 'string'), '旗標 10 個代碼都有中文');
}

// ============================================================
// 2026-12-14 外部審查第 1 輪修正（B1 同一段路、很少見① 手填失效、很少見② 時數邊界）
// ============================================================
{
  // B1 路段鍵：單程一個方向、來回兩個方向；大眾運輸有方向；停車、申請餐費不查重
  const L = (it) => J(sb.apvTravelItemLegs_(it));
  const kh = K(HQ), kv = K(VEND);
  const leg = (a, b) => 'drive|' + a + String.fromCharCode(62) + b;
  ok(L({ k: 'drive', from: HQ, to: VEND, round: false }) === J([leg(kh, kv)]), 'B1 開車單程 → 一個方向');
  ok(L({ k: 'drive', from: HQ, to: VEND, round: true }) === J([leg(kh, kv), leg(kv, kh)]), 'B1 開車來回 → 兩個方向');
  ok(L({ k: 'drive', from: { text: ' 總　部 ' }, to: VEND, round: false }) === L({ k: 'drive', from: HQ, to: VEND, round: false }), 'B1 地址比對鍵去空白（同 apvTravelPlaceKey_）');
  ok(L({ k: 'transit', mode: 'tra', st_from: '1210', st_to: '3300' }) === J(['transit|tra|1210' + String.fromCharCode(62) + '3300']) && L({ k: 'park' }) === '[]' && L({ k: 'meal_claim' }) === '[]' && L({ k: 'drive', from: {}, to: VEND }) === '[]', 'B1 大眾運輸有方向；停車、申請餐費、起訖不合格 → 不查重');
  // 單內：兩列查重表（第二列沒備註 → dup_need_note；有備註 → dup_item）
  const G = Object.assign({}, GEOS, { GBA: geo('GBA', VEND, HQ, 168000) });
  const ab = (round, o) => drive('G1', round, o);
  const baD = (round, o) => Object.assign({ k: 'drive', date: D16, from: VEND, to: HQ, round, geo_id: 'GBA' }, o || {});
  const dupOf = (items) => codes(run({ body: { items }, geos: G })).includes('dup_need_note');
  ok(dupOf([ab(true), ab(true)]), 'B1 單內：來回＋同一個來回 → 重複');
  ok(dupOf([ab(true), ab(false)]), 'B1 單內：來回＋同向單程 → 重複');
  ok(dupOf([ab(true), baD(false)]), 'B1 單內：來回＋反向單程 → 重複（來回已含回程）');
  ok(dupOf([ab(true), baD(true)]), 'B1 單內：A↔B 來回＋B↔A 來回 → 重複');
  ok(dupOf([ab(false), ab(false)]), 'B1 單內：同向單程兩筆 → 重複');
  ok(!dupOf([ab(false), baD(false)]), 'B1 單內：去程單程＋回程單程（反向）→ 正常去回，不算');
  ok(dupOf([ab(false), baD(false), ab(true)]), 'B1 單內：兩筆反向單程＋一筆來回 → 來回那筆重複');
  ok(!codes(run({ body: { date_to: D17, items: [ab(true), ab(true, { date: D17 })] }, geos: G, trips: { [D16]: NONE(), [D17]: NONE() } })).includes('dup_need_note'), 'B1 單內：同一段路但不同天 → 不算');
  ok(dupOf([tra('hsr', '1000', '1210', 300), tra('hsr', '1000', '1210', 300)]) && !dupOf([tra('hsr', '1000', '1210', 300), tra('tra', '1000', '1210', 300)]), 'B1 大眾運輸：同種類同向同站 → 重複；種類不同 → 不算');
  ok(!dupOf([tra('metro', '', '', 30, { file: 'M1' }), tra('metro', '', '', 30, { file: 'M2' })]), 'B1 捷運公車：同一天兩筆（各自的收據）不查重、不需備註（大腦 12-14 決定）');
  ok(codes(run({ body: { items: [tra('metro', '', '', 30, { file: 'M1' }), tra('metro', '', '', 30, { file: 'M1' })] }, geos: G })).includes('file_dup'), 'B1 捷運公車：同一張收據用兩筆 → 仍回 file_dup');
  sb.APV_TRAVEL_METRO_DUP = true;
  ok(dupOf([tra('metro', '', '', 30, { file: 'M1' }), tra('metro', '', '', 30, { file: 'M2' })]), 'B1 APV_TRAVEL_METRO_DUP 改 true → 捷運公車同天第二筆要備註（開關仍可用）');
  sb.APV_TRAVEL_METRO_DUP = false;
  ok(!dupOf([park(100), park(100)]), 'B1 停車不適用');
  const r2 = run({ body: { items: [ab(true), ab(true)] }, geos: G });
  ok(r2.errors.length === 1 && r2.errors[0].path === 'items.1.note' && /第 1 筆/.test(r2.errors[0].msg) && r2.calc.items[1].calc === null && r2.calc.totals.drive === 1512 && r2.amount === 1512, 'B1 單內沒備註：只回第 2 筆一個錯、第 2 筆不進合計（1,512 不是 3,024）', r2.errors);
  ok(codes(run({ body: { items: [ab(true), ab(true, { note: '　 ' })] }, geos: G })).includes('dup_need_note'), 'B1 備註只有空白 → 當沒填');
  const r3 = run({ body: { items: [ab(true), ab(true, { note: '下午又跑一趟送樣品' })] }, geos: G });
  const w3 = r3.calc.warns.filter((w) => w.code === 'dup_item');
  ok(r3.errors.length === 0 && r3.amount === 3024 && r3.calc.items[1].calc.flags.includes('dup_item') && !r3.calc.items[0].calc.flags.includes('dup_item') && w3.length === 1 && w3[0].item === 1 && w3[0].same_item === 0 && w3[0].other_form === '' && w3[0].note === '下午又跑一趟送樣品', 'B1 單內有備註 → 照算 3,024、第 2 筆 dup_item、warns 一筆（同單第 1 筆、帶備註）', r3.calc && r3.calc.warns);
  // 跨單：作廢、退回的單呼叫端本來就不傳進 others（mock 測試 N3 驗）；這裡驗「別張」與「再送時原單 id 排除」
  const oth = [{ id: 'APV-X1', body: { days: [], items: [{ k: 'drive', date: D16, from: VEND, to: HQ, round: false, calc: { amount: 1 } }] } }];
  ok(codes(run({ body: { items: [ab(true)] }, geos: G, others: oth })).includes('dup_need_note'), 'B1 跨單：別張有反向單程、這張來回 → 重複（來回含那段）');
  ok(!codes(run({ body: { items: [ab(false)] }, geos: G, others: oth })).includes('dup_need_note'), 'B1 跨單：別張反向單程、這張去程單程 → 不算');
  ok(!codes(run({ body: { items: [ab(true)] }, geos: G, others: oth, form_id: 'APV-X1' })).includes('dup_need_note'), 'B1 再送時原單自己（form_id）不跟自己比');
}
{
  // 很少見①：失敗紀錄被標 superseded（同起訖之後查得到）→ 不能手填
  const gs = Object.assign({}, GEOS, { GS: geo('GS', { text: 'C地' }, { text: 'D地' }, null, { status: 'not_found', superseded: true }) });
  const it = (id) => [{ k: 'drive', date: D16, from: { text: 'C地' }, to: { text: 'D地' }, round: true, manual_km: 30, geo_fail_id: id }];
  const r = run({ body: { items: it('GS') }, geos: gs });
  ok(codes(r).includes('manual_not_allowed') && r.errors.some((e) => e.path === 'items.0.geo_fail_id' && /重新查/.test(e.msg)), '手填：失敗紀錄已失效（之後同起訖查得到）→ manual_not_allowed、提示重新查', r.errors);
  ok(run({ body: { items: it('GF') }, geos: gs }).errors.length === 0, '手填：沒失效的失敗紀錄照常可用');
}
{
  // 很少見②：時數不先四捨五入再比；只有 null／undefined／空字串／0 是整天；負數、非數字 → trip_bad
  const meal = (rows) => run({ body: { items: [park(10)] }, trips: { [D16]: tripDay(rows) } });
  const amt = (h) => meal([ap('頭份', h)]).calc.days[0].meal.amount;
  ok(amt(5.99) === 0 && amt(5.995) === 0 && amt(5.999) === 0 && amt('5.999') === 0 && amt(6) === 100 && amt('6.00') === 100 && amt(6.001) === 100, '時數邊界：5.99／5.995／5.999（含字串）→ 0；6／6.00／6.001 → 100');
  ok(meal([ap('頭份', 5.999)]).calc.days[0].meal.hours_counted === 5.99, '5.999 小時記成 5.99（無條件捨去，不會變 6.00）');
  ok(meal([ap('頭份', 5.995), ap('竹北', 0.004)]).calc.days[0].meal.amount === 0, '兩段 5.995＋0.004＝5.999 → 0');
  ok(meal([ap('頭份', 3.1), ap('竹北', 2.9)]).calc.days[0].meal.amount === 100 && meal([ap('頭份', 0.7), ap('竹北', 0.1), ap('新竹', 5.2)]).calc.days[0].meal.amount === 100, '浮點誤差（3.1＋2.9、0.7＋0.1＋5.2 算出來 5.999999…）仍算 6 → 100');
  ok(amt(null) === 100 && amt(undefined) === 100 && amt('') === 100 && amt(0) === 100 && amt('0') === 100 && amt('0.0') === 100, 'null／undefined／空字串／0／"0"／"0.0" → 整天 100');
  ok(amt(0.004) === 0 && meal([ap('頭份', 0.004)]).calc.days[0].meal.reason === '未滿 6 小時', '0.004 小時不是 0 → 不當整天（以前四捨五入成 0 會變整天）');
  const bad = (h) => codes(meal([ap('頭份', h)])).includes('trip_bad');
  ok(bad(-1) && bad('-1') && bad(-0.5) && bad('abc') && bad('  ') && bad('6h') && bad(NaN) && bad(Infinity) && bad(true) && bad({}) && bad(24.5), '負數、負數字串、非數字、只有空白、NaN、Infinity、布林、物件、超過 24 → trip_bad（不當成沒填）');
}

{
  // 第 2 輪 B1：收據照片以「內容雜湊」防重（同一張照片上傳兩次＝兩個檔號、同一個雜湊）
  const H1 = shaOfId('same-photo-1'), H2 = shaOfId('same-photo-2');
  const m1 = (file, o) => tra('metro', '', '', 60, Object.assign({ file }, o || {}));
  // 單內：兩個不同檔號、同一個雜湊
  const r = run({ body: { items: [m1('FA'), m1('FB')] }, file_sha: { FA: H1, FB: H1 } });
  ok(codes(r).includes('file_dup') && r.errors.some((e) => e.path === 'items.1.file' && /第 1 筆/.test(e.msg)) && r.calc.items[1].calc === null && r.calc.totals.transit === 60, 'R2-B1 同一單兩個檔號、同一雜湊 → 第 2 筆 file_dup（訊息指出第 1 筆）、不進合計（60 不是 120）', r.errors);
  ok(run({ body: { items: [m1('FA'), m1('FB')] }, file_sha: { FA: H1, FB: H2 } }).errors.length === 0, 'R2-B1 兩張不同照片（雜湊不同）→ 可送');
  // 停車與台鐵用同一張照片也擋（跨種類）
  ok(codes(run({ body: { items: [park(100, { file: 'FA' }), tra('tra', '1210', '3300', 100, { file: 'FB' })] }, file_sha: { FA: H1, FB: H1 } })).includes('file_dup'), 'R2-B1 停車與台鐵用同一張照片 → file_dup');
  // 跨單：本人其他有效單已用過同一雜湊（照片重新上傳＝新檔號）
  const oth = (id, file, extra) => ({ id, body: { days: [], items: [{ k: 'transit', date: D17, mode: 'metro', paid: 60, file, calc: { granted: 60 } }] } });
  const x = run({ body: { items: [m1('FN')] }, others: [oth('APV-OLD1', 'FO')], file_sha: { FN: H1, FO: H1 } });
  ok(codes(x).includes('file_dup') && x.errors.some((e) => e.path === 'items.0.file' && /APV-OLD1/.test(e.msg)), 'R2-B1 跨單：別張有效單已用同一雜湊 → file_dup、訊息寫出是哪張單', x.errors);
  ok(run({ body: { items: [m1('FN')] }, others: [oth('APV-OLD1', 'FO')], file_sha: { FN: H1, FO: H2 } }).errors.length === 0, 'R2-B1 跨單：不同照片 → 可送');
  ok(run({ body: { items: [m1('FN')] }, others: [oth('APV-OLD1', 'FO')], file_sha: { FN: H1, FO: H1 }, form_id: 'APV-OLD1' }).errors.length === 0, 'R2-B1 再送時排除原單自己（form_id）→ 可送');
  // 舊檔沒有雜湊：不放行
  const miss = run({ body: { items: [m1('FN')] }, file_sha: {} });
  ok(codes(miss).includes('file_hash_missing') && miss.errors.length === 1 && miss.calc.items[0].calc === null, 'R2-B1 這張單的收據查不到雜湊 → file_hash_missing（不當成不重複放行）', miss.errors);
  ok(codes(run({ body: { items: [m1('FN')] }, file_sha: { FN: '' } })).includes('file_hash_missing') && codes(run({ body: { items: [m1('FN')] }, file_sha: { FN: 'xyz' } })).includes('file_hash_missing'), 'R2-B1 雜湊空白、格式不對 → 同樣 file_hash_missing');
  ok(codes(run({ body: { items: [m1('FN')] }, file_sha: undefined })).includes('file_hash_missing'), 'R2-B1 呼叫端沒傳 file_sha → 一律擋（不能因為沒傳就略過）');
  const om = run({ body: { items: [m1('FN')] }, others: [oth('APV-OLD1', 'FO')], file_sha: { FN: H1 } });
  ok(codes(om).includes('other_form_bad') && om.errors.some((e) => e.path === 'others.0' && /APV-OLD1/.test(e.msg)), 'R2-B1 別張有效單的收據查不到雜湊 → other_form_bad（不放行）', om.errors);
  ok(run({ body: { items: [drive('G1', true)] }, others: [oth('APV-OLD1', 'FO')], file_sha: {} }).errors.some((e) => e.code === 'other_form_bad'), 'R2-B1 即使這張單沒有收據，別張查不到雜湊也擋（無法確認）');
  // 大寫雜湊視為同一個
  ok(codes(run({ body: { items: [m1('FA'), m1('FB')] }, file_sha: { FA: H1, FB: H1.toUpperCase() } })).includes('file_dup'), 'R2-B1 雜湊大小寫不影響比對');
}
{
  // 第 2 輪 很少見②（平台端）：mini 標 hours_raw_bad 的已核准列一律 trip_bad（優先於時數值本身）；非已核准列不影響
  const meal = (rows) => run({ body: { items: [park(10)] }, trips: { [D16]: tripDay(rows) } });
  const bad = (r) => Object.assign({}, r, { hours_raw_bad: true });
  ok(codes(meal([bad(ap('頭份', '0'))])).includes('trip_bad') && codes(meal([bad(ap('頭份', 0))])).includes('trip_bad') && codes(meal([bad(ap('頭份', ''))])).includes('trip_bad') && codes(meal([bad(ap('頭份', 8))])).includes('trip_bad'), 'R2 hours_raw_bad：值是 "0"、0、空、8 都 trip_bad（旗標優先）');
  ok(codes(meal([bad(ap('頭份', '?'))])).includes('trip_bad') && codes(meal([bad(ap('頭份', '   '))])).includes('trip_bad'), 'R2 hours_raw_bad：mini 傳的標記 "?"、只含空白 → trip_bad');
  ok(meal([ap('頭份', '0')]).calc.days[0].meal.amount === 100 && meal([ap('頭份', 0)]).calc.days[0].meal.amount === 100, 'R2 沒有旗標：字串 "0" 與數字 0 仍視為整天（主管規則）');
  ok(['9'.repeat(309), 'Infinity', '1e999', Infinity, -Infinity, NaN].every((h) => codes(meal([ap('頭份', h)])).includes('trip_bad')), 'R3 平台端：時數轉出來不是有限數字（309 個 9、"Infinity"、"1e999"、±Infinity、NaN），沒有旗標也 trip_bad');
  const mixed = meal([ap('頭份', 8), bad(pend('頭份', -1))]);
  ok(mixed.errors.length === 0 && mixed.calc.days[0].meal.amount === 100, 'R2 審核中的壞時數列不影響（平台只判斷已核准列）', mixed.errors);
  const v = meal([bad(ap('頭份', 8))]);
  ok(v.calc.days[0].trip === null || v.errors.some((e) => e.path === 'days.' + D16 && e.code === 'trip_bad'), 'R2 trip_bad 的路徑是那一天');
  const keep = meal([bad(pend('頭份', -1)), ap('竹北', 8)]);
  ok(keep.calc.days[0].trip.rows.some((r) => r.hours_raw_bad === true) && keep.calc.days[0].trip.rows.some((r) => !('hours_raw_bad' in r)), 'R2 快照保留旗標：只有壞的那列帶 hours_raw_bad，正常列不帶');
}
{
  // 第 2 輪 #7：退回後再送，跟上一版比有哪幾類變了
  const base = { date_from: D16, date_to: D17, desc: '甲出差', items: [
    { k: 'drive', date: D16, from: HQ, to: VEND, round: true, calc: { amount: 1 } },
    { k: 'transit', date: D16, mode: 'tra', st_from: '1210', st_to: '3300', paid: 300, file: 'F1', calc: {} },
    { k: 'park', date: D17, paid: 100, file: 'F2', calc: {} }] };
  const cp = (f) => { const b = JSON.parse(JSON.stringify(base)); f(b); return b; };
  const ch = (f) => sb.apvTravelResubmitChanges_(base, cp(f));
  ok(J(ch(() => {})) === '[]', 'R2#7 完全沒變 → 空（不加旗標）');
  ok(J(ch((b) => { b.items.reverse(); })) === '[]', 'R2#7 只調換明細順序 → 沒變');
  ok(J(ch((b) => { b.items[0].note = '補充'; b.items[1].file = 'FX'; b.items[1].calc = { granted: 1 }; })) === '[]', 'R2#7 只改備註、收據檔號、算出來的金額 → 沒變');
  ok(J(ch((b) => { b.date_to = D18; })) === '["range"]', 'R2#7 起訖日變 → range');
  ok(J(ch((b) => { b.desc = '乙出差'; })) === '["desc"]' && J(ch((b) => { b.desc = ' 甲出差 '; })) === '[]', 'R2#7 事由變 → desc（前後空白不算）');
  ok(ch((b) => { b.items.pop(); }).includes('count') && ch((b) => { b.items.push({ k: 'meal_claim', date: D16 }); }).includes('count') && J(ch((b) => { b.items.pop(); })) === '["count"]', 'R2#7 少一筆（停車那筆）→ count（第 3 輪起：多出或少掉的明細只報 count，不連帶報 date、mode、paid）；多一筆申請餐費 → 含 count');
  ok(J(ch((b) => { b.items[2].date = D16; })) === '["date"]', 'R2#7 只改某筆日期 → date');
  ok(J(ch((b) => { b.items[1].mode = 'hsr'; })) === '["mode"]', 'R2#7 台鐵改高鐵 → mode');
  ok(J(ch((b) => { b.items[1].st_to = '1000'; })) === '["route"]' && J(ch((b) => { b.items[0].round = false; })) === '["route"]' && J(ch((b) => { b.items[0].to = { text: '別的廠商' }; })) === '["route"]', 'R2#7 起訖站、開車單程改來回、開車終點 → route');
  ok(J(ch((b) => { b.items[1].paid = 310; })) === '["paid"]' && J(ch((b) => { b.items[2].paid = 90; })) === '["paid"]', 'R2#7 實付金額（交通、停車）→ paid');
  ok(J(ch((b) => { b.desc = 'x'; b.items[1].paid = 1; b.date_from = D17; })) === '["range","desc","paid"]', 'R2#7 多類同時變 → 依序全列');
  ok(J(sb.apvTravelResubmitChanges_(null, base)) === '["unknown"]' && J(sb.apvTravelResubmitChanges_({}, base)) === '["unknown"]', 'R2#7 上一版讀不到 → unknown（保守提示）');
  // 第 3 輪：再送加一筆交通，只報 count（以前連帶報 date、mode、route、paid）；加一筆＋改另一筆金額 → count、paid
  ok(J(ch((b) => { b.items.push({ k: 'transit', date: D17, mode: 'hsr', st_from: '1000', st_to: '1210', paid: 500, file: 'F9', calc: {} }); })) === '["count"]', 'R3 再送加一筆高鐵 → 只報 count（route 不多報）');
  ok(J(ch((b) => { b.items.push({ k: 'park', date: D17, paid: 60, file: 'F9', calc: {} }); b.items[1].paid = 310; })) === '["count","paid"]', 'R3 加一筆停車＋改台鐵實付 → count、paid');
}
{
  // 第 3 輪擋項：比整筆明細（日期＋種類＋起訖＋實付的組合）的多重集合，不是四欄各自排序
  const pk = (date, paid, file) => ({ k: 'park', date, paid, file, note: '', calc: { granted: 0 } });
  const prev = { date_from: D16, date_to: D17, desc: '甲出差', items: [pk(D16, 200, 'F1'), pk(D16, 100, 'F2'), pk(D17, 40, 'F3')] };
  const nx = (items, o) => Object.assign({ date_from: D16, date_to: D17, desc: '甲出差', items }, o || {});
  const ch = (items) => sb.apvTravelResubmitChanges_(prev, nx(items));
  // 審查報告的重現：200 那筆改到第二天、40 那筆改到第一天（日期、金額各自排序後都一樣）
  ok(J(ch([pk(D17, 200, 'F1'), pk(D16, 100, 'F2'), pk(D16, 40, 'F3')])) === '["date","paid"]', 'R3 200／100／40 互換日期 → 有變（date、paid：只改日期或只改金額都說得通，兩個都列）');
  ok(J(ch([pk(D17, 40, 'F3'), pk(D16, 200, 'F1'), pk(D16, 100, 'F2')])) === '[]' && J(ch([pk(D16, 100, 'F2'), pk(D17, 40, 'F3'), pk(D16, 200, 'F1')])) === '[]', 'R3 只換排列順序 → 不算變');
  const twin = { date_from: D16, date_to: D17, desc: '甲出差', items: [pk(D16, 100, 'F1'), pk(D16, 100, 'F2'), pk(D17, 40, 'F3')] };
  ok(J(sb.apvTravelResubmitChanges_(twin, nx([pk(D16, 100, 'F2'), pk(D16, 100, 'F1'), pk(D17, 40, 'F3')]))) === '[]', 'R3 兩筆完全相同的明細（只有收據檔號不同）互換 → 不算變');
  ok(J(sb.apvTravelResubmitChanges_(twin, nx([pk(D16, 100, 'F1'), pk(D17, 100, 'F2'), pk(D17, 40, 'F3')]))) === '["date"]', 'R3 兩筆相同的明細只改其中一筆日期 → date（相同明細照次數算）');
  ok(J(ch([pk(D17, 200, 'F1'), pk(D16, 100, 'F2'), pk(D17, 90, 'F3')])) === '["date","paid"]', 'R3 改一筆的日期（200 改到第二天）＋另一筆的金額（40 改 90）→ date、paid');
  ok(J(ch([pk(D16, 200, 'F1'), pk(D16, 100, 'F2'), pk(D17, 40, 'F3')])) === '[]' && J(ch([pk(D16, 200, 'F1'), pk(D17, 100, 'F2'), pk(D17, 40, 'F3')])) === '["date"]', 'R3 沒變 → 空；只改一筆日期 → date');
  // 不同種類互換日期：停車與台鐵（種類、起訖、實付綁在一起）
  const tr = (date, paid) => ({ k: 'transit', date, mode: 'tra', st_from: '1210', st_to: '3300', paid, file: 'FT', calc: {} });
  const pv2 = { date_from: D16, date_to: D17, desc: 'x', items: [tr(D16, 300), pk(D17, 40, 'F3')] };
  const r2 = sb.apvTravelResubmitChanges_(pv2, nx([tr(D17, 300), pk(D16, 40, 'F3')], { desc: 'x' }));
  ok(r2.length > 0 && r2.includes('date'), 'R3 台鐵與停車互換日期 → 有變（含 date）', r2);
  // 保證：明細的多重集合不同 → 一定不是空；只是重排 → 一定是空（固定種子亂數 2000 組）
  let seed = 12345;
  const rnd = (n) => {   // mulberry32（固定種子，可重現）
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296 * n) | 0;
  };
  const mk = () => {
    const k = rnd(3), date = [D16, D17][rnd(2)], paid = [40, 100, 200][rnd(3)];
    return k === 0 ? pk(date, paid, 'F') : k === 1 ? Object.assign(tr(date, paid), { mode: ['tra', 'hsr'][rnd(2)] }) : { k: 'drive', date, from: { text: 'A' }, to: { text: ['B', 'C'][rnd(2)] }, round: rnd(2) === 0, calc: {} };
  };
  const tkey = (it) => J([it.date, it.k, it.mode || '', it.st_from || '', it.st_to || '', it.from ? it.from.text : '', it.to ? it.to.text : '', it.round === true, it.k === 'drive' ? '' : Number(it.paid)]);
  const msEq = (a, b) => J(a.map(tkey).sort()) === J(b.map(tkey).sort());
  let bad = 0, firstBad = null, nChanged = 0, nSame = 0, nSwapHidden = 0;
  for (let t = 0; t < 2000; t++) {
    const a = Array.from({ length: 1 + rnd(4) }, mk);
    let b = JSON.parse(J(a));
    const op = rnd(4);
    if (op === 0) b.reverse();
    else if (op === 1 && b.length > 1) { const i = rnd(b.length), j = rnd(b.length); const d = b[i].date; b[i].date = b[j].date; b[j].date = d; }
    else if (op === 2) b[rnd(b.length)] = mk();
    else if (op === 3 && b.length > 1) { const i = rnd(b.length), j = rnd(b.length); const p = b[i].paid; b[i].paid = b[j].paid; b[j].paid = p; }
    const res = sb.apvTravelResubmitChanges_({ date_from: D16, date_to: D17, desc: 'x', items: a }, { date_from: D16, date_to: D17, desc: 'x', items: b });
    const same = msEq(a, b);
    if (same) nSame++; else nChanged++;
    // 各欄各自排序後都一樣、但整筆不一樣＝舊比法會漏的情境
    if (!same && ['date', 'k', 'mode', 'paid'].every((f) => J(a.map((x) => String(x[f])).sort()) === J(b.map((x) => String(x[f])).sort()))) nSwapHidden++;
    if ((same ? res.length !== 0 : res.length === 0) && !bad++) firstBad = { a, b, res };
  }
  ok(bad === 0 && nChanged > 500 && nSame > 300 && nSwapHidden > 50, 'R3 亂數 2000 組：明細有變一定回非空、只重排一定回空（有變 ' + nChanged + '、沒變 ' + nSame + '、其中各欄各自排序看不出來的 ' + nSwapHidden + '）', firstBad);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
