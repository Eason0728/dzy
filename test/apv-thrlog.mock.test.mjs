// node test/apv-thrlog.mock.test.mjs —— 核決權限「修改紀錄」（2026-12-24）：apvThresholdGet 只對系統管理者（role admin）多回
// data.log（最新在前、最多 20 筆 {at, by, by_name, before, after}）與 data.log_total（apv_threshold_log 裡 form_type 'spend' 的總列數）。
// 其他人（已開通同仁、platform.staff、'*' 權限但不是 role admin 的角色、停用帳號、壞 token、batchRead）都拿不到這兩個鍵；
// 存檔（apvThresholdSave）寫進分頁的內容不變。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, PEOPLE, J, eq, counter, post, rowsOf, tp } from './fixtures/apv-adv-harness.mjs';

const T = counter();
const ok = T.ok;
// 多一位有 staff 列的系統管理者（by_name 要查得到姓名）；u001 是沒有 staff 列的系統管理者（by_name＝帳號顯示名稱，2026-12-30 起）
const ADMIN_NAME = '系統管理者';
const PPL = PEOPLE.concat([['DZY940', '測試管', 'admin', 'dzy-hq', 'mgmt', 'hs']]);
const mk = (o) => freshApp(Object.assign({ people: PPL }, o || {}));
const LOGH = ['at', 'actor', 'form_type', 'before_json', 'after_json'];
const view = (rows) => rows.map((r, i) => ({ seq: i + 1, max: r.max, store_role: r.store_role, hq_role: r.hq_role }));
const TA = [{ max: 3000, store_role: 'head', hq_role: 'head' }, { max: 20000, store_role: 'gm', hq_role: 'gm' }, { max: null, store_role: 'chair', hq_role: 'chair' }];
const TB = [{ max: 8000, store_role: 'brand_dir', hq_role: 'head' }, { max: null, store_role: 'ceo', hq_role: 'ceo' }];
const save = (app, who, rows) => {
  const ver = post(app, 'admin', 'apvThresholdGet', {}).data.ver;
  const r = post(app, who, 'apvThresholdSave', { expected_ver: ver, rows });
  if (!r.ok) throw new Error('存檔失敗 ' + J(r));
  return r;
};
const snapSheets = (app) => J(Object.keys(app.sheets).sort().map((k) => [k, app.sheets[k]._data]));

