// node test/apv-travel-front.test.mjs —— 差旅餐費（type＝travel）前端純函式檢查（docs/approvals/travel-spec.md 第 8、9、14.2 節；C 包）
// 範圍：travel-state（組 body、日期、站名、本機檢查、後端錯誤分組、草稿、改完再送帶入）、travel-cards（明細算式、旗標中文、XSS、卡片黃色提示）、
// lib（種類／CSV／草稿）、tcfg（設定表單範圍與差異）、travel-net（兩個 svc 路由的請求形狀與失敗）。全部假資料（測試甲、DZY9xx）。
// 前端不算錢：這裡的「金額」全部是假後端回應裡寫死的值，測試只確認前端原樣顯示、不自己算。畫面互動見 test/e2e/e2e_apv_travel_front.py。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

class MemoryStorage {
  constructor() { this._m = new Map(); }
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }
  setItem(k, v) { this._m.set(k, String(v)); }
  removeItem(k) { this._m.delete(k); }
}
globalThis.localStorage = new MemoryStorage();

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = await import('../modules/approvals/lib.js');
const st = await import('../modules/approvals/travel-state.js');
const tc = await import('../modules/approvals/travel-cards.js');
const cards = await import('../modules/approvals/cards.js');
const net = await import('../modules/approvals/travel-net.js');
const tcfg = await import('../modules/approvals/views/tcfg.js');
const { esc, datetime } = await import('../platform/fmt.js');
const fmt = { esc, datetime };

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });

// ── 1. 種類、標籤、草稿 ───────────────────────────────
{
  ok(lib.TYPES.some((t) => t.id === 'travel' && t.name === '差旅餐費'), 'TYPES 有差旅餐費');
  ok(lib.TYPE_LABEL.travel === '差旅餐費' && lib.PAY_TYPES.includes('travel') && lib.REMIT_TYPES.includes('travel') && lib.DRAFT_TYPES.includes('travel'), 'TYPE_LABEL／PAY／REMIT／DRAFT 都含 travel');
  eq(lib.TYPES.filter((t) => t.id !== 'travel').map((t) => t.id), ['advance', 'unitpay', 'personnel'], '既有三種（個人代墊、單位請款、人事異動）原樣在');
  eq(lib.REMIT_TYPES.slice(0, 2), ['advance', 'unitpay'], '既有匯款種類順序不變');
  ok(lib.whereText({ status: 'handling', type: 'travel' }) === '已核准，等財務部匯款', '差旅單簽完＝等財務部匯款（跟個人代墊同）');
  const stg = new MemoryStorage();
  ok(lib.saveDraft(stg, 'u1', 'travel', { desc: 'x' }) && lib.loadDraft(stg, 'u1', 'travel').desc === 'x', '差旅單可存草稿');
}

// ── 2. 字串格式化（只改字串、不運算）────────────────────
{
  eq([lib.fmtTenth(1680), lib.fmtTenth(5), lib.fmtTenth(234), lib.fmtTenth(0)], ['168.0', '0.5', '23.4', '0.0'], 'km10 → 公里字串');
  eq([lib.fmtHundredth(450), lib.fmtHundredth(500), lib.fmtHundredth(5), lib.fmtHundredth(1000), lib.fmtHundredth(1)], ['4.5', '5', '0.05', '10', '0.01'], 'rate_c → 每公里元數字串');
  eq([lib.fmtTenth(1.5), lib.fmtTenth('x'), lib.fmtHundredth(undefined)], ['', '', ''], '不是整數回空字串（不亂猜）');
  eq([lib.rateToC('4.5'), lib.rateToC('5'), lib.rateToC('0.01'), lib.rateToC('100'), lib.rateToC('4.55')], [450, 500, 1, 10000, 455], '設定頁費率 → rate_c（只拆字串）');
  eq([lib.rateToC('0'), lib.rateToC('100.01'), lib.rateToC('4.555'), lib.rateToC(''), lib.rateToC('abc'), lib.rateToC('-1')], [null, null, null, null, null, null], '費率超出 0.01～100／超過 2 位小數／不是數字 → null');
}

// ── 3. 日期、站名 ─────────────────────────────────────
{
  eq(st.daysBetween('2026-12-16', '2026-12-16'), ['2026-12-16'], '一天');
  eq(st.daysBetween('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'], '跨年');
  eq(st.daysBetween('2026-02-27', '2026-03-02'), ['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02'], '跨月（2 月 28 天）');
  ok(st.daysBetween('2026-12-01', '2026-12-31').length === 31 && st.rangeProblem('2026-12-01', '2026-12-31', '2026-12-31') === '', '31 天可以');
  ok(st.daysBetween('2026-12-01', '2027-01-01').length > 31 && /最多 31 天/.test(st.rangeProblem('2026-12-01', '2027-01-01', '2027-01-05')), '32 天被擋');
  ok(st.daysBetween('2026-12-17', '2026-12-16').length === 0 && /不能早於/.test(st.rangeProblem('2026-12-17', '2026-12-16', '2026-12-20')), '迄日早於起日被擋');
  ok(/未來/.test(st.rangeProblem('2026-12-20', '2026-12-21', '2026-12-18')), '未來日期被擋（後端另驗期限）');
  ok(st.validDate('2028-02-29') && !st.validDate('2026-02-29') && !st.validDate('2026-13-01') && !st.validDate(''), 'validDate');
  const stations = [['1000', '臺北'], ['1210', '新竹'], ['3300', '臺中']];
  eq([st.resolveStation('新竹', stations), st.resolveStation(' 台北 ', stations), st.resolveStation('臺中', stations), st.resolveStation('3300', stations), st.resolveStation('竹北', stations), st.resolveStation('', stations)], ['1210', '1000', '3300', '3300', '', ''], '站名 → 站代碼（台／臺通用、找不到回空）');
  ok(st.stationNameOf('1210', stations) === '新竹' && st.stationNameOf('9999', stations) === '9999', '站代碼 → 站名；不認得就顯示代碼');
}

// ── 4. 組 body（契約 1.2）：只送輸入，不送算好的值 ───────────
const TODAY = '2026-12-18';
function sampleState() {
  const S = st.newState(TODAY);
  S.date_from = '2026-12-16'; S.date_to = '2026-12-17'; S.desc = ' 新人訓練 ';
  const d = st.newItem('transit', '2026-12-16');                      // 開車 地圖
  d.from = { mode: 'text', text: ' 總部 ', lm: '', lmName: '' }; d.to = { mode: 'lm', text: '', lm: 'LM1', lmName: '某廠商' }; d.round = true;
  d.geo = { key: st.geoKey(d), state: 'ok', id: 'G001', status: 'ok', km10: 1680, from_label: '總部', to_label: '某廠商' };
  const p = st.newItem('park', '2026-12-16'); p.paid = '300'; p.file = 'F1'; p.note = ' 地下停車場 ';
  const t = st.newItem('transit', '2026-12-17'); t.tmode = 'tra'; t.st_from = '1210'; t.st_to = '3300'; t.paid = '300'; t.file = 'F2';
  const m = st.newItem('transit', '2026-12-17'); m.tmode = 'metro'; m.paid = '45'; m.file = 'F3'; m.st_from = 'x'; m.st_to = 'y';
  S.items.push(d, p, t, m);
  S.claims = ['2026-12-17', '2026-12-30'];   // 2026-12-16 起前端不再有這個欄位；故意留著驗「就算狀態被塞了舊欄位，buildBody 也絕不送 meal_claim」
  return { S, d, p, t, m };
}
{
  const { S, d } = sampleState();
  const b = st.buildBody(S);
  eq(b, {
    v: 1, date_from: '2026-12-16', date_to: '2026-12-17', desc: '新人訓練',
    items: [
      { k: 'drive', date: '2026-12-16', from: { text: '總部' }, to: { lm: 'LM1' }, round: true, geo_id: 'G001' },
      { k: 'park', date: '2026-12-16', paid: 300, file: 'F1', note: '地下停車場' },
      { k: 'transit', date: '2026-12-17', mode: 'tra', st_from: '1210', st_to: '3300', paid: 300, file: 'F2' },
      { k: 'transit', date: '2026-12-17', mode: 'metro', paid: 45, file: 'F3' }
    ]
  }, 'body 形狀照契約 1.2（來回、地標、停車、台鐵、捷運不帶站；不再有申請餐費 meal_claim，就算狀態裡殘留舊 claims 也不送）');
  ok(!/meal_claim/.test(JSON.stringify(b)), '送單 body 不含 meal_claim（餐費只由後端依已核准出差單判斷）');
  const text = JSON.stringify(b);
  ok(!/amount|km10|granted|cap|total|rate/.test(text), 'body 沒有任何前端算的金額／公里／上限／合計欄位');
  eq(st.filesOf(S), ['F1', 'F2', 'F3'], '要附的照片檔號＝交通與停車每筆 1 張，照明細順序');
  // 起訖改了 → 舊的地圖結果作廢，不帶 geo_id
  d.to = { mode: 'text', text: '別的地方', lm: '', lmName: '' };
  ok(!st.geoCurrent(d) && !('geo_id' in st.itemBody(d)), '改了終點：geo_id 不再帶');
}
{
  // 手填公里：只有地圖查詢失敗（有紀錄）才帶 manual_km＋geo_fail_id
  const d = st.newItem('transit', '2026-12-16');
  d.from = { mode: 'text', text: 'A', lm: '', lmName: '' }; d.to = { mode: 'text', text: 'B', lm: '', lmName: '' };
  d.geo = { key: st.geoKey(d), state: 'fail', id: 'G002', status: 'not_found' };
  d.manual = '30';
  eq(st.itemBody(d), { k: 'drive', date: '2026-12-16', from: { text: 'A' }, to: { text: 'B' }, round: true, manual_km: 30, geo_fail_id: 'G002' }, '地圖查不到＋手填 30 公里：帶 manual_km 與失敗紀錄號');
  d.manual = '30.55';
  ok(st.manualKm(d) === null && !('manual_km' in st.itemBody(d)), '手填超過 1 位小數：不帶');
  d.manual = '501';
  ok(st.manualKm(d) === null, '手填超過 500：不接受');
  d.manual = '0.1';
  ok(st.manualKm(d) === 0.1, '手填 0.1 可以（下限）');
  d.geo = { key: st.geoKey(d), state: 'error', msg: 'x' };
  ok(!('manual_km' in st.itemBody(d)), '連不上路由（沒有後端紀錄）：就算填了公里也不帶（不能跳過地圖）');
}

