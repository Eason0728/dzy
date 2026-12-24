// node test/apv-notify-greet-align.mock.test.mjs —— 招呼語規則三端對齊（平台 dzy／mini dzy-minikit／打卡端 mala-clock-in）
//   打卡端 ApvNotify.gs 是最後把關（已上線）：平台 apvNotifyGreetOk_ 必須與它的「第一行」規則一致（不能比它鬆），不合格的自訂招呼語退回預設。
//   兩份共用檔（三個 repo 逐字相同、各自釘 sha256）：
//     test/fixtures/apv-notify-greet-v1.json     規則＋接受／拒絕範例（全文）
//     test/fixtures/apv-greet-line-cases-v1.json 第一行判定表（55 筆邊界；ok＝打卡端的判定）
// ⚠ 姓名、編號全是假資料（DZY9xx）；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freshApp, PEOPLE, counter, send, tp } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(HERE, 'fixtures', f))).digest('hex');
const GREET = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'apv-notify-greet-v1.json'), 'utf8'));
const CASES = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'apv-greet-line-cases-v1.json'), 'utf8'));
const EXTRA = ['StaffClock.gs', 'ApprovalNotify.gs'];
const CH = (n) => String.fromCharCode(n);

ok(sha('apv-notify-greet-v1.json') === '8d6fda6d181ee8fc4871dc66c9d72376aba414c77d2443c16f4fcec32a4c6c67', '規則範例檔 sha256 釘住（與 mala-clock-in、dzy-minikit 同一份）');
ok(sha('apv-greet-line-cases-v1.json') === 'c296673a3b64a50db554bf729e9da151afcfbbf3efdbee5e20c95a433e5940e9', '第一行判定表 sha256 釘住（與 mala-clock-in、dzy-minikit 同一份）');

const app = freshApp({ on: '1', monthly: '1', extra: EXTRA });
const sb = app.sb;
const R = GREET.rule;
ok(R.greetMax === sb.APV_NOTIFY_EXEC_GREET_MAX && R.textMax === sb.APV_NOTIFY_TEXT_MAX && R.urlPrefix + '#/todo' === sb.APV_NOTIFY_EXEC_URL, '範例檔的常數與平台常數一致（greetMax、textMax、urlPrefix）');

// ===== 1. 第一行判定表：平台 apvNotifyGreetOk_ 對每一筆與打卡端判定一致 =====
let bad = 0;
CASES.cases.forEach((c) => { const v = sb.apvNotifyGreetOk_(c.line) === true; if (v !== c.ok) { bad++; console.error('  不一致：' + c.name + ' 平台＝' + v + ' 打卡端＝' + c.ok); } });
ok(CASES.cases.length >= 40 && bad === 0, `平台 apvNotifyGreetOk_ 對 ${CASES.cases.length} 筆第一行判定（${CASES.cases.filter((c) => c.ok).length} 筆接受）與打卡端完全一致，不一致 ${bad} 筆`);