// ============================================================
// 1. 非系統管理者：沒有 log、log_total 這兩個鍵；鍵清單與值與改版前相同（{ver, rows}；單位請款開關開才多 unitpay_v2_on）
// ============================================================
{
  const app = mk();
  const D = post(app, 'admin', 'apvThresholdGet', {}).data;   // 預設表
  save(app, 'DZY940', TA);   // 先讓 log 有資料：非管理者仍不能看到
  const t = app.sb.apvReadTable_();
  const expect = { ver: t.ver, rows: t.rows.map((r) => ({ seq: r.seq, max: r.max, store_role: r.store_role, hq_role: r.hq_role })) };
  let calls = 0;
  const real = app.sb.apvThrLogView_;
  app.sb.apvThrLogView_ = (c) => { calls++; return real(c); };
  const g1 = post(app, 'DZY901', 'apvThresholdGet', {});   // 已開通的同仁（role staff）
  ok(g1.ok && eq(Object.keys(g1), ['ok', 'data']) && eq(Object.keys(g1.data), ['ver', 'rows']) && J(g1.data) === J(expect),
    '已開通的同仁：data 鍵清單＝[ver, rows]（沒有 log、log_total），值＝目前的表', { keys: Object.keys(g1.data || {}) });
  const g2 = post(app, 'DZY911', 'apvThresholdGet', {});   // role hr＝有 platform.staff
  ok(g2.ok && eq(Object.keys(g2.data), ['ver', 'rows']) && J(g2.data) === J(expect), '有 platform.staff 權限的人：data 鍵清單＝[ver, rows]，值與已開通同仁相同', { keys: Object.keys(g2.data || {}) });
  ok(g1.data.log === undefined && g1.data.log_total === undefined && !('log' in g1.data) && !('log_total' in g1.data), '　不是空陣列，是沒有這兩個鍵');
  ok(calls === 0, '　非管理者的請求完全不讀修改紀錄（apvThrLogView_ 沒被呼叫）');
  const leak = PPL.filter((p) => p[2] !== 'admin').map((p) => [p[0], post(app, p[0], 'apvThresholdGet', {})])
    .filter(([, r]) => r.ok && (!eq(Object.keys(r.data), ['ver', 'rows']) || J(r.data) !== J(expect) || /by_name|測試管/.test(J(r))));
  const nOk = PPL.filter((p) => p[2] !== 'admin' && post(app, p[0], 'apvThresholdGet', {}).ok).length;
  ok(leak.length === 0 && nOk >= 10 && calls === 0, `名單上所有不是 role admin 的人（讀得到的 ${nOk} 位）：回應都只有 [ver, rows]，看不到操作者姓名`, leak.map((x) => x[0]));
  // 單位請款開關開：非管理者的鍵清單＝改版前的 [ver, rows, unitpay_v2_on]
  app.props.APV_UNITPAY_V2_ON = '1';
  const g3 = post(app, 'DZY901', 'apvThresholdGet', {});
  ok(g3.ok && eq(Object.keys(g3.data), ['ver', 'rows', 'unitpay_v2_on']) && g3.data.unitpay_v2_on === true, '單位請款開關開：非管理者鍵清單＝[ver, rows, unitpay_v2_on]', Object.keys(g3.data));
  delete app.props.APV_UNITPAY_V2_ON;
  // '*' 權限但 role 不是 admin：讀得到表，拿不到紀錄
  app.sheets.roles._data.push(['super', '全權測試', '*']);
  app.sheets.users._data.forEach((r) => { if (r[1] === 'DZY905') r[3] = 'super'; });
  app.tok.SUPER = app.sb.issueToken_({ id: 'u905', role: 'super', node: '' });
  const g4 = post(app, 'SUPER', 'apvThresholdGet', {});
  ok(g4.ok && eq(Object.keys(g4.data), ['ver', 'rows']) && calls === 0, "權限 '*' 但 role 不是 admin：data 只有 [ver, rows]", g4);
  // 停用的系統管理者、壞 token：整個查詢被擋，沒有 data
  app.sheets.users._data.forEach((r) => { if (r[0] === 'u001') r[7] = 'FALSE'; });
  const g5 = post(app, 'admin', 'apvThresholdGet', {});
  ok(g5.ok === false && g5.data === undefined && calls === 0, '停用的系統管理者帳號：查詢被擋、沒有 data', g5);
  app.sheets.users._data.forEach((r) => { if (r[0] === 'u001') r[7] = 'TRUE'; });
  const g6 = post(app, 'nobody', 'apvThresholdGet', {});
  ok(g6.ok === false && g6.error === 'unauthorized' && g6.data === undefined, '壞 token：unauthorized、沒有 data', g6);
  // batchRead 不收 apvThresholdGet（不在首頁白名單）：系統管理者經 batchRead 也拿不到
  const b = post(app, 'admin', 'batchRead', { items: [{ action: 'apvThresholdGet', payload: {} }] });
  ok(b.ok && b.data.results.length === 1 && b.data.results[0].ok === false && !/log/.test(J(b.data.results[0])) && app.sb.CODE_BATCH_READ_ACTIONS.indexOf('apvThresholdGet') === -1,
    'batchRead 帶 apvThresholdGet：那一筆回錯（不在白名單），沒有紀錄', b);
  // 系統管理者對照：同一個 app 拿得到
  const a = post(app, 'admin', 'apvThresholdGet', {});
  ok(a.ok && Array.isArray(a.data.log) && a.data.log_total === 1 && calls === 1, '對照組：系統管理者拿得到 log、log_total');
  ok(eq(Object.keys(a.data), ['ver', 'rows', 'adv', 'log', 'log_total']) && J(a.data.rows) === J(expect.rows) && a.data.ver === expect.ver, '系統管理者鍵清單＝[ver, rows, adv, log, log_total]，ver／rows 與非管理者相同', Object.keys(a.data));
  ok(D.log_total === 0 && eq(D.log, []), '剛建好的表（還沒存過）：log＝[]、log_total＝0');
}