{
  // 2026-12-30：開車騎車可附收據（選填）
  const { S, d } = sampleState();
  d.file = 'FD';
  eq(st.itemBody(d), { k: 'drive', date: '2026-12-16', from: { text: '總部' }, to: { lm: 'LM1' }, round: true, geo_id: 'G001', file: 'FD' }, '開車附了收據：body 帶 file');
  eq(st.filesOf(S), ['FD', 'F1', 'F2', 'F3'], '要附的照片檔號含開車收據，照明細順序');
  eq(st.localProblems(S, TODAY), [], '開車附了收據：沒有本機問題');
  d.file = '';
  ok(!('file' in st.itemBody(d)) && st.localProblems(S, TODAY).length === 0, '開車沒附收據：不帶 file、也不擋送出');
  const back = st.stateFromBody({ date_from: '2026-12-16', date_to: '2026-12-16', desc: 'x', items: [{ k: 'drive', date: '2026-12-16', from: { text: 'A' }, to: { text: 'B' }, round: true, geo_id: 'G001', file: 'FD', calc: { km10: 10 } }] }, {});
  ok(back.items[0].file === 'FD' && st.itemBody(back.items[0]).file === 'FD', '改完再送：開車收據帶回');
}

// ── 5. 本機檢查 ───────────────────────────────────────
{
  const { S, p, t, m, d } = sampleState();
  eq(st.localProblems(S, TODAY), [], '完整的單沒有本機問題');
  p.file = '';
  ok(st.localProblems(S, TODAY).some((x) => x.uid === p.uid && /停車一定要附收據/.test(x.msg)), '停車沒附收據：擋');
  p.file = 'F1'; t.file = '';
  ok(st.localProblems(S, TODAY).some((x) => x.uid === t.uid && /一定要附票根或收據/.test(x.msg)), '台鐵沒附票根：擋');
  t.file = 'F2'; m.file = '';
  ok(st.localProblems(S, TODAY).some((x) => x.uid === m.uid && /一定要附票根或收據/.test(x.msg)), '捷運公車也要附收據：擋');
  m.file = 'F3'; t.st_to = '';
  ok(st.localProblems(S, TODAY).some((x) => x.uid === t.uid && /請從清單選起站和迄站/.test(x.msg)), '台鐵沒選迄站：擋');
  t.st_to = '3300'; m.st_from = ''; m.st_to = '';
  ok(!st.localProblems(S, TODAY).some((x) => x.uid === m.uid), '捷運公車不用選站');
  d.geo = null;
  ok(st.localProblems(S, TODAY).some((x) => x.uid === d.uid && /請按「查距離」/.test(x.msg)), '開車沒查距離：擋');
  d.geo = { key: st.geoKey(d), state: 'fail', id: 'G9', status: 'unavailable' };
  ok(st.localProblems(S, TODAY).some((x) => x.uid === d.uid && /手填公里數/.test(x.msg)), '地圖失敗又沒手填：擋');
  d.manual = '12.3';
  ok(!st.localProblems(S, TODAY).some((x) => x.uid === d.uid), '地圖失敗＋手填合法公里：通過本機檢查');
  {   // 2026-12-16：手填 35 公里（地圖查不到之後）能正常組出送單 body；已按過「查距離」就不再顯示後端的「要先按查距離」
    d.manual = '35';
    const bd = st.buildBody(S).items.find((x) => x.k === 'drive');
    ok(bd && bd.manual_km === 35 && bd.geo_fail_id === 'G9' && bd.geo_id === undefined, '手填 35：body 帶 manual_km＝35＋geo_fail_id、不帶 geo_id');
    d.manual = '35.0'; ok(st.manualKm(d) === 35, '手填 35.0 也算合法'); d.manual = '35.25'; ok(st.manualKm(d) === null, '手填 2 位小數：本機擋');
    d.manual = '';
    const di = S.items.indexOf(d);
    const noKm = { path: 'items[' + di + ']', code: 'drive_no_km', msg: '要先按「查距離」' };
    const other = { path: 'items[' + di + '].note', code: 'dup_need_note', msg: '同一天同一段路要寫原因' };
    eq(st.visibleErrors([noKm, other], S.items).map((e) => e.code), ['dup_need_note'], '按過查距離（查不到）：拿掉「要先按查距離」，其他錯誤照留');
    d.geo = null;
    eq(st.visibleErrors([noKm, other], S.items).map((e) => e.code), ['drive_no_km', 'dup_need_note'], '還沒按過查距離：「要先按查距離」照顯示');
    d.geo = { key: st.geoKey(d), state: 'fail', id: 'G9', status: 'unavailable' };
    ok(/里名可不寫/.test(lib.TRAVEL_GEO_MSG.not_found) && /地點完整正式名稱/.test(lib.TRAVEL_GEO_MSG.not_found) && /前面不加縣市區/.test(lib.TRAVEL_GEO_MSG.not_found), '找不到的提示同時教完整地址（里名可不寫）與地點完整正式名稱（前面不加縣市區）');
    d.manual = '12.3';
  }
  S.desc = '  ';
  ok(st.localProblems(S, TODAY).some((x) => /出差事由/.test(x.msg)), '沒填事由：擋');
  const E = st.newState(TODAY);
  E.desc = '出差';
  ok(!st.localProblems(E, TODAY).some((x) => /還沒有可核給的項目|可核給/.test(x.msg)) && st.localProblems(E, TODAY).length === 0, 'R2 沒有任何明細、也沒申請餐費：本機不擋（純餐費單由後端試算決定；合計 0 時 problems() 擋，見下方原始碼檢查）');
  {
    const form0 = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/travel-form.js'), 'utf8');
    ok(/typeof q\.data\.amount === 'number' && q\.data\.amount > 0\)\) out\.push\('這張單沒有可核給的金額'\)/.test(form0), 'R2 合計 0（或不是數字）時仍擋送：以後端試算的 amount 為準');
  }
  ok(!/meal_claim/.test(JSON.stringify(st.buildBody(E))), '（2026-12-16 改）沒有任何明細時不再能靠「申請餐費」湊一筆：body 沒有 meal_claim');
  const P = st.newItem('park', '2026-12-16'); P.paid = '0'; P.file = 'F'; E.items.push(P);
  ok(st.localProblems(E, TODAY).some((x) => /1～100,000/.test(x.msg)), '實付 0 元：擋');
  P.paid = '12.5';
  ok(st.localProblems(E, TODAY).some((x) => /1～100,000/.test(x.msg)), '實付小數：擋（整數元）');
  const Q = st.newItem('park', '2026-12-31'); Q.paid = '10'; Q.file = 'F'; E.items = [Q];
  ok(st.localProblems(E, TODAY).some((x) => /日期/.test(x.msg)), '明細日期不在起訖內：擋');
}

// ── 6. 後端錯誤就近分組 ─────────────────────────────────
{
  const g = st.groupErrors([
    { path: 'items[1].file', code: 'need_receipt', msg: '停車要附收據' }, { path: 'items.0.date', msg: '超過 30 天期限' },
    { path: 'desc', msg: '事由要 1～200 字' }, { path: 'items[9]', msg: '越界的算整張' }, { code: 'x' }
  ], 3);
  eq(g.byItem, { 0: ['超過 30 天期限'], 1: ['停車要附收據'] }, 'items[n]／items.n 的錯誤歸到第 n 筆');
  eq(g.general, ['事由要 1～200 字', '越界的算整張', 'x'], '其他錯誤算整張');
  eq(st.groupErrors(undefined, 2), { byItem: {}, general: [] }, '沒有 errors 不當掉');
}

