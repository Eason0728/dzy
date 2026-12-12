// node tools/tra-fare-build.mjs <TDX v2 ODFare 全表 json> [--ver TDX-YYYY-MM-DD] [--check]
// 產生 apps-script/platform/ApprovalTravelFare.gs（差旅餐費：台鐵自強號「成自」票價表；docs/approvals/travel-spec.md 第 3 節）。
//
// 下載全表（不需金鑰；下載檔放暫存資料夾，不進版控）：
//   curl -s --compressed 'https://tdx.transportdata.tw/api/basic/v2/Rail/TRA/ODFare?%24format=JSON' -o <暫存>/tdx-v2.json
//
// 產物：
//   APV_TRA_FARE_VER   'TDX-<日期>'：v2 沒有 EffectiveDate，取全表 UpdateTime 最晚那天（同一份資料 v3 EffectiveDate 也是這天）；
//                      可用 --ver 指定。
//   APV_TRA_STATIONS   [[站代碼, 站名], …]，照代碼排序。
//   APV_TRA_FARE_PACK  上三角矩陣（i<j，列優先），每格 3 位 36 進位（最大 46655 元）。
//   apvTraFare_(a, b)  回整數元；同站、未知站、格子是空的 → null。
// 自檢（任一不過就丟錯、不寫檔）：每筆都要有且只有一個「成自」、正整數；同一對不可重複且票價不同；
//   每一對站（不同站）兩個方向都要有、票價相同。同站對（例 新左營→新左營）忽略。
// 用法：--check 只比對現有檔是否等於產物（不寫檔，不同結束碼 1）。
// 票價調整＝重跑本工具 → git diff 看差異 → test/apv-travel-fare.test.mjs 抽查值要跟著改 → 一般上線流程。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_FILE = path.join(ROOT, 'apps-script', 'platform', 'ApprovalTravelFare.gs');
export const CELL_WIDTH = 3;
const CELL_MAX = Math.pow(36, CELL_WIDTH) - 1;

/** 全表 → {ver, stations:[[id,name]], pack}；不合格丟 Error（訊息說明哪一筆）。 */
export function buildFareTable(rows, opts) {
  const o = opts || {};
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('全表不是非空陣列');
  const names = new Map();
  const fare = new Map();
  let maxUpdate = '';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const a = r && String(r.OriginStationID || '');
    const b = r && String(r.DestinationStationID || '');
    if (!/^\d{4}$/.test(a) || !/^\d{4}$/.test(b)) throw new Error('第 ' + i + ' 筆站代碼不是 4 位數字');
    const an = r.OriginStationName && r.OriginStationName.Zh_tw;
    const bn = r.DestinationStationName && r.DestinationStationName.Zh_tw;
    if (!an || !bn) throw new Error('第 ' + i + ' 筆缺站名');
    for (const [id, nm] of [[a, an], [b, bn]]) {
      if (names.has(id) && names.get(id) !== nm) throw new Error('站 ' + id + ' 有兩個名字');
      names.set(id, String(nm));
    }
    const ut = String(r.UpdateTime || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ut) && ut > maxUpdate) maxUpdate = ut;
    if (a === b) continue;                               // 同站對不用（同站＝no_fare，spec 3.3）
    const hits = (Array.isArray(r.Fares) ? r.Fares : []).filter((f) => f && f.TicketType === '成自');
    if (hits.length !== 1) throw new Error(a + '→' + b + ' 的「成自」票價有 ' + hits.length + ' 筆');
    const p = hits[0].Price;
    if (!Number.isInteger(p) || p <= 0 || p > CELL_MAX) throw new Error(a + '→' + b + ' 票價不合理：' + p);
    const k = a + '|' + b;
    if (fare.has(k) && fare.get(k) !== p) throw new Error(a + '→' + b + ' 重複且票價不同');
    fare.set(k, p);
  }
  const ids = [...names.keys()].sort();
  const n = ids.length;
  if (n < 2) throw new Error('站數不足');
  let pack = '';
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const f1 = fare.get(ids[i] + '|' + ids[j]);
      const f2 = fare.get(ids[j] + '|' + ids[i]);
      if (f1 === undefined || f2 === undefined) throw new Error(ids[i] + '↔' + ids[j] + ' 缺一個方向');
      if (f1 !== f2) throw new Error(ids[i] + '↔' + ids[j] + ' 雙向票價不同（' + f1 + '／' + f2 + '）');
      pack += f1.toString(36).padStart(CELL_WIDTH, '0');
    }
  }
  const ver = o.ver || (maxUpdate ? 'TDX-' + maxUpdate : '');
  if (!/^TDX-\d{4}-\d{2}-\d{2}$/.test(ver)) throw new Error('沒有版本日期（全表沒有 UpdateTime，請用 --ver 指定）');
  return { ver, stations: ids.map((id) => [id, names.get(id)]), pack, pairs: fare.size };
}