// ============================================================
// 2. 系統管理者：存兩次不同內容 → log 兩筆、最新在前、before／after 與當時一致、by／by_name 正確
// ============================================================
{
  const app = mk();
  const D = post(app, 'admin', 'apvThresholdGet', {}).data.rows;
  const t1 = tp('2026-12-20 09:15'), t2 = tp('2026-12-21 14:40');
  app.now = t1; save(app, 'DZY940', TA);
  app.now = t2; save(app, 'admin', TB);
  const before = snapSheets(app);
  const g = post(app, 'admin', 'apvThresholdGet', {});
  ok(snapSheets(app) === before, '讀修改紀錄不寫任何分頁');
  const L = g.data.log;
  ok(g.ok && L.length === 2 && g.data.log_total === 2, 'log 兩筆、log_total＝2', g.data);
  ok(J(L[0]) === J({ at: t2, by: 'u001', by_name: ADMIN_NAME, before: view(TA), after: view(TB) }), '第 1 筆＝最新那次（沒有 staff 列的管理者：by_name＝帳號顯示名稱，不再是帳號代碼；before＝上一版、after＝這次存的）', L[0]);
  ok(J(L[1]) === J({ at: t1, by: 'DZY940', by_name: '測試管', before: D, after: view(TA) }), '第 2 筆＝第一次（有 staff 列：by_name＝姓名；before＝預設表）', L[1]);
  ok(L.every((e) => eq(Object.keys(e), ['at', 'by', 'by_name', 'before', 'after'])) && L.every((e) => e.before.concat(e.after).every((r) => eq(Object.keys(r), ['seq', 'max', 'store_role', 'hq_role']))),
    '每筆只有 at、by、by_name、before、after；每列只有 seq、max、store_role、hq_role');
  // at 格式與差旅設定修改紀錄一致（毫秒數字）
  const tc = post(app, 'admin', 'apvTravelCfgGet', {});
  ok(typeof L[0].at === 'number' && (!tc.ok || !(tc.data.log || []).length || typeof tc.data.log[0].at === 'number'), 'at 是毫秒數字（同差旅設定修改紀錄）');
  // 系統帳號寫的紀錄：by_name＝系統（比照 apvName_）
  app.sheets.apv_threshold_log._data.push([t2 + 1, 'system', 'spend', J(view(TB)), J(view(TB))]);
  const s = post(app, 'admin', 'apvThresholdGet', {}).data;
  ok(s.log[0].by === 'system' && s.log[0].by_name === '系統' && s.log_total === 3, "actor＝'system' → by_name＝系統");
}

// ============================================================
// 3. 存 22 次 → log 20 筆（最新的 20 筆）、log_total＝22
// ============================================================
{
  const app = mk();
  const base = tp('2026-12-01 08:00');
  for (let i = 1; i <= 22; i++) { app.now = base + i * 60000; save(app, i % 2 ? 'DZY940' : 'admin', i % 2 ? TA : TB); }
  const g = post(app, 'admin', 'apvThresholdGet', {}).data;
  ok(g.log.length === 20 && g.log_total === 22, '存 22 次：log 20 筆、log_total＝22', { n: g.log.length, total: g.log_total });
  ok(eq(g.log.map((e) => e.at), Array.from({ length: 20 }, (_, k) => base + (22 - k) * 60000)), '　是最新的 20 筆（第 22 次到第 3 次，新到舊）');
  ok(g.log[0].by === 'u001' && J(g.log[0].before) === J(view(TA)) && J(g.log[0].after) === J(view(TB)), '　第 1 筆＝第 22 次（偶數次＝u001 存 TB，改前是 TA）', g.log[0]);
  ok(g.log[19].by === 'DZY940' && g.log[19].by_name === '測試管' && J(g.log[19].before) === J(view(TB)) && J(g.log[19].after) === J(view(TA)), '　第 20 筆＝第 3 次（奇數次＝DZY940 存 TA，改前是 TB）', g.log[19]);
  ok(!g.log.some((e) => e.at === base + 60000 || e.at === base + 2 * 60000), '　最舊的第 1、2 次不在 log 裡（但算在 log_total）');
}

// ============================================================
// 4. 分頁不存在 → log: []、log_total: 0，查詢不報錯，其他鍵照常
// ============================================================
{
  const app = mk();
  save(app, 'DZY940', TA);
  const withSheet = post(app, 'admin', 'apvThresholdGet', {}).data;
  delete app.sheets.apv_threshold_log;
  const g = post(app, 'admin', 'apvThresholdGet', {});
  ok(g.ok && eq(g.data.log, []) && g.data.log_total === 0, '分頁不存在：log＝[]、log_total＝0、ok', g);
  ok(eq(Object.keys(g.data), Object.keys(withSheet)) && J(g.data.rows) === J(withSheet.rows) && g.data.ver === withSheet.ver && J(g.data.adv) === J(withSheet.adv), '　其他鍵（ver、rows、adv）照常');
  ok(post(app, 'DZY901', 'apvThresholdGet', {}).ok && eq(Object.keys(post(app, 'DZY901', 'apvThresholdGet', {}).data), ['ver', 'rows']), '　非管理者照舊');
  // 分頁不存在時存檔照舊（不建表、不寫）
  const sv = post(app, 'admin', 'apvThresholdSave', { expected_ver: g.data.ver, rows: TB });
  ok(sv.ok && app.sheets.apv_threshold_log === undefined, '　分頁不存在時存檔照舊成功、不自動建分頁');
}

