// node test/apv-thrlog-edge.mock.test.mjs —— 核決權限「修改紀錄」的邊角情況（2026-12-25，補 Codex 第 2 輪的兩個提醒）：
//   (a) 快照 max 是 1e999（超出數字範圍）：一定要用「原始 JSON 字串」餵進分頁——用物件 JSON.stringify 會先把 Infinity 變成 null，測不到 JSON.parse 真的解出 Infinity 的那條路。
//   (b) 三種直接情境：過期的 token、管理者被降級後沿用舊 token、極深巢狀的資料。
// 只讀、不改後端；測的是真的 apps-script/platform/Approvals.gs（經 apv-adv-harness 載進 vm）。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, PEOPLE, J, eq, counter, post, tp } from './fixtures/apv-adv-harness.mjs';

const T = counter();
const ok = T.ok;
// 多一位有 staff 列的系統管理者 DZY940（降級後仍是「已開通同仁」，才讀得到核決表；u001 沒有 staff 列）
const PPL = PEOPLE.concat([['DZY940', '測試管', 'admin', 'dzy-hq', 'mgmt', 'hs']]);
const mk = () => freshApp({ people: PPL });
const view = (rows) => rows.map((r, i) => ({ seq: i + 1, max: r.max, store_role: r.store_role, hq_role: r.hq_role }));
const TA = [{ max: 3000, store_role: 'head', hq_role: 'head' }, { max: null, store_role: 'chair', hq_role: 'chair' }];
const GOOD = J(view(TA));
const save = (app, who, rows) => {
  const ver = post(app, 'admin', 'apvThresholdGet', {}).data.ver;
  const r = post(app, who, 'apvThresholdSave', { expected_ver: ver, rows });
  if (!r.ok) throw new Error('存檔失敗 ' + J(r));
};
const snapSheets = (app) => J(Object.keys(app.sheets).sort().map((k) => [k, app.sheets[k]._data]));
const pushLog = (app, before, after, at) => app.sheets.apv_threshold_log._data.push([at, 'DZY901', 'spend', before, after]);

// ============================================================
// A. 快照 max＝1e999：原始 JSON 字串（字串本身含 1e999）→ JSON.parse 解出 Infinity → 該欄 null，其他欄與其他列照舊
// ============================================================
{
  const app = mk();
  const t0 = tp('2026-12-22 10:00');
  app.now = t0; save(app, 'admin', TA);
  const RAW_BEFORE = '[{"seq":1,"max":1e999,"store_role":"head","hq_role":"head"},{"seq":2,"max":-1e999,"store_role":"gm","hq_role":"gm"},{"seq":3,"max":2e3,"store_role":"chair","hq_role":"chair"}]';
  const RAW_AFTER = '[{"seq":1,"max":1e999}]';
  // 前提：這兩串原始字串真的含 1e999，而且 JSON.parse 真的解出 Infinity（不是 null）——否則這個案例就沒測到該測的路徑
  ok(RAW_BEFORE.indexOf('1e999') !== -1 && RAW_AFTER.indexOf('1e999') !== -1, 'A0 餵進分頁的是原始字串，字串本身含 1e999');
  ok(JSON.parse(RAW_AFTER)[0].max === Infinity && JSON.parse(RAW_BEFORE)[1].max === -Infinity, 'A0 前提：JSON.parse 這兩串會解出 Infinity／-Infinity（不是 null）');
  ok(J({ max: 1e999 }) === '{"max":null}', 'A0 對照：用物件再序列化會先變 null（所以舊測試測不到這條路）');
  pushLog(app, RAW_BEFORE, RAW_AFTER, t0 + 1);
  const before = snapSheets(app);
  const g = post(app, 'admin', 'apvThresholdGet', {});
  ok(g.ok && g.data.log_total === 2, 'A1 含 1e999 的快照不讓查詢失敗、照常計數', g);
  const e = g.data.log[0];
  ok(e.at === t0 + 1 && e.by === 'DZY901', 'A2 那一筆是最新一筆', e);
  ok(J(e.before) === J([
    { seq: 1, max: null, store_role: 'head', hq_role: 'head' },
    { seq: 2, max: null, store_role: 'gm', hq_role: 'gm' },
    { seq: 3, max: 2000, store_role: 'chair', hq_role: 'chair' }]),
  'A3 before：max＝1e999、-1e999 都轉 null（不是 Infinity、不是 0、不是整列丟掉）；同列其他欄與下一列照舊（2e3 → 2000）', e.before);
  ok(J(e.after) === J([{ seq: 1, max: null, store_role: '', hq_role: '' }]), 'A4 after（原始字串只有 seq、max）：max＝null；缺的角色欄補 \'\'', e.after);
  ok(J(g).indexOf('Infinity') === -1 && JSON.parse(J(g)).data.log[0].before[0].max === null, 'A5 序列化後的回應是 null（沒有 Infinity、沒有 null 以外的怪值）');
  ok(J(g.data.log[1].after) === GOOD && J(g.data.log[1].before) !== J(g.data.log[1].after), 'A6 前一筆正常紀錄不受影響', g.data.log[1]);
  ok(snapSheets(app) === before, 'A7 讀取不寫任何分頁');
  // 直接看後端回傳的「序列化之前」的值：JSON.stringify 會把 Infinity 也變成 null，只看 HTTP 回應抓不到 isFinite 防護被拿掉
  const sideB = app.sb.apvThrLogSide_(RAW_BEFORE);
  ok(sideB[0].max === null && sideB[1].max === null && sideB[2].max === 2000 && !sideB.some((r) => r.max === Infinity || r.max === -Infinity),
    'A8 apvThrLogSide_（原始字串，序列化之前）：max 是 null（不是 Infinity／-Infinity）', sideB.map((r) => String(r.max)));
  const view0 = app.sb.apvThrLogView_(app.sb.apvEnter_(app.tok.admin));
  ok(view0.log[0].before[0].max === null && view0.log[0].after[0].max === null && view0.log[0].before[1].max === null,
    'A9 apvThrLogView_（序列化之前）：before、after 的 max 都是 null', [view0.log[0].before[0].max, view0.log[0].after[0].max]);
}