// ── 7. 草稿與改完再送 ───────────────────────────────────
{
  const { S } = sampleState();
  const d = st.draftOf(S);
  ok(!/F1|F2|F3|G001|"file"|"geo"/.test(JSON.stringify(d)), '草稿不存照片檔號、不存地圖查詢結果（回來要重附、重查）');
  const S2 = st.stateFromDraft(JSON.parse(JSON.stringify(d)), TODAY);
  eq(S2.items.map((i) => [i.k, i.tmode || '', i.date, i.paid]), S.items.map((i) => [i.k, i.tmode || '', i.date, i.paid]), '草稿還原：明細種類、日期、實付一致');
  ok(S2.items[0].geo === null && S2.items[1].file === '', '還原後地圖與照片要重做');
  ok(S2.claims === undefined && S2.claimsDropped.length === 0 && !/claims|meal_claim/.test(JSON.stringify(d)), '草稿不再存申請餐費');
  // 舊草稿（2026-12-16 之前存的）帶 claims：能正常載入、不卡死；那幾天記進 claimsDropped（畫面提醒），buildBody 不送 meal_claim
  const old = st.stateFromDraft({ date_from: '2026-12-16', date_to: '2026-12-17', desc: '舊草稿', claims: ['2026-12-17', 'bad', '2026-12-16'], items: [{ k: 'park', date: '2026-12-16', paid: '100', note: '' }] }, TODAY);
  ok(old.items.length === 1 && old.date_to === '2026-12-17' && JSON.stringify(old.claimsDropped) === JSON.stringify(['2026-12-17', '2026-12-16']) && old.claims === undefined && !/meal_claim/.test(JSON.stringify(st.buildBody(old))), '舊草稿帶 claims：正常載入、申請的日期丟掉（記在 claimsDropped）、不再送 meal_claim');
  ok(st.stateFromDraft(null, TODAY).date_from === TODAY && st.stateFromDraft({ items: 'x', claims: 3 }, TODAY).items.length === 0, '壞草稿不當掉');
}
{
  const cfg = { stations: [['1210', '新竹'], ['3300', '臺中']], landmarks: [{ id: 'LM1', name: '某廠商' }] };
  const body = {
    v: 1, date_from: '2026-12-16', date_to: '2026-12-17', desc: '出差',
    items: [
      { k: 'drive', date: '2026-12-16', from: { text: '總部' }, to: { lm: 'LM1' }, round: true, geo_id: 'G001', calc: { src: 'landmark', km10: 1680, legs: 2, rate_c: 450, amount: 1512, from_label: '總部', to_label: '某廠商', flags: ['map_landmark'] } },
      { k: 'drive', date: '2026-12-16', from: { text: 'A' }, to: { text: 'B' }, round: false, manual_km: 30, geo_fail_id: 'G002', calc: { src: 'manual', km10: 300, legs: 1, rate_c: 450, amount: 135, flags: ['manual_km'] } },
      { k: 'transit', date: '2026-12-17', mode: 'tra', st_from: '1210', st_to: '3300', paid: 300, file: 'F2', calc: { cap: 278, cap_src: 'tra', granted: 278, flags: ['cap_cut'] } },
      { k: 'park', date: '2026-12-17', paid: 300, file: 'F1', calc: { day_cap_left: 240, granted: 240, flags: ['cap_cut'] } },
      { k: 'meal_claim', date: '2026-12-17', calc: { amount: 100, flags: ['no_trip_claim'] } }
    ]
  };
  const S = st.stateFromBody(body, cfg);
  eq(S.items.length, 4, '改完再送：明細（不含申請餐費）還原');
  eq(S.claimsDropped, ['2026-12-17'], '改完再送：舊單的申請餐費不帶進來（只記在 claimsDropped 供畫面提醒）');
  ok(S.items[0].to.mode === 'lm' && S.items[0].to.lmName === '某廠商' && st.geoCurrent(S.items[0]) && S.items[0].geo.km10 === 1680, '地標、舊的地圖查詢紀錄（geo_id）帶回');
  ok(S.items[1].geo.state === 'fail' && S.items[1].manual === '30' && st.itemBody(S.items[1]).geo_fail_id === 'G002', '手填公里的單帶回後仍帶失敗紀錄號');
  ok(S.items[2].st_from_text === '新竹' && S.items[2].file === 'F2', '台鐵站名與照片帶回');
  const again = st.buildBody(S);
  eq(again.items.map((i) => i.k), ['drive', 'drive', 'transit', 'park'], '再組 body 回到同樣的明細順序（舊單的申請餐費 meal_claim 不再送回去）');
  ok(!/calc|amount|flags/.test(JSON.stringify(again)), '再送時舊單上的 calc 不會送回去');
}

// ── 7b. 地點下拉（2026-12-14）：有地標用下拉＋選其他才出文字框；換地點舊公里作廢；退回單還原 ──
{
  const raw = [{ id: 'LM1', name: '假地標甲', on: true }, { id: 'LM2', name: '假地標乙' }, { id: 'LM3', name: '假地標停用', on: false }, { id: '', name: '沒代號' }, null];
  const act = st.activeLandmarks(raw);
  eq(act, [{ id: 'LM1', name: '假地標甲' }, { id: 'LM2', name: '假地標乙' }], '只留啟用中的地標（on:false、沒代號的濾掉；沒寫 on 算啟用）');
  eq(st.activeLandmarks(undefined), [], '沒有地標清單＝空（畫面維持文字框）');
  // 下拉現在選哪一項
  const e0 = st.newEndpoint();
  eq(st.endpointPick(e0, act).value, '', '空白起訖：選「請選擇地點」');
  eq(st.endpointPick({ mode: 'lm', text: '', lm: 'LM2', lmName: '假地標乙' }, act), { value: 'LM2', stale: false, name: '假地標乙' }, '地標：選到那個地標');
  eq(st.endpointPick({ mode: 'text', text: '某地址 1 號', lm: '', lmName: '' }, act).value, st.PLACE_OTHER, '文字：選「其他地點」');
  eq(st.endpointPick({ mode: 'text', text: '', lm: '', lmName: '', other: true }, act).value, st.PLACE_OTHER, '選了其他但還沒打字：仍是「其他地點」（文字框要留著）');
  const stale = { mode: 'lm', text: '', lm: 'LM3', lmName: '假地標停用' };
  eq(st.endpointPick(stale, act), { value: '', stale: true, name: '假地標停用' }, '地標已停用：下拉回到「請選擇地點」，標記 stale（不默默換成別的地點）');
  ok(st.endpointStale(stale, act) && !st.endpointStale(stale, undefined) && !st.endpointStale(e0, act), 'endpointStale：停用才算；沒給清單不檢查；文字端點不算');
  // 選下拉
  eq(st.pickEndpoint(e0, 'LM1', act), { mode: 'lm', text: '', lm: 'LM1', lmName: '假地標甲' }, '選地標：變 lm 端點（送後端形狀 {lm}）');
  eq(st.endpointBody(st.pickEndpoint(e0, 'LM1', act)), { lm: 'LM1' }, '地標端點送 {lm}');
  const oth = st.pickEndpoint(st.pickEndpoint(e0, 'LM1', act), st.PLACE_OTHER, act);
  ok(oth.mode === 'text' && oth.text === '' && oth.other === true && !st.endpointFilled(oth), '地標改選「其他」：變空白文字端點（文字框出現、還沒填＝不算填好）');
  const typed = { ...oth, text: '某地址 1 號' };
  eq(st.endpointBody(typed), { text: '某地址 1 號' }, '其他＋打字：送 {text}');
  eq(st.pickEndpoint(typed, st.PLACE_OTHER, act).text, '某地址 1 號', '已打字時再選「其他」不清掉字');
  ok(!st.endpointFilled(st.pickEndpoint(typed, '', act)), '改選「請選擇地點」：清空（未選齊）');
  eq(st.pickEndpoint(e0, 'LM3', act), e0, '選到清單外的值（停用或亂塞）：維持原樣');
  ok(!st.endpointReady(e0, act) && !st.endpointReady(stale, act) && st.endpointReady(typed, act) && st.endpointReady(st.pickEndpoint(e0, 'LM2', act), act), 'endpointReady：未選齊、停用地標都不能查距離；文字、啟用地標可以');

  // 換地點 → 舊公里作廢，不帶 geo_id
  const d = st.newItem('transit', '2026-12-16');
  d.from = st.pickEndpoint(d.from, 'LM1', act); d.to = st.pickEndpoint(d.to, 'LM2', act);
  d.geo = { key: st.geoKey(d), state: 'ok', id: 'G001', status: 'ok', km10: 100 };
  ok(st.geoCurrent(d) && st.itemBody(d).geo_id === 'G001', '查好的公里：目前有效、帶 geo_id');
  d.to = st.pickEndpoint(d.to, 'LM1', act);
  ok(!st.geoCurrent(d) && !('geo_id' in st.itemBody(d)), '★換了終點地標：舊公里作廢、body 不帶 geo_id');
  d.geo = { key: st.geoKey(d), state: 'ok', id: 'G002', status: 'ok', km10: 5 };
  d.to = st.pickEndpoint(d.to, st.PLACE_OTHER, act); d.to.text = '另一個地址';
  ok(!st.geoCurrent(d), '★地標換成「其他＋地址」：舊公里作廢');
  d.geo = { key: st.geoKey(d), state: 'fail', id: 'G003', status: 'not_found' }; d.manual = '12';
  ok(st.itemBody(d).manual_km === 12, '（對照）失敗紀錄有效時手填才帶');
  d.from = st.pickEndpoint(d.from, '', act);
  ok(!st.geoCurrent(d) && !('manual_km' in st.itemBody(d)), '★起點清成「請選擇地點」：手填與失敗紀錄也作廢');
  // 本機檢查
  const S = st.newState(TODAY); S.date_from = S.date_to = '2026-12-16'; S.desc = 'x'; S.items.push(d);
  const msgs = (a) => st.localProblems(S, TODAY, a).filter((x) => x.uid === d.uid).map((x) => x.msg);
  ok(msgs(act).some((m) => /請選擇起點和終點的地點/.test(m)), '有地標、起點沒選：說「請選擇起點和終點的地點」');
  ok(msgs([]).some((m) => /請填起點和終點（或選地標）/.test(m)), '沒有啟用地標：維持原本「請填起點和終點（或選地標）」');
  d.from = stale; d.to = typed;
  ok(msgs(act).some((m) => /起點的地標「假地標停用」已停用，請重新選擇地點/.test(m)) && !msgs(act).some((m) => /請按「查距離」/.test(m)), '★起點是已停用地標：點名要重選，不再問查距離');
  d.from = st.pickEndpoint(d.from, 'LM1', act);
  ok(msgs(act).some((m) => /請按「查距離」/.test(m)), '重選好後才進入「請按查距離」');
}
{
  // 退回單／草稿還原：地標、文字、已停用地標
  const cfg = { stations: [], landmarks: [{ id: 'LM1', name: '假地標甲' }] };   // 同仁版：只有啟用的
  const act = st.activeLandmarks(cfg.landmarks);
  const body = { v: 1, date_from: '2026-12-16', date_to: '2026-12-16', desc: 'x', items: [
    { k: 'drive', date: '2026-12-16', from: { lm: 'LM1' }, to: { text: '某地址 1 號' }, round: true, geo_id: 'G1', calc: { km10: 10, from_label: '假地標甲', to_label: '某地址' } },
    { k: 'drive', date: '2026-12-16', from: { lm: 'LM9' }, to: { lm: 'LM1' }, round: true, geo_id: 'G2', calc: { km10: 20, from_label: '假地標舊', to_label: '假地標甲' } },
    { k: 'drive', date: '2026-12-16', from: { lm: 'LM9' }, to: { text: 'B' }, round: true, calc: {} }
  ] };
  const S = st.stateFromBody(body, cfg);
  const [a, b, c] = S.items;
  eq([st.endpointPick(a.from, act).value, st.endpointPick(a.to, act).value], ['LM1', st.PLACE_OTHER], '退回單：地標還原成該地標、文字還原成「其他」＋原文字');
  eq([a.to.text, st.endpointBody(a.from), st.endpointBody(a.to)], ['某地址 1 號', { lm: 'LM1' }, { text: '某地址 1 號' }], '退回單：送後端形狀不變（{lm}／{text}）');
  ok(st.geoCurrent(a) && st.itemBody(a).geo_id === 'G1', '退回單：沒改起訖，舊公里查詢紀錄照帶');
  const sp = st.endpointPick(b.from, act);
  ok(sp.stale && sp.value === '' && sp.name === '假地標舊', '★退回單原地標已停用：下拉回「請選擇地點」並帶出原名稱，看得出需重選');
  ok(st.endpointBody(b.from).lm === 'LM9' && st.endpointBody(b.to).lm === 'LM1', '停用地標沒被默默換成別的地點（資料原樣保留，直到使用者重選）');
  ok(st.localProblems(S, TODAY, act).some((x) => x.uid === b.uid && /已停用/.test(x.msg)) && st.localProblems(S, TODAY, act).some((x) => x.uid === c.uid && /已停用/.test(x.msg)), '★停用地標的單：本機檢查擋住送出，不能默默送舊地標');
  b.from = st.pickEndpoint(b.from, 'LM1', act);
  ok(!st.geoCurrent(b), '重選後：舊公里作廢，要重查');
  // 草稿
  const dr = JSON.parse(JSON.stringify(st.draftOf(S)));
  const S2 = st.stateFromDraft(dr, TODAY);
  eq([S2.items[0].from, S2.items[0].to.text], [{ mode: 'lm', text: '', lm: 'LM1', lmName: '假地標甲' }, '某地址 1 號'], '草稿還原：地標與文字');
  const e = st.newItem('transit', '2026-12-16'); e.from = st.pickEndpoint(e.from, st.PLACE_OTHER, act);
  const S3 = st.newState(TODAY); S3.items.push(e);
  const S4 = st.stateFromDraft(JSON.parse(JSON.stringify(st.draftOf(S3))), TODAY);
  eq(st.endpointPick(S4.items[0].from, act).value, st.PLACE_OTHER, '草稿：選了「其他」還沒打字，回來文字框仍在');
  ok(!('other' in S4.items[0].to), '草稿：沒選其他的端點不帶 other 欄位');
}