// ============================================================
// 5. 壞資料：壞掉的 before_json → 那一筆 before＝null；form_type 不是 'spend' 的列不出現、不算數
// ============================================================
{
  const app = mk();
  const t0 = tp('2026-12-22 10:00');
  app.now = t0; save(app, 'DZY940', TA);
  const sh = app.sheets.apv_threshold_log._data;
  const good = J(view(TB));
  const many = (n) => J(Array.from({ length: n }, (_, i) => ({ seq: i + 1, max: i + 1, store_role: 'head', hq_role: 'head' })));
  const CASES = [
    ['{壞掉的', good, '解析失敗', null],
    ['{"seq":1}', good, '不是陣列（物件）', null],
    ['5', good, '不是陣列（數字）', null],
    ['', good, '空白', null],
    ['[1,2]', good, '元素是數字', null],
    ['[null]', good, '元素是 null', null],
    ['[[1]]', good, '元素是陣列', null],
    [many(101), good, '元素 101 個（超過 100）', null],
    [many(100), good, '元素 100 個（上限內）', JSON.parse(many(100))],
    ['[]', good, '空陣列', []],
    [J([{ seq: '1', max: 'abc', store_role: '<img src=x onerror=alert(1)>', hq_role: 7, extra: 'x', pass: 'y' }]), good, '型別不對、多餘欄位、HTML 字串',
      [{ seq: null, max: null, store_role: '<img src=x onerror=alert(1)>', hq_role: '7' }]],
    [J([{ seq: 1, max: 1e400, store_role: 'x'.repeat(500), hq_role: { a: 1 } }]), good, '無限大、超長字串、物件欄位',
      [{ seq: 1, max: null, store_role: 'x'.repeat(40), hq_role: '' }]]
  ];
  CASES.forEach(([bj], i) => sh.push([t0 + 1 + i, 'DZY901', 'spend', bj, good]));
  sh.push([t0 + 100, 'DZY901', 'travel', good, good]);   // 不是 spend：不出現、不算
  sh.push([t0 + 101, 'DZY901', '', good, good]);         // form_type 空白：不出現、不算
  sh.push(['', '', '', '', '']);                         // 整列空白
  sh.push([t0 + 102, 'DZY901', ' spend ', good, '{壞']);   // 前後空白的 spend 算（比照 apvReadTable_ 的 apvStr_）；after 壞
  sh.push(['不是時間', 'constructor', 'spend', good, good]);   // at 不是數字 → 0；actor 是內建屬性名
  sh.push([t0 + 104, '__proto__', 'spend', J([{ seq: 1, max: null, store_role: 'gm', hq_role: 'gm' }]), '=IMPORTXML("http://x")']);
  const before = snapSheets(app);
  const g = post(app, 'admin', 'apvThresholdGet', {});
  ok(g.ok, '壞資料不讓查詢失敗', g);
  const L = g.data.log;
  const nSpend = 1 + CASES.length + 3;
  ok(g.data.log_total === nSpend && L.length === nSpend, `log_total＝spend 列數 ${nSpend}（不含 travel、空白 form_type、整列空白）`, { total: g.data.log_total, n: L.length });
  ok(!L.some((e) => e.at === t0 + 100 || e.at === t0 + 101), "form_type 不是 'spend' 的列不出現");
  const latest = L.slice().reverse();   // 舊到新，對齊寫入順序
  ok(J(latest[0]) === J({ at: t0, by: 'DZY940', by_name: '測試管', before: post(mk(), 'admin', 'apvThresholdGet', {}).data.rows, after: view(TA) }), '正常那一筆不受影響');
  CASES.forEach(([, , name, want], i) => {
    const e = latest[1 + i];
    ok(e.at === t0 + 1 + i && J(e.before) === J(want) && J(e.after) === J(view(TB)) && e.by === 'DZY901' && e.by_name === '測試甲', `before ${name} → ${want === null ? 'null' : '照形狀回'}；after 正常`, e);
  });
  const k = 1 + CASES.length;
  ok(latest[k].at === t0 + 102 && latest[k].after === null && J(latest[k].before) === J(view(TB)), "' spend '（前後空白）算 spend；after 壞 → null、before 正常", latest[k]);
  ok(latest[k + 1].at === 0 && latest[k + 1].by === 'constructor' && latest[k + 1].by_name === 'constructor', "at 不是數字 → 0；actor 'constructor' → by_name＝原值（不會查到內建屬性）", latest[k + 1]);
  ok(latest[k + 2].by === '__proto__' && latest[k + 2].by_name === '__proto__' && latest[k + 2].after === null && J(latest[k + 2].before) === J([{ seq: 1, max: null, store_role: 'gm', hq_role: 'gm' }]),
    "actor '__proto__' → by_name＝原值；after 是公式字串 → null", latest[k + 2]);
  ok(L.every((e) => typeof e.by_name === 'string' && typeof e.by === 'string' && typeof e.at === 'number'), 'by、by_name 一律字串，at 一律數字');
  ok(snapSheets(app) === before, '讀壞資料也不寫任何分頁');
  // 非管理者仍然只有 [ver, rows]
  ok(eq(Object.keys(post(app, 'DZY901', 'apvThresholdGet', {}).data), ['ver', 'rows']), '有壞資料時非管理者照舊');
}

