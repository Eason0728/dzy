// node test/apv-travel-fare.test.mjs —— 差旅餐費：自強號票價表（docs/approvals/travel-spec.md 第 3 節、第 14.2 節）
// ApprovalTravelFare.gs 是 tools/tra-fare-build.mjs 的產物；這裡驗：抽查值、雙向一致、每對都有值、查無回 null、產生器自檢失敗不產生。
// 有 TDX 全表時可設 TDX_FILE=<路徑> 多驗「現有檔＝重新產生的結果」。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildFareTable, renderFareGs, OUT_FILE } from '../tools/tra-fare-build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GS = path.join(ROOT, 'apps-script', 'platform', 'ApprovalTravelFare.gs');

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}

const sb = {};
vm.createContext(sb);
vm.runInContext(fs.readFileSync(GS, 'utf8'), sb, { filename: 'ApprovalTravelFare.gs' });
const F = (a, b) => sb.apvTraFare_(a, b);

// ── 版本與大小 ──
ok(sb.APV_TRA_FARE_VER === 'TDX-2026-10-04', '版本＝TDX-2026-10-04（全表 UpdateTime 最晚那天）', sb.APV_TRA_FARE_VER);
const N = sb.APV_TRA_STATIONS.length;
ok(N === 241, '站數 241', N);
ok(sb.APV_TRA_FARE_PACK.length === 3 * N * (N - 1) / 2, 'pack 長度＝3×241×240÷2＝86,760', sb.APV_TRA_FARE_PACK.length);
const ids = sb.APV_TRA_STATIONS.map((s) => s[0]);
ok(ids.every((x, i) => i === 0 || ids[i - 1] < x), '站代碼照順序排、不重複');
ok(sb.apvTraStationName_('1210') === '新竹' && sb.apvTraStationName_('1000') === '臺北', '站名：1210 新竹、1000 臺北');

// ── 抽查（spec 3.1；TDX v2 成自）──
const SPOT = [
  ['1000', '1210', 253, '臺北–新竹'],
  ['1210', '3300', 278, '新竹–臺中'],
  ['1000', '3300', 500, '臺北–臺中'],
  ['1210', '1180', 34, '新竹–竹北'],
  ['1210', '3160', 115, '新竹–苗栗']
];
for (const [a, b, v, label] of SPOT) {
  ok(F(a, b) === v, '抽查 ' + label + '＝' + v, F(a, b));
  ok(F(b, a) === v, '抽查反方向 ' + label + '＝' + v, F(b, a));
}

// ── 全表：每對都有正整數、雙向一致 ──
let missing = 0, asym = 0, bad = 0;
for (let i = 0; i < N; i++) {
  for (let j = i + 1; j < N; j++) {
    const x = F(ids[i], ids[j]), y = F(ids[j], ids[i]);
    if (x === null) missing++;
    else if (!Number.isInteger(x) || x <= 0) bad++;
    if (x !== y) asym++;
  }
}
ok(missing === 0 && bad === 0, '28,920 對每對都有正整數票價', { missing, bad });
ok(asym === 0, '28,920 對雙向一致', asym);

// ── 查無 → null（呼叫端不可當 0）──
ok(F('1210', '1210') === null, '同站 → null');
ok(F('9999', '1210') === null && F('1210', '9999') === null, '未知站 → null');
ok(F('', '') === null && F(null, undefined) === null, '空值 → null');
ok(F(1210, 3300) === 278, '數字站代碼也認（轉字串）');
ok(sb.apvTraStationIdx_('toString') === -1 && sb.apvTraStationIdx_('__proto__') === -1, '原型鏈名稱不會被當成站');