// ============================================================
// B. 過期的 token：簽章正確但 e（到期秒數）已過 → 一律 unauthorized，沒有 data、沒有 log
// ============================================================
{
  const app = mk();
  app.now = tp('2026-12-22 10:00'); save(app, 'admin', TA);
  let calls = 0;
  const real = app.sb.apvThrLogView_;
  app.sb.apvThrLogView_ = (c) => { calls++; return real(c); };
  const nowSec = Math.floor(Date.now() / 1000);
  const mkTok = (e, user) => app.sb.signPayload_({ u: user || 'u001', r: 'admin', n: '', e, i: Date.now() });
  // 對照：同一組內容、到期時間還沒到的 token 拿得到（證明下面的失敗是「過期」造成的，不是 token 組法錯）
  app.tok.FRESH = mkTok(nowSec + 600);
  const f = post(app, 'FRESH', 'apvThresholdGet', {});
  ok(f.ok && Array.isArray(f.data.log) && f.data.log_total === 1 && calls === 1, 'B0 對照：沒過期的管理者 token 拿得到 log', f);
  // 過期：剛過 1 秒、過期 1 小時、過期 1 年
  [['剛過期 1 秒', nowSec - 1], ['過期 1 小時', nowSec - 3600], ['過期 1 年', nowSec - 365 * 86400]].forEach(([name, e]) => {
    app.tok.OLD = mkTok(e);
    const r = post(app, 'OLD', 'apvThresholdGet', {});
    ok(r.ok === false && r.error === 'unauthorized' && r.message === '登入已失效，請重新登入' && r.data === undefined && !/log/.test(J(r)), `B1 ${name}的管理者 token：被擋（登入已失效）、沒有 data／log`, r);
  });
  ok(calls === 1, 'B2 過期 token 的請求完全沒走到讀修改紀錄（apvThrLogView_ 沒被多叫）', calls);
  // 過期的 token 只要簽章對就不能靠改 payload 續命：把 e 改大但沿用舊簽章 → 簽章對不上
  const old = mkTok(nowSec - 3600);
  const [pp, sig] = old.split('.');
  const pl = JSON.parse(Buffer.from(pp, 'base64url').toString('utf8')); pl.e = nowSec + 3600;
  app.tok.FORGE = Buffer.from(J(pl)).toString('base64url') + '.' + sig;
  const fr = post(app, 'FORGE', 'apvThresholdGet', {});
  ok(fr.ok === false && fr.data === undefined && calls === 1, 'B3 把過期 token 的 e 改大、沿用舊簽章：驗不過、沒有 log', fr);
}