// ── 8. 明細算式與卡片（後端的值原樣顯示）─────────────────
const BODY = {
  v: 1, date_from: '2026-12-16', date_to: '2026-12-16', desc: '新人訓練 <b>x</b>',
  cfg: { ver: 3, rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, fare_ver: 'TDX-2026-10-04' },
  days: [{ date: '2026-12-16', trip: { state: 'ok', fetched_at: Date.UTC(2026, 11, 16, 1, 5), fresh_at: Date.UTC(2026, 11, 16, 1, 0), rows: [{ place: '台中美村店', why: '新人訓練', hours: 8, status: 'approved', store: 'mztmc' }] }, meal: { amount: 100, basis: 'trip', reason: '', hours_counted: 8 } }],
  items: [
    { k: 'drive', date: '2026-12-16', from: { text: '總部' }, to: { text: '某廠商' }, round: true, geo_id: 'G001', calc: { src: 'map', km10: 1680, legs: 2, rate_c: 450, amount: 1512, from_label: '總部', to_label: '某廠商', flags: [] } },
    { k: 'park', date: '2026-12-16', paid: 300, file: 'F1', calc: { day_cap_left: 240, granted: 240, flags: ['cap_cut'] } },
    { k: 'transit', date: '2026-12-16', mode: 'tra', st_from: '1210', st_to: '3300', paid: 300, file: 'F2', calc: { cap: 278, cap_src: 'tra', granted: 278, flags: ['cap_cut'] } },
    { k: 'transit', date: '2026-12-16', mode: 'taxi', st_from: '1210', st_to: '1210', paid: 180, file: 'F3', calc: { cap: null, cap_src: 'no_fare', granted: 180, flags: ['no_fare'] } },
    { k: 'transit', date: '2026-12-16', mode: 'metro', paid: 45, file: 'F4', calc: { cap: null, cap_src: 'none', granted: 45, flags: [] } }
  ],
  totals: { drive: 1512, transit: 503, park: 240, meal: 100, total: 2355 }, warns: []
};
{
  ok(tc.driveFormula(BODY.items[0]) === '地圖查得 168.0 公里 × 2 × 每公里 4.5 元＝1,512', '開車算式：地圖查得 168.0 公里 × 2 × 每公里 4.5 元＝1,512', tc.driveFormula(BODY.items[0]));
  ok(tc.driveFormula({ calc: { src: 'manual', km10: 300, legs: 1, rate_c: 450, amount: 135 } }) === '手填 30.0 公里 × 1 × 每公里 4.5 元＝135', '手填公里的算式');
  ok(tc.parkFormula(BODY.items[1], 240) === '實付 300，上限 240，核給 240', '停車算式：實付 300，上限 240，核給 240');
  ok(tc.parkFormula({ paid: 150, calc: { day_cap_left: 90, granted: 90 } }, 240) === '實付 150，當日剩餘上限 90（每日上限 240），核給 90', '停車第二筆：當日剩餘上限');
  ok(tc.transitFormula(BODY.items[2]) === '實付 300，自強號上限 278，核給 278', '台鐵算式：實付 300，自強號上限 278，核給 278');
  ok(/查無自強號區間（不設上限），核給 180/.test(tc.transitFormula(BODY.items[3])) && /不設上限，核給 45/.test(tc.transitFormula(BODY.items[4])), '同站／捷運公車算式');
  eq(tc.flagLabel('manual_km'), '手填公里（地圖查不到）', '旗標中文');
  ok(Object.keys(lib.TRAVEL_FLAG_LABEL).length === 11 && lib.TRAVEL_FLAG_LABEL.resubmit_changed === '退回後再送：日期或明細有變更', '十一個旗標代碼都有中文（第 2 輪加 resubmit_changed）');
  ok(/tag-warn/.test(tc.flagTags(['cap_cut'], esc)) && !/tag-warn/.test(tc.flagTags(['map_landmark'], esc)), '用地標灰色、其他旗標黃色');
  const notes = tc.travelNotes(BODY);
  eq(notes.map((n) => n.code), ['cap_cut', 'cap_cut', 'no_fare'], '要注意清單：明細旗標 cap_cut×2、no_fare（出差單資料只舊 5 分鐘，不算 trip_stale）');
}
{
  // 補一個 stale 與 unavailable
  const b2 = JSON.parse(JSON.stringify(BODY));
  b2.days[0].trip.fetched_at = Date.UTC(2026, 11, 16, 2, 0);
  b2.days.push({ date: '2026-12-17', trip: { state: 'unavailable', rows: [] }, meal: { amount: 0, basis: 'none', reason: '查無出差單' } });
  b2.items.push({ k: 'drive', date: '2026-12-16', from: { lm: 'L' }, to: { text: 'x' }, round: false, geo_id: 'G', calc: { src: 'landmark', km10: 10, legs: 1, rate_c: 450, amount: 5, flags: ['map_landmark'] } });
  const codes = tc.travelNotes(b2).map((n) => n.code);
  ok(codes.includes('trip_stale') && codes.includes('trip_unavailable') && !codes.includes('map_landmark'), '資料超過 30 分鐘：trip_stale；讀不到：trip_unavailable；用地標不計');
  ok(tc.travelFlagCount({ body: b2 }) === codes.length && tc.travelFlagCount({}) === 0 && tc.travelFlagCount({ body: null }) === 0, '卡片黃色件數＝要注意清單長度；沒有 body＝0');
  ok(tc.travelFlagCount({ warn_n: 3 }) === 3 && tc.travelFlagCount({ warn_n: 0, body: b2 }) === 0 && tc.travelFlagCount({ warn_n: 2, body: b2 }) === 2, '列表列只帶 warn_n（不帶 body）：卡片用後端算好的件數；warn_n＝0 不顯示');
  const cardsSrc = fs.readFileSync(path.join(ROOT, 'modules/approvals/cards.js'), 'utf8');
  ok(/travelFlagCount\(f\)/.test(cardsSrc) && /有 \$\{notes\} 項要注意/.test(cardsSrc), '列表卡片：有 N 項要注意的黃色提示接在 travelFlagCount（讀 warn_n）');
}
{
  tc.setStationNames([['1210', '新竹'], ['3300', '臺中']]);
  const html = tc.travelBodyHtml({ type: 'travel', amount: 2355, body: BODY }, esc);
  ok(html.includes('地圖查得 168.0 公里 × 2 × 每公里 4.5 元＝1,512') && html.includes('實付 300，上限 240，核給 240') && html.includes('實付 300，自強號上限 278，核給 278'), '明細逐筆列算式');
  ok(html.includes('新竹 → 臺中') && html.includes('捷運公車') && !html.includes('捷運公車　新竹'), '站名顯示（單上只有代碼，靠站名表）；捷運公車不列站');
  ok(/有 3 項要注意/.test(html) && html.includes('超過上限只給上限') && html.includes('查無自強號區間'), '黃色提示：有 N 項要注意＋旗標中文');
  ok(html.includes('已核准') && html.includes('台中美村店') && html.includes('8 小時') && html.includes('資料時間 09:05'), '逐天：出差單地點、時數、資料時間（台北時間）');
  ok(html.includes('出差地點不是直營門市、當天出差滿 6 小時，系統自動加'), '餐費那一行：自動加的原因');
  ok(html.includes('本單費率：每公里 4.5 元、停車每日 240、餐費 100、滿 6 小時；票價表 TDX-2026-10-04'), '費率快照一行');
  ok(/NT\$ 2,355/.test(html) && html.includes('1,512') && html.includes('503'), '四類小計與合計：後端寫在單上的值');
  ok(!html.includes('<b>x</b>') && html.includes('&lt;b&gt;x&lt;/b&gt;'), '事由的 HTML 被轉義（XSS）');
  const evil = JSON.parse(JSON.stringify(BODY));
  evil.days[0].trip.rows[0].place = '<img src=x onerror=alert(1)>'; evil.items[0].calc.from_label = '"><script>x</script>'; evil.items[1].note = '<i>';
  const h2 = tc.travelBodyHtml({ type: 'travel', body: evil }, esc);
  ok(!/<img src=x|<script>/.test(h2), '地點、地圖標籤的 HTML 也被轉義');
  const bare = tc.travelBodyHtml({ type: 'travel', amount: 5, body: { items: [], days: [] } }, esc);
  ok(/NT\$ 5/.test(bare) && !/要注意/.test(bare), '空的明細不當掉');
  // cards.js 接線
  ok(cards.bodyHtml({ type: 'travel', amount: 2355, body: BODY }, esc).includes('data-role="travel-body"'), 'cards.bodyHtml 的 travel 分支');
  const card = cards.cardHtml({ id: 'APV-1', type: 'travel', status: 'signing', amount: 2355, body: BODY, sender: { name: '測試甲', unit_name: '測試店' }, created_at: 1 }, 'sign', esc, fmt);
  ok(card.includes('差旅餐費') && card.includes('NT$ 2,355') && card.includes('有 3 項要注意') && card.includes('tag-warn'), '卡片：種類、合計、黃色「有 N 項要注意」');
  const card2 = cards.cardHtml({ id: 'APV-2', type: 'travel', status: 'signing', amount: 100, sender: { name: '測試甲' }, created_at: 1 }, 'mine', esc, fmt);
  ok(!card2.includes('要注意') && card2.includes('NT$ 100'), '列表沒帶明細時不顯示黃色提示（展開明細才有）');
  const old = cards.cardHtml({ id: 'APV-3', type: 'advance', status: 'signing', amount: 300, body: { spend_date: '2026-12-01' }, sender: { name: '測試甲' }, created_at: 1 }, 'mine', esc, fmt);
  ok(!old.includes('要注意'), '既有個人代墊卡片不受影響');
  ok(cards.bodyHtml({ type: 'advance', body: { spend_date: '2026-12-01', category: 'misc', amount: 300, desc: '文具' } }, esc).includes('還代墊的同仁（送件人）'), '既有個人代墊明細不受影響');
}