/** {ver, stations, pack} → .gs 原始碼字串（固定格式，同輸入同輸出）。 */
export function renderFareGs(t) {
  const st = t.stations.map((s) => JSON.stringify(s)).join(',\n  ');
  const lines = [];
  for (let i = 0; i < t.pack.length; i += 3000) lines.push(JSON.stringify(t.pack.slice(i, i + 3000)));
  return `/**
 * 鼎兆元管理系統｜差旅餐費：台鐵自強號（成人）票價表 —— 產生檔，請勿手改。
 * 產生：node tools/tra-fare-build.mjs <TDX v2 ODFare 全表 json>（下載指令見該檔檔頭）。
 * 來源：交通部 TDX v2 Rail/TRA/ODFare，TicketType「成自」；${t.stations.length} 站、上三角 ${t.stations.length * (t.stations.length - 1) / 2} 格。
 * 規則：docs/approvals/travel-spec.md 第 3 節；測試 test/apv-travel-fare.test.mjs。
 */

var APV_TRA_FARE_VER = ${JSON.stringify(t.ver)};
var APV_TRA_FARE_CELL = ${CELL_WIDTH};

var APV_TRA_STATIONS = [
  ${st}
];

var APV_TRA_FARE_PACK = [
  ${lines.join(',\n  ')}
].join('');

var APV_TRA_STATION_IDX_ = null;

/** 站代碼 → 在 APV_TRA_STATIONS 的序號；不認得回 -1。 */
function apvTraStationIdx_(code) {
  if (!APV_TRA_STATION_IDX_) {
    var m = {};
    for (var i = 0; i < APV_TRA_STATIONS.length; i++) m[APV_TRA_STATIONS[i][0]] = i;
    APV_TRA_STATION_IDX_ = m;
  }
  var k = String(code == null ? '' : code);
  return Object.prototype.hasOwnProperty.call(APV_TRA_STATION_IDX_, k) ? APV_TRA_STATION_IDX_[k] : -1;
}

/** 站名（不認得回 ''）。 */
function apvTraStationName_(code) {
  var i = apvTraStationIdx_(code);
  return i < 0 ? '' : APV_TRA_STATIONS[i][1];
}

/** 自強號（成人）票價，整數元；同站、未知站 → null（呼叫端要處理，不可當 0）。 */
function apvTraFare_(a, b) {
  var i = apvTraStationIdx_(a);
  var j = apvTraStationIdx_(b);
  if (i < 0 || j < 0 || i === j) return null;
  if (i > j) { var t = i; i = j; j = t; }
  var n = APV_TRA_STATIONS.length;
  var idx = i * n - (i * (i + 1)) / 2 + (j - i - 1);
  var s = APV_TRA_FARE_PACK.substr(idx * APV_TRA_FARE_CELL, APV_TRA_FARE_CELL);
  if (s.length !== APV_TRA_FARE_CELL) return null;
  var v = parseInt(s, 36);
  return isFinite(v) && v > 0 ? v : null;
}
`;
}

function main(argv) {
  const args = argv.slice(2);
  const check = args.includes('--check');
  const vi = args.indexOf('--ver');
  const ver = vi >= 0 ? args[vi + 1] : '';
  const src = args.find((a, i) => !a.startsWith('--') && (vi < 0 || i !== vi + 1));
  if (!src) { console.error('用法：node tools/tra-fare-build.mjs <tdx-v2.json> [--ver TDX-YYYY-MM-DD] [--check]'); return 2; }
  let rows;
  try { rows = JSON.parse(fs.readFileSync(src, 'utf8')); } catch (e) { console.error('讀不到或不是 JSON：' + e.message); return 1; }
  let t;
  try { t = buildFareTable(rows, { ver }); } catch (e) { console.error('自檢失敗，不產生：' + e.message); return 1; }
  const out = renderFareGs(t);
  if (check) {
    const cur = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : '';
    if (cur !== out) { console.error('ApprovalTravelFare.gs 與產物不同'); return 1; }
    console.log('一致：' + t.ver + '，' + t.stations.length + ' 站');
    return 0;
  }
  fs.writeFileSync(OUT_FILE, out);
  console.log('已產生 ' + path.relative(ROOT, OUT_FILE) + '：' + t.ver + '，' + t.stations.length + ' 站，' + t.pairs + ' 筆有向票價，pack ' + t.pack.length + ' 字');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = main(process.argv);