// ============================================================
// C. 管理者被降級後沿用舊 token：token 裡還寫 r:'admin'，但 users 分頁的角色已改 → 以分頁為準，不再有 log
// ============================================================
{
  const app = mk();
  const t0 = tp('2026-12-22 10:00');
  app.now = t0; save(app, 'admin', TA);
  let calls = 0;
  const real = app.sb.apvThrLogView_;
  app.sb.apvThrLogView_ = (c) => { calls++; return real(c); };
  const setRole = (id, role) => app.sheets.users._data.forEach((r) => { if (r[0] === id) r[3] = role; });
  const rowOf = (id) => app.sheets.users._data.findIndex((r) => r[0] === id) + 1;
  const oldTok = app.tok.DZY940;   // 降級前簽的 token，payload r＝'admin'
  const g0 = post(app, 'DZY940', 'apvThresholdGet', {});
  ok(g0.ok && g0.data.log_total === 1 && calls === 1, 'C0 降級前：舊 token 拿得到 log（對照）', g0);
  // 降級：u940 的角色改成 staff（users 分頁第 4 欄），token 不重發
  setRole('u940', 'staff');
  const pl = JSON.parse(Buffer.from(oldTok.split('.')[0], 'base64url').toString('utf8'));
  ok(pl.r === 'admin' && app.tok.DZY940 === oldTok, 'C1 前提：手上的舊 token 簽的角色還是 admin');
  const g1 = post(app, 'DZY940', 'apvThresholdGet', {});
  ok(g1.ok === true && eq(Object.keys(g1.data), ['ver', 'rows']) && g1.data.log === undefined && g1.data.log_total === undefined && !('log' in g1.data) && !('log_total' in g1.data),
    'C2 降級後沿用舊 token：還讀得到核決表（已開通同仁本來就能讀），但沒有 log、log_total、adv 這些管理者專屬的鍵', Object.keys(g1.data || {}));
  ok(calls === 1 && !/by_name|測試甲|DZY901/.test(J(g1)), 'C3 降級後的請求沒走讀修改紀錄（apvThrLogView_ 沒被多叫）、回應裡沒有操作者資料', calls);
  // 降級成沒有任何權限的角色：同樣拿不到 log
  app.sheets.roles._data.push(['nobody', '無權限', '']);
  setRole('u940', 'nobody');
  const g2 = post(app, 'DZY940', 'apvThresholdGet', {});
  ok(!(g2.ok && g2.data && (g2.data.log !== undefined || g2.data.log_total !== undefined)) && calls === 1, 'C4 降到沒有任何權限的角色：舊 token 也拿不到 log', g2);
  // 沒有 staff 列的管理者（u001）降級：連核決表都讀不到（forbidden），更不會有 log
  const u1 = app.tok.admin;
  setRole('u001', 'staff');
  const g5 = post(app, 'admin', 'apvThresholdGet', {});
  ok(g5.ok === false && g5.error === 'forbidden' && g5.data === undefined && calls === 1, 'C5 沒有 staff 列的管理者降級後沿用舊 token：forbidden、沒有 data', g5);
  setRole('u001', 'admin');
  ok(post(app, 'admin', 'apvThresholdGet', {}).ok && calls === 2 && app.tok.admin === u1, 'C5b 對照：改回 admin 後同一張舊 token 又拿得到（證明上面是角色造成的）');
  // 反向對照：token 寫 staff、分頁已升成 admin → 以分頁為準，拿得到（角色不是看 token 裡的 r）
  setRole('u940', 'admin');
  app.tok.STALE = app.sb.issueToken_({ id: 'u940', role: 'staff', node: '' });
  const g3 = post(app, 'STALE', 'apvThresholdGet', {});
  ok(g3.ok && Array.isArray(g3.data.log) && calls === 3, 'C6 對照：token 裡寫 staff、分頁角色是 admin → 看分頁（不信 token 裡的 r）', g3);
  // 降級後撤銷舊登入（token_after ≥ 簽發時間）：舊 token 整個失效
  setRole('u940', 'staff');
  app.sb.setTokenAfter_(rowOf('u940'));
  const g4 = post(app, 'DZY940', 'apvThresholdGet', {});
  ok(g4.ok === false && g4.error === 'unauthorized' && g4.data === undefined && calls === 3, 'C7 降級並撤銷舊登入（token_after）：舊 token 被擋、沒有 data', g4);
}