// ── 9. CSV ────────────────────────────────────────────
{
  const row = { id: 'APV-T1', rev: 1, type: 'travel', unit_name: '測試店', sender_name: '測試甲', amount: 1852, category: 'travel', desc: '出差', created_at: 1, travel: { drive: 1512, transit: 0, park: 240, meal: 100 } };
  const csv = lib.toCsv([row, { id: 'APV-A1', rev: 1, type: 'advance', unit_name: '測試店', sender_name: '測試甲', amount: 300, category: 'misc', desc: '文具', created_at: 1 }], () => 'T');
  const lines = csv.split('\r\n');
  ok(lines[0].endsWith('承辦備註,開車騎車,大眾運輸,停車,餐費,住宿,費用歸屬單位'), 'CSV 標題：四個差旅小計欄＋「住宿」＋最後一欄「費用歸屬單位」（既有欄序不動，只加在最後）');
  ok(lines[1].includes(',差旅餐費,') && lines[1].endsWith(',,1512,0,240,100,,'), '差旅單（沒有住宿）：類別「差旅餐費」、四小計用後端的值、住宿欄空白', lines[1]);
  ok(lines[2].endsWith(',,,,,,'), '其他種類差旅小計欄（含住宿）留空', lines[2]);
  ok(lines[2].includes('個人代墊') && lines[2].includes('雜支'), '個人代墊列照舊');
  const flat = lib.toCsv([{ id: 'X', type: 'travel', travel_drive: 5, travel_meal: 7 }], () => 'T').split('\r\n')[1];
  ok(flat.endsWith(',5,,,7,,'), '也接受平的 travel_<項> 欄位');
}

// ── 10. 差旅設定頁的表單轉換 ────────────────────────────
{
  const cfg = { ver: 2, rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['光復', '總部'], landmarks: [{ id: 'LM1', name: '總部', lat: 24.8, lng: 120.97, on: true }] };
  const f = tcfg.cfgToForm(cfg);
  eq([f.rate, f.park_cap, f.keys, f.landmarks.length], ['4.5', '240', '光復\n總部', 1], '設定 → 表單字串（費率 450 → 4.5）');
  const x = tcfg.formToCfg(f);
  eq(x.cfg, { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['光復', '總部'], landmarks: [{ id: 'LM1', name: '總部', lat: 24.8, lng: 120.97, on: true }] }, '表單 → 設定（來回一致）');
  const bad = (patch, re, label) => { const r = tcfg.formToCfg({ ...f, ...patch }); ok(r.error && re.test(r.error), label, r); };
  bad({ rate: '0' }, /費率/, '費率 0：擋');
  bad({ rate: '4.555' }, /費率/, '費率 3 位小數：擋');
  bad({ park_cap: '100001' }, /停車/, '停車上限超過 100,000：擋');
  bad({ meal_amt: '-1' }, /餐費金額/, '餐費負數：擋');
  bad({ meal_min_h: '25' }, /門檻/, '門檻超過 24：擋');
  bad({ deadline_days: '0' }, /期限/, '期限 0 天：擋');
  bad({ deadline_days: '366' }, /期限/, '期限 366 天：擋');
  bad({ keys: '一二三四五六七八九十十一' }, /1～10 字/, '關鍵字超過 10 字：擋');
  bad({ keys: '光復\n光復' }, /重複/, '關鍵字重複：擋');
  bad({ landmarks: [{ id: '', name: '遠方', lat: '10', lng: '120', on: true }] }, /緯度/, '地標緯度不在台灣：擋');
  bad({ landmarks: [{ id: '', name: '遠方', lat: '24', lng: '130', on: true }] }, /經度/, '地標經度不在台灣：擋');
  bad({ landmarks: [{ id: '', name: ' ', lat: '24', lng: '121', on: true }] }, /沒填名稱/, '地標沒填名稱：擋');
  const okKeys = tcfg.formToCfg({ ...f, keys: '' });
  ok(okKeys.cfg && okKeys.cfg.nomeal_keys.length === 0, '關鍵字可以清空（0 個）');
  const after = tcfg.formToCfg({ ...f, rate: '5', keys: '光復', landmarks: [] }).cfg;
  const diffs = tcfg.diffTravelCfg(cfg, after);
  ok(diffs.includes('每公里費率：4.5 元 → 5 元') && diffs.some((d) => /不給餐費關鍵字：光復、總部 → 光復/.test(d)) && diffs.includes('刪除地標：總部'), '儲存前差異清單', diffs);
  eq(tcfg.diffTravelCfg(cfg, tcfg.formToCfg(f).cfg), [], '沒改就沒有差異');
}

// ── 11. 兩個 svc 路由（假 fetch）──────────────────────
{
  const calls = [];
  const mk = (resp) => async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { json: async () => resp }; };
  const r1 = await net.fetchTrips('2026-12-16', '2026-12-17', mk({ ok: true, data: { days: [{ date: '2026-12-16', state: 'none', rows: [] }], fresh_at: 1 } }));
  ok(r1.ok && r1.data.days.length === 1, 'apv-trips 成功回應原樣給出');
  ok(/\/svc\/apv-trips$/.test(calls[0].url) && calls[0].init.method === 'POST' && calls[0].init.headers['Content-Type'] === 'text/plain', 'apv-trips：POST <平台>/svc/apv-trips（text/plain）');
  eq(Object.keys(calls[0].body).sort(), ['from', 'to', 'token'], 'apv-trips 請求只帶 token、from、to（不帶工號）');
  const r2 = await net.fetchGeo({ text: '總部' }, { lm: 'LM1' }, mk({ ok: true, data: { geo_id: 'G1', status: 'ok', km10: 1680, from_label: 'a', to_label: 'b' } }));
  ok(r2.ok && r2.data.geo_id === 'G1' && /\/svc\/apv-geo$/.test(calls[1].url), 'apv-geo 成功');
  eq([calls[1].body.from, calls[1].body.to, Object.keys(calls[1].body).sort()], [{ text: '總部' }, { lm: 'LM1' }, ['from', 'to', 'token']], 'apv-geo 請求只帶 token 與起訖（文字或地標）');
  const r3 = await net.fetchGeo({ text: 'a' }, { text: 'b' }, mk({ ok: false, error: 'quota', data: { message: '今天額度用完' } }));
  ok(!r3.ok && r3.error === 'quota' && net.netErrText(r3) === '今天額度用完', '路由回錯誤：帶出訊息');
  const r4 = await net.fetchTrips('a', 'b', async () => { throw new Error('boom'); });
  ok(!r4.ok && r4.error === 'network' && /連不上/.test(net.netErrText(r4)), '網路不通：network');
  const r5 = await net.fetchTrips('a', 'b', async () => ({ json: async () => { throw new Error('bad json'); } }));
  ok(!r5.ok && r5.error === 'network', '回應不是 JSON：當網路錯誤，不當成功');
}