// 打卡端規則的測試用副本（來源：mala-clock-in apps-script/ApvNotify.gs apvNotifyGreetOk_／apvNotifyTextOk_，origin/main 2026-12-24；判定表就是它產生的）
// 控制字元範圍用數字組出來（避免把行分隔字元直接寫進原始碼）：U+0000–001F、007F–009F、200B–200F、2028–202E、2060–2064、FEFF
const hx = (n) => '\\u' + n.toString(16).padStart(4, '0');
const CTRL_RE = new RegExp('[' + [[0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x2064], [0xfeff, 0xfeff]].map(([a, b]) => hx(a) + '-' + hx(b)).join('') + ']');
const clockGreetOk = (text) => {
  const nl = text.indexOf('\n');
  if (nl < 1) return false;
  const g = text.slice(0, nl);
  if (g.length > 40 || !/\S/.test(g)) return false;
  if (CTRL_RE.test(g)) return false;
  if (/[【】]/.test(g) || /http|:\/\//i.test(g)) return false;
  return text.slice(nl + 1).indexOf('【待辦提醒】') === 0;
};
const clockTextOk = (text) => {
  if (typeof text !== 'string' || text.length > 1000) return false;
  const oldHead = text.indexOf('【表單簽核】') === 0;
  if (!oldHead && !clockGreetOk(text)) return false;
  const urls = text.match(/https?:\/\/\S*/gi) || [];
  for (let i = 0; i < urls.length; i++) if (urls[i].indexOf('https://dzy.mozhuting.com/') !== 0) return false;
  if (!oldHead && urls.length < 1) return false;
  return !/https?:|:\/\//i.test(text.replace(/https?:\/\/\S*/gi, ''));
};
// 判定表的全文＝第一行＋固定尾巴（第二行是【待辦提醒】、含限定網址），所以判定只取決於第一行
ok(CASES.cases.every((c) => clockTextOk(c.line + CASES.tail) === c.ok), '測試用副本 clockTextOk 對判定表每一筆與檔案一致（副本本身沒寫歪）');

// ===== 2. 範例檔的全文範例 =====
const FIRST_LINE_WHY = ['first line too long', 'first line has http', 'first line has bracket', 'control char in first line', 'blank first line'];
let badEx = 0;
GREET.accept.forEach((x) => { if (x.text.startsWith(R.oldHead)) return; if (!sb.apvNotifyGreetOk_(x.text.split('\n')[0])) { badEx++; console.error('  接受例被拒：' + x.name); } });
GREET.reject.forEach((x) => { if (FIRST_LINE_WHY.includes(x.why) && sb.apvNotifyGreetOk_(x.text.split('\n')[0])) { badEx++; console.error('  拒絕例被放行：' + x.name); } });
ok(GREET.accept.every((x) => clockTextOk(x.text)) && GREET.reject.every((x) => !clockTextOk(x.text)), '範例檔全部接受例／拒絕例，打卡端副本的判定都與檔案一致');
ok(badEx === 0, '範例檔的接受例（第一行是招呼語者）平台都過、因第一行被拒的例子平台也拒');

// ===== 3. 設定的招呼語不合格 → 退回預設（不擋發送）；呼叫端先 trim 再驗，送出去的就是 trim 後那一行 =====
const FC = { byEmp: { DZY905: { title: 'T1' } }, org: { title: { T1: { name: '執行長' } } } };
const cfgGreet = (g, by) => sb.apvNotifyExecCfg_(FC, { exec: { emps: ['DZY905'], greet: g, greetBy: by === undefined ? undefined : { DZY905: by }, att: {} } }).greet.DZY905;
const DEF = '執行長您好，目前有以下事項等您處理：';
let badCfg = 0;
CASES.cases.forEach((c) => {
  const got = cfgGreet(c.line);
  const t = c.line.split('{職稱}').join('執行長').trim();
  const want = (t.length >= 1 && sb.apvNotifyGreetOk_(t)) ? t : DEF;
  if (got !== want) { badCfg++; console.error('  設定結果不對：' + c.name); }
  if (!clockTextOk(got + CASES.tail)) { badCfg++; console.error('  送出的第一行打卡端會拒：' + c.name); }   // 不論怎麼走，送出的第一行一定是打卡端接受的
});
ok(badCfg === 0, `全體模板 ${CASES.cases.length} 筆：送出的第一行一律是打卡端接受的（頭尾空白 trim；中間有 tab、CR、零寬、BOM、http 無冒號、全空白的退回預設）`);
ok(cfgGreet('x', '含 tab' + CH(9) + '的覆寫') === 'x' && cfgGreet('{職稱}好', 'http 您好') === '執行長好', '個人覆寫不合格 → 退全體模板；全體不合格才退預設');
ok(cfgGreet(undefined) === DEF && cfgGreet('') === DEF && cfgGreet('   ') === DEF, '沒設／空字串／全空白 → 預設');
ok(cfgGreet('{職稱}' + '甲'.repeat(37)) === '執行長' + '甲'.repeat(37) && cfgGreet('{職稱}' + '甲'.repeat(38)) === DEF, '{職稱} 展開後才算長度：剛好 40 字用、41 字退預設');
ok(cfgGreet('您好 http 說明') === DEF && cfgGreet('HTTP 您好') === DEF && cfgGreet('您好' + CH(0x200b) + '您') === DEF && cfgGreet('您' + CH(0x85) + '好') === DEF && cfgGreet('您' + CH(0x2028) + '好') === DEF, 'http 無冒號（大小寫）、零寬、U+0085、U+2028 都退預設');

// ===== 4. 平台實際產生的全文通過打卡端全文規則（含網址白名單、長度） =====
const E1 = 'DZY905';
const REQ = (id, kind, date, store) => ({ store: store || 'mztrg', id, kind, date });
const claimOf = (a, o) => a.sb.apvNotifyClaim_(a.now, 20, o);
const textFor = (extra, nForms, nAtt) => {
  const a = freshApp({ on: '1', monthly: '1', extra: EXTRA });
  const H = a.sb.CLK_MAP_HEADERS;
  const rows = [H.slice()];
  PEOPLE.forEach((p) => { const r = H.map(() => ''); r[0] = p[0]; r[1] = 'hq'; r[2] = 'HQ-' + p[0].slice(3); r[3] = 'home'; r[4] = 'confirmed'; r[6] = 'TRUE'; rows.push(r); });
  a.sb.SpreadsheetApp.getActive().insertSheet('staff_clock').getRange(1, 1, rows.length, H.length).setValues(rows);
  a.now = tp('2026-12-24 06:50'); claimOf(a);
  for (let i = 0; i < nForms; i++) send(a, 'DZY903', 50000 + i);
  const reqs = Array.from({ length: nAtt }, (_, i) => REQ('R' + i, 'ot', '2026-12-' + String(10 + (i % 14))));
  const o = { execOnly: true, exec: Object.assign({ emps: [E1], att: { [E1]: { ok: true, reqs, hours: { approve: 1, ym: '2026-12', wait: 2 } } } }, extra) };
  claimOf(a, o); a.now = tp('2026-12-24 07:00');
  const it = claimOf(a, o).items.find((i) => i.emp === E1);
  return it && it.text;
};
[['預設招呼語', {}, 1, 1], ['GREET_FIRST', { greetFirst: true }, 1, 1], ['自訂招呼語（頭尾空白）', { greet: '  {職稱}早安  ', greetFirst: true }, 1, 1],
  ['自訂不合格（含 http）→ 預設', { greet: 'http 您好', greetFirst: true }, 1, 1], ['自訂不合格（含 tab）→ 預設', { greet: '您好' + CH(9) + '中間', greetFirst: false }, 1, 1],
  ['40 字招呼語', { greet: '甲'.repeat(40), greetFirst: true }, 1, 1], ['多張表單多件出勤', { greetFirst: true }, 4, 3],
  ['大量事項（GREET_FIRST＝1）', { greetFirst: true }, 9, 30], ['大量事項（GREET_FIRST＝0）', {}, 9, 30]].forEach(([label, extra, nf, na]) => {
  const t = textFor(extra, nf, na);
  ok(typeof t === 'string' && clockTextOk(t) && t.length <= 1000, `平台實際產生的全文（${label}）通過打卡端全文規則：長度 ${t && t.length}、含限定網址`, t);
});

// ===== 5. 預設招呼語下訊息不變 =====
{
  const t = textFor({}, 1, 0);
  ok(typeof t === 'string' && t.startsWith('【表單簽核】'), '預設招呼語、GREET_FIRST＝0：第一行仍以「【表單簽核】」開頭（打卡端舊規則）', t);
}

done();