// ============================================================
// D. 極深巢狀的資料：before_json／after_json 或欄位值是很深的 [[[…]]]／{"a":{"a":…}}
//    → 不丟錯、不撐爆回應、整份當無效回 null；欄位值是深物件則該欄回 ''／null，同列其他欄不受影響
// ============================================================
{
  const app = mk();
  const t0 = tp('2026-12-22 10:00');
  app.now = t0; save(app, 'admin', TA);
  const deepArr = (n) => '['.repeat(n) + ']'.repeat(n);
  const deepObj = (n) => '{"a":'.repeat(n) + '1' + '}'.repeat(n);
  const inRow = (field, n) => '[{"seq":1,"max":5,"store_role":"x","hq_role":"y","' + field + '":' + deepObj(n) + '}]';
  const DEPTHS = [100, 5000, 200000];
  DEPTHS.forEach((n, i) => {
    pushLog(app, deepArr(n), deepObj(n), t0 + 10 * i + 1);                                                                 // 整份就是深陣列／深物件
    pushLog(app, '[{"seq":1,"max":' + deepArr(n) + ',"store_role":' + deepObj(n) + ',"hq_role":' + deepArr(n) + '}]', GOOD, t0 + 10 * i + 2);   // 每個欄位值都是深巢狀
    pushLog(app, inRow('extra', n), '[' + deepArr(n) + ']', t0 + 10 * i + 3);                                              // 多餘欄位很深；元素是（深）陣列
  });
  const before = snapSheets(app);
  let g;
  try { g = post(app, 'admin', 'apvThresholdGet', {}); } catch (err) { g = { thrown: String(err && err.message) }; }
  ok(g.ok === true, 'D1 含極深巢狀（最深 200000 層）的紀錄：查詢不丟錯、照常回應', g.thrown || g.error);
  const L = g.data.log;
  const n = 1 + 3 * DEPTHS.length;   // 開頭的 1 筆是 save 寫的正常紀錄
  ok(g.data.log_total === n && L.length === n, `D2 ${n} 筆深巢狀紀錄全部（加上開頭那筆正常紀錄）照常計數、照常列出`, { total: g.data.log_total, n: L.length });
  const asc = L.slice().reverse();   // 舊到新
  DEPTHS.forEach((d, i) => {
    const a = asc[1 + 3 * i], b = asc[2 + 3 * i], c = asc[3 + 3 * i];
    ok(a.before === null && a.after === null, `D3 深度 ${d}：整份 before 是深陣列、after 是深物件 → 都 null`, [a.before === null, a.after === null]);
    ok(J(b.before) === J([{ seq: 1, max: null, store_role: '', hq_role: '' }]) && J(b.after) === GOOD,
      `D4 深度 ${d}：max、store_role、hq_role 的值是深巢狀 → 該欄 null／\'\'，不展開、不丟錯；after 正常`, b.before);
    ok(J(c.before) === J([{ seq: 1, max: 5, store_role: 'x', hq_role: 'y' }]) && c.after === null,
      `D5 深度 ${d}：多餘的深巢狀欄位被丟掉（只留四欄）；after 是「元素為深陣列」→ null`, c.before);
  });
  const body = J(g);
  ok(body.length < 20000 && !/\[\[\[|\{"a":\{"a"/.test(body), `D6 回應裡沒有深巢狀內容、大小正常（${body.length} 字元）`, body.length);
  ok(snapSheets(app) === before, 'D7 讀取不寫任何分頁');
  ok(eq(Object.keys(post(app, 'DZY901', 'apvThresholdGet', {}).data), ['ver', 'rows']), 'D8 非管理者照舊只有 [ver, rows]');
}

T.done();