// ── 12. 原始碼守則 ───────────────────────────────────
{
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const files = ['modules/approvals/travel-state.js', 'modules/approvals/travel-cards.js', 'modules/approvals/travel-net.js', 'modules/approvals/views/travel-form.js', 'modules/approvals/views/tcfg.js'];
  for (const f of files) {
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    ok(!/\bamount\s*[*+\-/]|[*/]\s*(rate|km)|Math\.(round|floor|ceil)/.test(src), `${f}：沒有金額運算（沒有 amount 的加減乘除、沒有 round／floor／ceil）`);
  }
  ok(!/from '\.\.\/(\.\.\/)?platform\/dryrun/.test(files.map(read).join('')), '沒有碰 platform/dryrun.js');
  const sub = read('modules/approvals/views/submit.js');
  ok(/apvTravelCfgGet/.test(sub) && /travelCfg\.on === true/.test(sub), '送單頁：只有後端開關 on===true 才列差旅餐費分頁');
}

// ── 2026-12-14 外部審查第 1 輪修正（前端部分）─────────────────
{
  // B1：開車也帶備註；改完再送帶回備註；dup_item 不重複算件數；明細顯示備註
  const d = st.newItem('transit', '2026-12-16');
  d.tmode = 'drive'; d.from.text = 'A'; d.to.text = 'B'; d.note = ' 下午再去一次 ';
  d.geo = { key: st.geoKey(d), state: 'ok', id: 'G001', status: 'ok', km10: 300 };
  eq(st.itemBody(d), { k: 'drive', date: '2026-12-16', from: { text: 'A' }, to: { text: 'B' }, round: true, geo_id: 'G001', note: '下午再去一次' }, 'B1 開車明細帶備註（去頭尾空白）');
  const d2 = st.newItem('transit', '2026-12-16'); d2.tmode = 'drive'; d2.from.text = 'A'; d2.to.text = 'B';
  ok(!('note' in st.itemBody(d2)), 'B1 開車沒填備註：不帶 note 欄');
  const back = st.stateFromBody({ date_from: '2026-12-16', date_to: '2026-12-16', items: [{ k: 'drive', date: '2026-12-16', from: { text: 'A' }, to: { text: 'B' }, round: true, geo_id: 'G001', note: '下午再去一次', calc: { km10: 300 } }] }, {});
  ok(back.items[0].note === '下午再去一次' && st.itemBody(back.items[0]).note === '下午再去一次', 'B1 改完再送：開車備註帶回');
  ok(lib.TRAVEL_FLAG_LABEL.dup_item === '同一天同一段路重複（看備註）', 'B1 dup_item 中文');
  const body = { date_from: '2026-12-16', date_to: '2026-12-16', cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6 }, days: [],
    items: [{ k: 'drive', date: '2026-12-16', from: { text: 'A' }, to: { text: 'B' }, round: true, note: '', calc: { src: 'map', km10: 300, legs: 2, rate_c: 450, amount: 270, from_label: 'A', to_label: 'B', flags: [] } },
      { k: 'drive', date: '2026-12-16', from: { text: 'A' }, to: { text: 'B' }, round: true, note: '下午<b>再去</b>', calc: { src: 'map', km10: 300, legs: 2, rate_c: 450, amount: 270, from_label: 'A', to_label: 'B', flags: ['dup_item'] } }],
    totals: { drive: 540, transit: 0, park: 0, meal: 0, total: 540 },
    warns: [{ code: 'dup_item', date: '2026-12-16', k: 'drive', item: 1, same_item: 0, other_form: '', note: '下午<b>再去</b>' }] };
  ok(tc.travelNotes(body).length === 1 && tc.travelFlagCount({ body }) === 1, 'B1 dup_item：warns 一筆＋明細旗標 → 只算 1 項（同後端 warn_n）');
  const html = tc.travelBodyHtml({ type: 'travel', amount: 540, body }, esc);
  ok(/data-role="travel-note">備註：下午&lt;b&gt;再去&lt;\/b&gt;/.test(html) && (html.match(/data-role="travel-note"/g) || []).length === 1, 'B1 明細顯示備註（轉義；沒備註的不顯示）');
  ok(/tag-warn" data-flag="dup_item"/.test(html), 'B1 dup_item 黃色標記');
  // 很少見①：後端錯誤碼依明細分組（manual_not_allowed → 就近「重新查距離」）
  const errs = [{ path: 'items.1.geo_fail_id', code: 'manual_not_allowed', msg: 'x' }, { path: 'items[0].note', code: 'dup_need_note', msg: 'y' }, { path: 'date_from', code: 'too_late', msg: 'z' }];
  eq(st.itemErrorCodes(errs, 1), ['manual_not_allowed'], '很少見① 第 2 筆的錯誤碼');
  eq(st.itemErrorCodes(errs, 0), ['dup_need_note'], '第 1 筆的錯誤碼（items[0] 寫法也認）');
  eq(st.itemErrorCodes(undefined, 0), [], '沒有 errors 不當掉');
  const form = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/travel-form.js'), 'utf8');
  ok(/manual_not_allowed/.test(form) && /重新查距離/.test(form) && /NOTE_LABEL/.test(form), '送單頁：開車有備註欄、手填被拒時就近給「重新查距離」');
  ok(form.includes('完整地址（縣市＋鄉鎮市區＋路名＋門牌號），或地點正式名稱') && form.includes('placeholder="完整地址，或地點正式名稱"') && form.includes('請填單程的開車距離，選來回系統會自動乘 2'), '送單頁：「其他地點」提示寫完整地址格式或地點正式名稱、手填公里註明單程（來回自動乘 2）');
  ok(lib.TRAVEL_GEO_MSG.not_found.includes('縣市＋鄉鎮市區＋路名＋門牌號') && lib.TRAVEL_GEO_MSG.not_found.includes('手填公里數'), '地圖找不到的訊息：寫明完整地址格式與地點正式名稱，仍可手填');
  // B3：匯出 CSV 不加欄，差旅單無損益對照的註記加在「說明」後面
  const csv = lib.toCsv([{ id: 'APV-T9', rev: 1, type: 'travel', amount: 540, desc: '出差', pnl_note: '未入損益：測試', travel: { drive: 540, transit: 0, park: 0, meal: 0 } }, { id: 'APV-A9', rev: 1, type: 'advance', amount: 1, desc: '文具' }], () => 'T').split('\r\n');
  ok(csv[1].includes('出差【未入損益：測試】') && csv[2].includes(',文具,') && csv[0].split(',').length === csv[1].split(',').length && csv[0].split(',').length === lib.CSV_COLUMNS.length + 1, 'B3 表單匯出：差旅單說明後面加註、欄數不變；其他單不變');
  const remit = await import('../modules/remit/lib.js');
  const fr = remit.flatRow({ id: 'APV-T9', type: 'travel', desc: '出差', amount: 540, self_pay: true, pnl_state: 'no_store', pnl_text: '未入損益：測試' });
  const fa = remit.flatRow({ id: 'APV-A9', type: 'advance', desc: '文具', amount: 1, self_pay: true });
  ok(fr.desc === '出差【未入損益：測試】' && fa.desc === '文具' && remit.PNL_BAD.no_store === true, 'B3 匯款清單匯出：差旅單說明後面加註（紅字樣式），其他單不變');
}

// ── 2026-12-14 第 2 輪：出差單時數資料有問題（mini 帶 hours_raw_bad、後端回 trip_bad）────
{
  const T = st.tripBadText('2026-12-16');
  ok(T === '2026-12-16：這張出差單的時數資料有問題，請洽人資或資訊' && st.tripBadText('') === '這張出差單的時數資料有問題，請洽人資或資訊', 'R2 tripBadText 文字');
  eq(st.tripBadDates({ '2026-12-17': { rows: [{ hours: 5, status: 'approved' }] }, '2026-12-16': { rows: [{ hours: -1, hours_raw_bad: true, status: 'approved' }] }, '2026-12-18': { rows: [{ hours: 'abc', hours_raw_bad: true, status: 'approved' }] }, '2026-12-19': { rows: [{ hours_raw_bad: false, status: 'approved' }] }, '2026-12-20': {} }), ['2026-12-16', '2026-12-18'], 'R2 tripBadDates：只列「已核准且有 hours_raw_bad」的日子（升冪）');
  eq(st.tripBadDates({ '2026-12-16': { rows: [{ hours: -1, hours_raw_bad: true, status: 'pending' }] }, '2026-12-17': { rows: [{ hours: '?', hours_raw_bad: true, status: 'voided' }, { hours: 8, status: 'approved' }] }, '2026-12-18': { rows: [{ hours: -1, hours_raw_bad: true }] }, '2026-12-19': { rows: [{ hours: -1, hours_raw_bad: true, status: 'pending' }, { hours: '?', hours_raw_bad: true, status: 'approved' }] } }), ['2026-12-19'], 'R2-c 審核中、已作廢（或沒有狀態）的壞時數列不擋；同一天另有已核准的壞列才擋');
  eq(st.tripBadDates(undefined), [], 'R2 tripBadDates 沒資料不當掉');
  const g = st.groupErrors([
    { path: 'days.2026-12-16', code: 'trip_bad', msg: '2026-12-16 的出差單時數格式不對，請聯絡管理者' },
    { path: 'days.2026-12-17', code: 'trip_bad', msg: '2026-12-17 的出差單資料格式不對，請重新讀取' }
  ], 1);
  eq(g.general, [T, '2026-12-17 的出差單資料格式不對，請重新讀取'], 'R2 後端 trip_bad（時數）→ 清楚的中文；其他 trip_bad 維持後端訊息');
  const form = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/travel-form.js'), 'utf8');
  ok(/hours_raw_bad === true \? \(r\.status === 'approved'/.test(form), 'R2-c 帶入區塊：只有已核准的壞時數列顯示紅字，其他列顯示「不影響」');
  ok(/hours_raw_bad === true/.test(form) && /data-role="trip-hours-bad"/.test(form) && /tripBadDates\(trips\.days\)/.test(form), 'R2 送單頁：帶入區塊對 hours_raw_bad 的列顯示提示、並擋送出');
}

// ── 2026-12-14 第 2 輪 #7：退回後再送有變更的黃色提示 ────
{
  const b = JSON.parse(JSON.stringify(BODY));
  b.warns = (b.warns || []).concat([{ code: 'resubmit_changed', changed: ['range', 'paid'] }]);
  const n = tc.travelNotes(b).find((x) => x.code === 'resubmit_changed');
  ok(n && JSON.stringify(n.changed) === '["range","paid"]', 'R2#7 travelNotes 帶出 changed 類別');
  const html = tc.travelBodyHtml({ type: 'travel', amount: 1, body: b }, esc);
  ok(html.includes('data-flag="resubmit_changed"') && html.includes('退回後再送：日期或明細有變更（出差起訖日、實付金額）'), 'R2#7 簽核人／送件人明細：黃色「退回後再送：日期或明細有變更」並列出改了哪幾類', html.slice(0, 300));
  ok(lib.changeText(['desc', 'count', 'date', 'mode', 'route', 'paid']) === '事由、明細筆數、明細日期、交通種類、起訖、實付金額' && lib.changeText(['x']) === '' && lib.changeText(undefined) === '' && lib.changeText(['unknown']) === '無法和上一版比對', 'R2#7 changeText 各類別中文');
  ok(tc.travelFlagCount({ warn_n: 2 }) === 2 && tc.travelFlagCount({ body: b }) === tc.travelNotes(b).length, 'R2#7 卡片件數：warn_n 優先，沒有時從 body 數（含 resubmit_changed）');
  const form = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/travel-form.js'), 'utf8');
  ok(/data-role="resubmit-changed"/.test(form), 'R2#7 再送頁試算結果下方顯示「這次改了…」');
}

// ── 住宿（k:'stay'，2026-12-14）──────────────────────────
{
  const vm = await import('node:vm');
  // 算式文字前後端一致：前端 stayFormula（用後端存的欄位串句）必須與 .gs apvTravelStayFormula_ 逐字相同
  const sb = {};
  vm.createContext(sb);
  ['ApprovalTravelFare.gs', 'ApprovalTravel.gs'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script/platform', f), 'utf8'), sb, { filename: f }));
  const cases = [[2, 1200, 3000, 2400], [1, 1200, 1200, 1200], [1, 1200, 999, 999], [3, 1500, 12345, 4500], [30, 100000, 100000, 100000], [1, 0, 500, 0], [2, 1000, 2000, 2000]];
  cases.forEach(([n, cap, paid, gr]) => {
    const front = tc.stayFormula({ paid, calc: { nights: n, cap_night: cap, cap_total: n * cap, granted: gr } });
    const back = sb.apvTravelStayFormula_(n, cap, paid, gr);
    ok(front === back, `算式前後端一致：${back}`, { front, back });
  });
  ok(tc.stayFormula({ paid: 3000, calc: { nights: 2, cap_night: 1200, cap_total: 2400, granted: 2400 } }) === '2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400', '算式範例逐字');

  // 本機檢查與組 body
  const mk = (o) => Object.assign(st.newItem('stay', '2026-12-16'), o || {});
  const S = { date_from: '2026-12-16', date_to: '2026-12-18', desc: '出差', items: [] };
  const probs = (it) => st.localProblems({ ...S, items: [it] }, '2026-12-20', []).map((p) => p.msg);
  ok(probs(mk({ nights: '1', paid: '1200', file: 'F1', reason: '連續出差，已向測試主管提報' })).length === 0, '住宿填齊 → 沒有本機問題');
  ok(probs(mk({ nights: '0', paid: '1200', file: 'F1', reason: 'x' })).some((m) => /晚數/.test(m)), '0 晚擋');
  ok(probs(mk({ nights: '1.5', paid: '1200', file: 'F1', reason: 'x' })).some((m) => /晚數/.test(m)) && probs(mk({ nights: '31', paid: '1200', file: 'F1', reason: 'x' })).some((m) => /晚數/.test(m)) && probs(mk({ nights: '-1', paid: '1200', file: 'F1', reason: 'x' })).some((m) => /晚數/.test(m)), '小數、31 晚、負數擋');
  ok(probs(mk({ nights: '3', date: '2026-12-16', paid: '1200', file: 'F1', reason: 'x' })).some((m) => /迄日/.test(m)) && probs(mk({ nights: '1', date: '2026-12-18', paid: '1200', file: 'F1', reason: 'x' })).some((m) => /迄日/.test(m)), '住超過迄日、迄日當晚擋（當天來回不能報）');
  ok(probs(mk({ nights: '2', date: '2026-12-16', paid: '1200', file: 'F1', reason: 'x' })).length === 0, '12/16 住 2 晚（離開日＝迄日）可以');
  ok(probs(mk({ nights: '1', paid: '', file: 'F1', reason: 'x' })).some((m) => /發票總金額/.test(m)) && probs(mk({ nights: '1', paid: '0', file: 'F1', reason: 'x' })).some((m) => /發票總金額/.test(m)) && probs(mk({ nights: '1', paid: '12.5', file: 'F1', reason: 'x' })).some((m) => /發票總金額/.test(m)), '發票金額空白、0、小數擋');
  ok(probs(mk({ nights: '1', paid: '1200', file: '', reason: 'x' })).some((m) => /照片/.test(m)), '沒附發票照片擋');
  ok(probs(mk({ nights: '1', paid: '1200', file: 'F1', reason: '  ' })).some((m) => /請寫住宿原因，以及已向哪位主管提報/.test(m)), '事由空白擋（提示文字）');
  ok(probs(mk({ nights: '1', paid: '1200', file: 'F1', reason: 'x'.repeat(101) })).some((m) => /最多 100 字/.test(m)), '事由超過 100 字擋');
  const it = mk({ nights: '2', paid: '3000', file: 'F9', reason: ' 連續出差 ' });
  eq(st.itemBody(it), { k: 'stay', date: '2026-12-16', nights: 2, paid: 3000, reason: '連續出差', file: 'F9' }, '組 body：晚數、金額轉數字、事由去空白、帶收據檔號（不帶任何核給金額）');
  eq(st.buildBody({ ...S, items: [it] }).items[0], st.itemBody(it), 'buildBody 含住宿');
  eq(st.filesOf({ ...S, items: [it, st.newItem('park', '2026-12-16')] }), ['F9'], 'filesOf 含住宿收據');
  eq(st.itemBody(mk({ nights: 'x', paid: 'y', reason: '' })).nights, 'x', '亂填的晚數照實送（後端回錯）');
  ok([st.nightsNum('1'), st.nightsNum(' 30 '), st.nightsNum('0'), st.nightsNum('31'), st.nightsNum('1.0'), st.nightsNum('-1'), st.nightsNum(''), st.nightsNum('99999999999999999999')].join() === '1,30,,,,,,', '晚數解析邊界（1、30 可；0、31、小數、負數、空、超長 → null）');
  // 草稿來回、改完再送帶入
  const d = st.draftOf({ ...S, items: [it] });
  eq(d.items[0], { k: 'stay', date: '2026-12-16', nights: '2', paid: '3000', reason: ' 連續出差 ' }, '草稿存住宿欄位（不存收據檔號）');
  const back = st.stateFromDraft(JSON.parse(JSON.stringify(d)), '2026-12-20');
  ok(back.items[0].k === 'stay' && back.items[0].nights === '2' && back.items[0].paid === '3000' && back.items[0].file === '' && back.items[0].reason === ' 連續出差 ', '草稿還原：住宿欄位在、收據要重附');
  const fb = st.stateFromBody({ date_from: '2026-12-16', date_to: '2026-12-18', desc: 'x', items: [{ k: 'stay', date: '2026-12-16', nights: 2, paid: 3000, file: 'F9', reason: '連續出差', calc: { granted: 2400 } }] }, {});
  ok(fb.items[0].k === 'stay' && fb.items[0].nights === '2' && fb.items[0].paid === '3000' && fb.items[0].file === 'F9' && fb.items[0].reason === '連續出差', '改完再送：從單上的 body 帶回住宿');
  eq(st.groupErrors([{ path: 'items.0.nights', code: 'stay_out', msg: 'x' }, { path: 'items.0.date', code: 'stay_dup', msg: 'y' }], 1).byItem[0], ['x', 'y'], '後端住宿錯誤就近顯示在那一筆');

  // 簽核卡片（明細展開）
  const body = { v: 1, date_from: '2026-12-16', date_to: '2026-12-18', desc: '測試出差', cfg: { ver: 1, rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, fare_ver: 'TDX-2026-10-04', stay_cap: 1200 },
    days: [], items: [{ k: 'stay', date: '2026-12-16', nights: 2, paid: 3000, file: 'F9', reason: '<b>連續出差</b>，已向測試主管提報', calc: { nights: 2, cap_night: 1200, cap_total: 2400, granted: 2400, flags: ['cap_cut'] } }],
    totals: { drive: 0, transit: 0, park: 0, meal: 0, stay: 2400, total: 2400 }, warns: [] };
  const html = tc.travelBodyHtml({ body, amount: 2400 }, esc);
  ok(html.includes('2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400') && html.includes('住宿 2 晚') && html.includes('data-role="travel-stay-total"') && html.includes('交通、停車與住宿'), '卡片：算式、住宿 N 晚、住宿小計列、標題');
  ok(html.includes('&lt;b&gt;連續出差&lt;/b&gt;') && !html.includes('<b>連續出差</b>'), '卡片：住宿事由轉義（XSS）');
  ok(html.includes('data-flag="cap_cut"') && html.includes('住宿每晚 1,200'), '卡片：超過上限旗標、費率列帶住宿每晚上限');
  const old = { ...body, cfg: { ...body.cfg }, items: [{ k: 'park', date: '2026-12-16', paid: 100, file: 'F', calc: { day_cap_left: 240, granted: 100, flags: [] } }], totals: { drive: 0, transit: 0, park: 100, meal: 0, total: 100 } };
  delete old.cfg.stay_cap;
  const oh = tc.travelBodyHtml({ body: old, amount: 100 }, esc);
  ok(!oh.includes('住宿') && oh.includes('交通與停車') && oh.includes('本單費率：每公里 4.5 元、停車每日 240、餐費 100'), '舊單（沒有住宿、快照沒有 stay_cap）：畫面沒有任何住宿字樣、費率列逐字同以前');
  const nostay = { ...old, cfg: { ...old.cfg, stay_cap: 1200 } };
  ok(!tc.travelBodyHtml({ body: nostay, amount: 100 }, esc).includes('住宿'), '新單但沒有住宿明細：也不顯示住宿字樣');
  ok(tc.travelNotes(body).some((n) => n.code === 'cap_cut' && n.k === 'stay'), '住宿超過上限算「要注意」一項（同停車 cap_cut）');

  // CSV：住宿欄在最後，既有欄序不動
  const rowT = { id: 'APV-T7', rev: 1, type: 'travel', unit_name: '測試店', sender_name: '測試甲', amount: 2740, category: 'travel', desc: '出差', created_at: 1, travel: { drive: 0, transit: 0, park: 240, meal: 100, stay: 2400 } };
  const csv = lib.toCsv([rowT], () => 'T').split('\r\n');
  const head = csv[0].split(','), cells = csv[1].split(',');
  eq(head.slice(-6), ['開車騎車', '大眾運輸', '停車', '餐費', '住宿', '費用歸屬單位'], '核銷匯出 CSV：標題最後是 開車騎車、大眾運輸、停車、餐費、住宿、費用歸屬單位');
  eq(cells.slice(-6), ['0', '0', '240', '100', '2400', ''], '核銷匯出 CSV：含住宿的單住宿欄 2400');
  eq(lib.CSV_COLUMNS.slice(0, 13).map((c) => c[0]), ['id', 'rev', 'type', 'unit_name', 'sender_name', 'amount', 'category', 'vendor', 'desc', 'created_at', 'approved_at', 'done_at', 'handle_note'], '核銷匯出 CSV：既有欄序一個字不動');
  eq(lib.CSV_COLUMNS.slice(13).map((c) => c[0]), ['travel_drive', 'travel_transit', 'travel_park', 'travel_meal', 'travel_stay'], '核銷匯出 CSV：差旅小計欄順序（住宿在最後）');
  const rl = await import('../modules/remit/lib.js');
  const rc = rl.toCsv([{ id: 'T1', date: '2026-12-16', type_name: '差旅餐費', unit_name: 'u', payee: 'p', desc: '出差', category: '差旅餐費', amount: 2740, state: 'pending', self_pay: true, travel: { drive: 0, transit: 0, park: 240, meal: 100, stay: 2400 } }]).split('\r\n');
  eq(rc[0].split(',').slice(-5), ['開車騎車', '大眾運輸', '停車', '餐費', '住宿'], '匯款清單 CSV：標題最後五欄');
  eq(rc[1].split(',').slice(-5), ['0', '0', '240', '100', '2400'], '匯款清單 CSV：含住宿的單住宿欄 2400');
  eq(rl.CSV_COLUMNS.slice(0, 16).map((c) => c[0]), ['date', 'expense_date', 'type_name', 'unit_name', 'payee', 'desc', 'category', 'amount', 'bank_code', 'bank_name', 'branch', 'acct_name', 'acct_no', 'state', 'paid_date', 'id'], '匯款清單 CSV：日期後面多費用日期，其他欄序不動');
  ok(rl.CSV_COLUMNS.length === 21 && rl.CSV_COLUMNS[20][0] === 'travel_stay', '匯款清單 CSV：共 21 欄、最後一欄是住宿');

  // 設定頁：住宿每晚上限
  const cf = tcfg.cfgToForm({ rate_c: 450, park_cap: 240, stay_cap: 1200, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], landmarks: [] });
  ok(cf.stay_cap === '1200' && cf.stay_cap_on === true, '設定頁：讀出住宿每晚上限');
  const good = tcfg.formToCfg({ ...cf, stay_cap: '1500' });
  ok(good.cfg && good.cfg.stay_cap === 1500, '設定頁：存 1,500');
  ok(tcfg.formToCfg({ ...cf, stay_cap: '0' }).cfg.stay_cap === 0 && tcfg.formToCfg({ ...cf, stay_cap: '100000' }).cfg.stay_cap === 100000, '設定頁：0、100,000 可以');
  ['-1', '100001', '12.5', 'abc', '', '99999999999999999999'].forEach((v) => ok(!!tcfg.formToCfg({ ...cf, stay_cap: v }).error, `設定頁：住宿每晚上限「${v}」擋`));
  const oldForm = tcfg.cfgToForm({ rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], landmarks: [] });
  ok(oldForm.stay_cap_on === false && !('stay_cap' in tcfg.formToCfg(oldForm).cfg), '設定頁：後端沒回 stay_cap（舊版）→ 不送這一欄，其餘照舊');
  ok(tcfg.diffTravelCfg({ rate_c: 450, park_cap: 240, stay_cap: 1200, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], landmarks: [] }, { rate_c: 450, park_cap: 240, stay_cap: 1500, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], landmarks: [] }).join() === '住宿每晚上限：1200 → 1500', '設定頁：儲存前「改了什麼」列出住宿每晚上限');
  const form = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/travel-form.js'), 'utf8');
  ok(/每晚最多補助 \$\{money\(/.test(form) && /發票請開公司統編，超過的部分自付/.test(form) && /請寫住宿原因，以及已向哪位主管提報/.test(form), '送單頁：有「每晚最多補助…發票請開公司統編，超過的部分自付」與事由提示');
  ok(/stayOffered\(\) \? '<button[^']*data-act="add-stay"/.test(form), '送單頁：「＋ 住宿」只在開關開著（或原單本來就有住宿）時才畫');
}