// ── 產生器 ──
const row = (a, an, b, bn, p, extra) => Object.assign({
  OriginStationID: a, OriginStationName: { Zh_tw: an }, DestinationStationID: b, DestinationStationName: { Zh_tw: bn },
  Fares: [{ TicketType: '成自', Price: p }, { TicketType: '成莒', Price: Math.round(p * 0.8) }], UpdateTime: '2026-10-04T01:37:33+08:00'
}, extra || {});
const mini = [
  row('1000', '甲站', '1100', '乙站', 50), row('1100', '乙站', '1000', '甲站', 50),
  row('1000', '甲站', '1200', '丙站', 1202), row('1200', '丙站', '1000', '甲站', 1202),
  row('1100', '乙站', '1200', '丙站', 22), row('1200', '丙站', '1100', '乙站', 22),
  row('1200', '丙站', '1200', '丙站', 0)          // 同站對：忽略
];
const t = buildFareTable(mini);
ok(t.ver === 'TDX-2026-10-04' && t.stations.length === 3 && t.pack.length === 9, '小表：版本、3 站、3 格', t);
const sb2 = {};
vm.createContext(sb2);
vm.runInContext(renderFareGs(t), sb2);
ok(sb2.apvTraFare_('1000', '1100') === 50 && sb2.apvTraFare_('1200', '1000') === 1202 && sb2.apvTraFare_('1100', '1200') === 22, '小表產物查得回原值');
ok(renderFareGs(t) === renderFareGs(buildFareTable(mini)), '同輸入同輸出（可重現）');
ok(buildFareTable(mini, { ver: 'TDX-2027-01-01' }).ver === 'TDX-2027-01-01', '--ver 可指定版本');

const throwsMsg = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };
const asymRows = mini.map((r) => (r.OriginStationID === '1100' && r.DestinationStationID === '1000' ? row('1100', '乙站', '1000', '甲站', 51) : r));
ok(/雙向票價不同/.test(throwsMsg(() => buildFareTable(asymRows))), '自檢：雙向不一致 → 失敗');
ok(/缺一個方向/.test(throwsMsg(() => buildFareTable(mini.filter((r) => !(r.OriginStationID === '1200' && r.DestinationStationID === '1100'))))), '自檢：缺一個方向 → 失敗');
ok(/成自/.test(throwsMsg(() => buildFareTable(mini.map((r, i) => (i === 0 ? Object.assign({}, r, { Fares: [{ TicketType: '成莒', Price: 40 }] }) : r))))), '自檢：沒有成自 → 失敗');
ok(/票價不合理/.test(throwsMsg(() => buildFareTable(mini.map((r, i) => (i < 2 ? row(r.OriginStationID, r.OriginStationName.Zh_tw, r.DestinationStationID, r.DestinationStationName.Zh_tw, 12.5) : r))))), '自檢：非整數票價 → 失敗');
ok(/兩個名字/.test(throwsMsg(() => buildFareTable(mini.concat([row('1000', '別名', '1100', '乙站', 50)])))), '自檢：同代碼兩個站名 → 失敗');
ok(/重複且票價不同/.test(throwsMsg(() => buildFareTable(mini.concat([row('1000', '甲站', '1100', '乙站', 60)])))), '自檢：同一對重複且不同價 → 失敗');
ok(/版本日期/.test(throwsMsg(() => buildFareTable(mini.map((r) => Object.assign({}, r, { UpdateTime: '' }))))), '自檢：沒有日期又沒給 --ver → 失敗');

// 指令列：自檢失敗時結束碼 1、產物檔不被動到
const before = fs.readFileSync(OUT_FILE, 'utf8');
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'fare-test-'));
const badFile = path.join(tmp, 'bad.json');
fs.writeFileSync(badFile, JSON.stringify(asymRows));
const r1 = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'tra-fare-build.mjs'), badFile], { encoding: 'utf8' });
ok(r1.status === 1 && /自檢失敗/.test(r1.stderr), '指令列：自檢失敗結束碼 1', { status: r1.status, err: r1.stderr });
ok(fs.readFileSync(OUT_FILE, 'utf8') === before, '指令列：自檢失敗不寫檔（ApprovalTravelFare.gs 不變）');
fs.rmSync(tmp, { recursive: true, force: true });

if (process.env.TDX_FILE) {
  const r2 = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'tra-fare-build.mjs'), process.env.TDX_FILE, '--check'], { encoding: 'utf8' });
  ok(r2.status === 0, '現有 ApprovalTravelFare.gs＝TDX 全表重新產生的結果', r2.stderr);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