// ============================================================
// 5b. at 不是有限數字（Infinity、-Infinity、1e999、非數字、空白）→ 0，JSON 序列化後也不能變 null；正常時間戳照舊原值
// ============================================================
{
  const app = mk();
  const t0 = tp('2026-12-22 10:00');
  app.now = t0; save(app, 'DZY940', TA);
  const rows = app.sheets.apv_threshold_log._data;
  const good = J(view(TB));
  const BAD = ['Infinity', '-Infinity', '1e999', 'abc', ''];
  BAD.forEach((v) => rows.push([v, 'DZY901', 'spend', good, good]));
  rows.push([t0 + 5, 'DZY901', 'spend', good, good]);   // 正常時間戳
  const g = post(app, 'admin', 'apvThresholdGet', {});
  ok(g.ok && g.data.log_total === BAD.length + 2, '壞時間列也照常查詢、照常計數', g.data && g.data.log_total);
  const latest = g.data.log.slice().reverse();   // 舊到新
  const parsed = JSON.parse(J(g));
  const pl = parsed.data.log.slice().reverse();
  BAD.forEach((v, i) => {
    const e = latest[1 + i];
    ok(e.at === 0 && typeof e.at === 'number' && pl[1 + i].at === 0 && pl[1 + i].at !== null, `at＝'${v}' → 數字 0，JSON 序列化後也是 0（不是 null）`, { at: e.at, json: pl[1 + i].at });
  });
  const last = latest[BAD.length + 1];
  ok(last.at === t0 + 5 && pl[BAD.length + 1].at === t0 + 5 && latest[0].at === t0, '正常時間戳照舊原值');
}

// ============================================================
// 6. 不改寫入：存檔寫進 apv_threshold_log 的內容與回應照舊
// ============================================================
{
  const app = mk();
  const D = post(app, 'admin', 'apvThresholdGet', {}).data;
  app.now = tp('2026-12-23 11:11');
  const sv = post(app, 'DZY940', 'apvThresholdSave', { expected_ver: D.ver, rows: TA });
  ok(sv.ok && eq(Object.keys(sv.data), ['ver', 'diff']) && sv.data.ver === D.ver + 1, '存檔回應鍵清單照舊 [ver, diff]', sv);
  const rows = rowsOf(app, 'apv_threshold_log');
  ok(rows.length === 1 && eq(app.sheets.apv_threshold_log._data[0], LOGH) && J(app.sheets.apv_threshold_log._data[1]) === J([tp('2026-12-23 11:11'), 'DZY940', 'spend', J(D.rows), J(view(TA))]),
    '寫進分頁的一列＝[at, actor, spend, 改前 JSON, 改後 JSON]（與改版前相同）', app.sheets.apv_threshold_log._data[1]);
  ok(post(app, 'DZY901', 'apvThresholdSave', { expected_ver: sv.data.ver, rows: TB }).error === 'forbidden' && rowsOf(app, 'apv_threshold_log').length === 1, '非管理者存檔照舊 forbidden、不寫紀錄');
}

T.done();