// ── 照片上傳中重畫欄位（2026-12-31）：畫面顯示幾張，送出的 payload 就帶幾張 ─────
// 假 DOM 只做到 travel-form／照片挑選器用得到的部分；上傳的 fetch 先扣住，改完欄位才放行
{
  class Node {
    constructor() { this.q = new Map(); this.kids = []; this.on = {}; this.attrs = {}; this.style = {}; this.textContent = ''; this.html = ''; }
    set innerHTML(v) { this.html = v; this.q.clear(); this.kids = []; if (this.onHtml) this.onHtml(); }
    get innerHTML() { return this.html; }
    set outerHTML(v) { this.q.clear(); this.kids = []; }
    querySelector(s) { if (!this.q.has(s)) this.q.set(s, new Node()); return this.q.get(s); }
    querySelectorAll() { return []; }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    setAttribute(k, v) { this.attrs[k] = v; }
    appendChild(c) { this.kids.push(c); }
    insertAdjacentHTML() {}
    addEventListener(t, f) { this.on[t] = f; }
    removeEventListener(t) { delete this.on[t]; }
    remove() {}
  }
  globalThis.document = { createElement: (t) => (t === 'canvas' ? { getContext: () => ({ drawImage() {} }), toBlob: (cb) => cb(new Blob(['x'])) } : new Node()) };
  globalThis.createImageBitmap = async () => ({ width: 10, height: 10 });
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/jpeg;base64,eA=='; this.onload(); } };
  const held = [];
  globalThis.fetch = () => new Promise((resolve) => { held.push(() => resolve({ json: async () => ({ ok: true, data: { id: 'F-' + held.length, bytes: 1 } }) })); });
  const tick = () => new Promise((r) => setTimeout(r, 20));
  const { mountTravelForm } = await import('../modules/approvals/views/travel-form.js');

  async function scenario(tmode) {
    held.length = 0;
    const S = st.newState(TODAY);
    S.date_from = S.date_to = TODAY;
    S.desc = '測試';
    const it = st.newItem('transit', TODAY);
    it.tmode = tmode;
    S.items.push(it);
    const root = new Node();
    root.contains = () => true;
    let problems = [];
    const ctx = { fmt, ui: { toast() {}, dialog() {} }, api: { call: async () => ({ ok: true, data: { calc: { items: [], days: [], totals: {} }, amount: 1, errors: [], route: {} } }) } };
    const form = mountTravelForm(root, ctx, { state: S, today: TODAY, onState: (x) => { problems = x.problems; }, deps: { debounceMs: 0, fetchTrips: async () => ({ ok: true, data: { days: [] } }) } });
    // 重畫整個明細清單＝每張明細都是新元素（舊的照片欄位一起丟掉）
    root.querySelector('[data-role="items"]').onHtml = () => { [...root.q.keys()].filter((k) => k.includes('tv-item')).forEach((k) => root.q.delete(k)); };
    const slot = () => root.querySelector(`[data-role="tv-item"][data-uid="${it.uid}"]`).querySelector('[data-role="photo-slot"]');
    const picker = () => slot().kids[slot().kids.length - 1];
    const fire = (type, attrs, value) => { const t = new Node(); t.attrs = attrs; t.value = value; t.closest = () => t; root.on[type]({ target: t }); };
    await tick();
    picker().querySelector('[data-role="photo-file"]').on.change({ target: { files: [new Blob(['x'])], value: '' } });
    await tick();
    return {
      mode: (v) => fire('change', { 'data-f': 'tmode', 'data-uid': it.uid }, v),
      dateTo: (v) => fire('change', { 'data-f': 'date_to' }, v),
      del: () => fire('click', { 'data-act': 'del', 'data-uid': it.uid }),
      busyShown: async () => { fire('input', { 'data-f': 'desc' }, '測試'); await tick(); return problems.includes('照片還在上傳，請稍等'); },
      release: async () => { held.splice(0).forEach((f) => f()); await tick(); },
      shown: () => (picker().querySelector('[data-role="photo-list"]').innerHTML.match(/<img/g) || []).length,
      sent: () => st.filesOf(S).length,
      destroy: () => form.destroy()
    };
  }

  let s = await scenario('drive');
  ok(await s.busyShown(), '上傳中：擋送出（照片還在上傳）');
  await s.release();
  eq([s.shown(), s.sent(), await s.busyShown()], [1, 1, false], '沒動欄位：上傳完成畫面 1 張、payload 帶 1 張');
  s.destroy();

  s = await scenario('drive');
  s.mode('tra'); s.mode('drive');
  ok(!(await s.busyShown()), 'A 開車→台鐵→開車：舊欄位的上傳不卡送出');
  await s.release();
  eq([s.shown(), s.sent()], [0, 0], 'A 開車→台鐵→開車：畫面 0 張、payload 也 0 張');
  s.destroy();

  s = await scenario('hsr');
  s.mode('drive'); s.mode('hsr');
  await s.release();
  eq([s.shown(), s.sent()], [0, 0], 'B 高鐵→開車→高鐵：畫面 0 張、payload 也 0 張');
  s.destroy();

  s = await scenario('drive');
  s.dateTo('2026-12-19');
  ok(await s.busyShown(), 'C 上傳中改起訖日期：仍擋送出（照片還在上傳）');
  await s.release();
  eq([s.shown(), s.sent()], [1, 1], 'C 上傳中改起訖日期：畫面 1 張、payload 帶 1 張');
  s.destroy();

  s = await scenario('drive');
  s.del();
  await s.release();
  eq([s.sent(), await s.busyShown()], [0, false], '上傳中刪掉那一筆：payload 0 張、不卡送出');
  s.destroy();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
