// node test/remit-front.test.mjs —— 匯款清單前端純函式＋manifest（2026-11-18，docs/remit/progress.md）
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../modules/remit/manifest.js';
import { validateManifest } from '../platform/manifest-check.js';
import { money, monthsBack, bankText, visibleRows, totalOf, checkPaidDate, checkRemitPaidDate, maxPaidDate, remitMonths, paidMonthHint, PAID_AHEAD_DAYS, checkVendor, toCsv, csvCell, flatRow, brandRow, brandSender, senderUnitText, unitsOf, pickUnit } from '../modules/remit/lib.js';
import { sortUnits } from '../modules/staff-shared/unit-order.js';
import { TYPES, TYPE_LABEL, REMIT_TYPES, ROLE_LABEL } from '../modules/approvals/lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

// manifest
const mv = validateManifest(manifest);
ok(mv && Array.isArray(mv.errors) && mv.errors.length === 0, 'manifest 驗證沒有錯誤（權限碼前綴＝ns platform）', mv);
ok(manifest.dept === 'fin' && manifest.work === 'money' && manifest.requires.join() === 'platform.remit' && manifest.views.map((v) => v.id).join() === 'list,recur,salary,vendors,accts', 'manifest：財務部門、錢、platform.remit、五個分頁（2026-12-08 加例行款、2026-12-09 加薪資）');
ok(manifest.views.every((v) => v.requires.join() === 'platform.remit'), '每個分頁都只認 platform.remit');
ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'icons', 'remit.png')), '選單圖示 assets/icons/remit.png 存在');
const reg = fs.readFileSync(path.join(__dirname, '..', 'platform', 'registry.js'), 'utf8');
ok(/modules\/remit\/manifest\.js/.test(reg), 'registry 有匯款清單一列');

// 送單種類
ok(TYPES.map((t) => t.id).join() === 'advance,unitpay,travel,personnel' && TYPES.map((t) => t.name).join() === '個人代墊,單位請款,差旅餐費,人事異動', '送單種類：個人代墊、單位請款、差旅餐費（開關開著才列）、人事異動');
ok(TYPE_LABEL.expense === '費用請款' && TYPE_LABEL.purchase === '請購', '舊單仍顯示費用請款／請購');
ok(REMIT_TYPES.join() === 'advance,unitpay,travel' && ROLE_LABEL.fin_head === '財務部主管', '匯款種類與財務部主管名稱');

// 純函式
ok(money(18500) === '18,500' && money('x') === '—', 'money 千分位');
ok(monthsBack('2026-01', 3).join() === '2026-01,2025-12,2025-11', 'monthsBack 跨年');
ok(bankText({ self_pay: true }) === '同仁代墊' && bankText({ self_pay: false, bank: null }) === null, 'bankText：同仁代墊／沒帳戶');
ok(bankText({ bank: { bank_code: '004', bank_name: '臺灣銀行', branch: '', acct_name: '甲', acct_no: '0123' } }) === '004 臺灣銀行｜戶名 甲｜0123', 'bankText：沒分行不留空白');
const rows = [{ id: 'a', mine: true, accountants: [{}], amount: 100 }, { id: 'b', mine: false, accountants: [{}], amount: 50 }, { id: 'c', mine: false, accountants: [], amount: 7 }];
ok(visibleRows(rows, true).map((r) => r.id).join() === 'a,c' && visibleRows(rows, false).length === 3, '只看我負責：我的＋沒設定會計的');
ok(totalOf(rows) === 157, '合計');
ok(checkPaidDate('2026-11-18', '2026-11-18') === '' && checkPaidDate('2026-11-19', '2026-11-18') !== '' && checkPaidDate('', '2026-11-18') !== '', '匯款日（薪資分頁用）：今天可、未來不行、空的不行');
// 匯款清單的匯款日可以選未來 90 天（2027-01-02）
ok(PAID_AHEAD_DAYS === 90 && maxPaidDate('2026-12-08') === '2027-03-08' && maxPaidDate('2027-01-02') === '2027-04-02', 'maxPaidDate：今天起第 90 天、跨年');
ok(['2026-12-08', '2026-12-09', '2027-01-01', '2027-03-08', '2026-11-01'].every((d) => checkRemitPaidDate(d, '2026-12-08') === ''), '匯款清單匯款日：過去、今天、明天、跨年、第 90 天都可');
ok(checkRemitPaidDate('2027-03-09', '2026-12-08') === '匯款日最多只能選 90 天內' && checkRemitPaidDate('', '2026-12-08') === '請選匯款日', '匯款清單匯款日：第 91 天不行、空的不行');
ok(remitMonths('2026-12-08').slice(0, 5).join() === '2027-03,2027-02,2027-01,2026-12,2026-11' && remitMonths('2026-12-08').length === 16 && remitMonths('2026-12-08')[15] === '2025-12', '匯款月份選單：多出未來到第 90 天的月份、本月往前仍是 13 個月', remitMonths('2026-12-08'));
ok(remitMonths('2027-01-01')[0] === '2027-04' && remitMonths('2027-04-01')[0] === '2027-06', '匯款月份選單：最新的月份＝第 90 天所在月份', [remitMonths('2027-01-01')[0], remitMonths('2027-04-01')[0]]);
ok(paidMonthHint('2027-03-08', '2026-12', '2026-12-08') === '可在「已匯款」分頁選 2027 年 3 月看到' && paidMonthHint('2026-11-30', '2026-12', '2026-12-08') === '可在「已匯款」分頁選 2026 年 11 月看到', '不在目前看的月份：提示選哪個月份');
ok(paidMonthHint('2026-12-31', '2026-12', '2026-12-08') === '' && paidMonthHint('2020-01-01', '2026-12', '2026-12-08') === '', '同月份、或選單裡沒有那個月：不提示');
const V = { name: '甲', bank_code: '004', bank_name: '臺銀', acct_name: '甲', acct_no: '012-345678' };
ok(checkVendor(V) === '', '廠商帳戶合法');
ok(checkVendor({ ...V, bank_code: '04' }) !== '' && checkVendor({ ...V, acct_no: '12345' }) !== '' && checkVendor({ ...V, acct_no: '1--2345678' }) !== '', '廠商帳戶：有填的代碼、帳號仍檢查');
ok(checkVendor({ name: '甲' }) === '' && checkVendor({ name: '甲', bank_code: '', bank_name: '', branch: '', acct_name: '', acct_no: '', note: '' }) === '', '廠商帳戶：只填廠商名稱就合法（其他選填）');
ok(checkVendor({ name: '' }) !== '' && checkVendor({ name: '  ' }) !== '', '廠商帳戶：廠商名稱仍必填');
ok(checkVendor({ name: '甲', bank_code: '04' }) !== '' && checkVendor({ name: '甲', bank_code: '0040' }) !== '', '廠商帳戶：只填 2 碼／4 碼銀行代碼仍被擋');
ok(checkVendor({ ...V, acct_name: '' }) === '' && checkVendor({ ...V, bank_name: '' }) === '', '廠商帳戶：戶名、銀行名稱沒填也可以');
ok(bankText({ bank: { bank_code: '', bank_name: '', branch: '', acct_name: '', acct_no: '0123456' } }) === '0123456', 'bankText：只有帳號時不留空白的戶名');

// 前後端廠商規則一致：用後端同一組例子
const gs = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'platform', 'Approvals.gs'), 'utf8');
ok(gs.indexOf("digits.length < 6 || digits.length > 16 || /^-|-$|--/.test(no)") !== -1, '後端帳號規則與前端同一句（6～16 位、- 不能在頭尾或連續）');

// 匯出
ok(csvCell('=1+1') === "'=1+1" && csvCell('a,b') === '"a,b"', 'CSV 防公式注入、逗號加引號');
const f = flatRow({ id: 'APV-1', date: '2026-11-25', type_name: '單位請款', unit_name: '光復', payee: '廠商', desc: 'x', category: '雜支', amount: 10, state: 'pending', self_pay: false, bank: { bank_code: '004', bank_name: '臺銀', branch: '', acct_name: '廠商', acct_no: '0123' } });
ok(f.acct_no === '​0123' && f.state === '待出帳' && f.bank_code === '004', '匯出：帳號保留開頭 0、狀態中文');
const csv = toCsv([{ id: 'X', date: 'd', type_name: '個人代墊', unit_name: 'u', payee: 'p', desc: '', category: '', amount: 5, state: 'paid', self_pay: true, paid: { date: '2026-11-18' } }]);
ok(csv.charCodeAt(0) === 0xfeff && csv.split('\r\n').length === 2 && /同仁代墊/.test(csv) && /已匯款,2026-11-18,X,,,,,$/.test(csv) && /,單號,開車騎車,大眾運輸,停車,餐費,住宿\r\n/.test(csv), '匯出 CSV：BOM、標題列＋資料列、同仁代墊、已匯款日；一般列最後五欄（差旅小計含住宿）留空', csv);
const tcsv = toCsv([{ id: 'T1', date: '2026-12-16', type_name: '差旅餐費', unit_name: 'u', payee: 'p', desc: '出差', category: '差旅餐費', amount: 1852, state: 'pending', self_pay: true, travel: { drive: 1512, transit: 0, park: 240, meal: 100 } }]);
ok(/,T1,1512,0,240,100,$/.test(tcsv), '匯出 CSV：差旅單（沒有住宿）最後五欄是後端算好的開車、大眾運輸、停車、餐費小計、住宿空白', tcsv);

// 只有兩家光復帶品牌（2026-12-31 Eason 定案只標光復，金山不標）
const gfRow = brandRow({ id: 'G1', unit: 'mala-gf', unit_name: '新竹光復' });   // 墨竹亭光復沒有任何款項，一樣標品牌
ok(gfRow.unit_name === '小辛辣・新竹光復' && gfRow.org_unit_name === '新竹光復', '小辛辣光復帶品牌（只有一家有資料也標）', gfRow);
ok(brandRow({ unit: 'mzt-gf', unit_name: '新竹光復' }).unit_name === '墨竹亭・新竹光復', '墨竹亭光復帶品牌');
ok(brandRow({ unit: 'mzt-gf' }).unit_name === '墨竹亭・新竹光復', '沒帶單位名稱也標得出來');
ok(brandRow(gfRow).unit_name === '小辛辣・新竹光復', '已帶品牌的再套一次不重複');
const plain = [['mzt-js', '新竹金山'], ['yiwu-js', '新竹金山'], ['mzt-lzl', '台北六張犁'], ['ck', '中央工廠（央廚）']].map((x) => ({ unit: x[0], unit_name: x[1] }));
ok(plain.every((r) => brandRow(r) === r), '兩家新竹金山與其他單位原樣不動');
ok(toCsv([gfRow]).split('\r\n')[1].split(',')[3] === '小辛辣・新竹光復', 'CSV 單位欄帶品牌');
const proxy = brandRow({ id: 'G2', unit: 'mala-gf', unit_name: '新竹光復', sender_unit: { unit: 'mzt-gf', unit_name: '新竹光復', brand_name: '墨竹亭' }, cost_brand_name: '麻的小辛辣' });
ok(senderUnitText(proxy) === '送件人單位：墨竹亭・新竹光復（替 麻的小辛辣・新竹光復 代墊）', '代墊文字照舊，品牌不重複', senderUnitText(proxy));

const det = { form: { sender: { name: '甲', unit_name: '新竹光復' }, cost_unit: { unit: 'mala-gf' } } };
ok(brandSender(det, proxy).form.sender.unit_name === '墨竹亭・新竹光復' && brandSender(det, proxy).form.sender.name === '甲' && det.form.sender.unit_name === '新竹光復', '明細的送件人單位帶品牌、原資料不動');
ok(brandSender(det, { unit: 'mala-gf' }) === det, '不是替別的單位代墊的單：明細原樣');

// 單位選單照全系統共用順序排（用單位代碼比）；unitsOf 與預設單位不變
const many = unitsOf([['yiwu-js', '新竹金山'], ['mala-gf', '新竹光復'], ['mzt-js', '新竹金山'], ['mzt-gf', '新竹光復'], ['ck', '中央工廠（央廚）']].map((x) => ({ unit: x[0], unit_name: x[1], state: 'pending' })));
const before = many.map((u) => u.unit).join();
ok(sortUnits(many, (u) => u.unit).map((u) => u.unit).join() === 'ck,mzt-gf,mzt-js,mala-gf,yiwu-js', '單位選項順序：央廚、墨竹亭（光復、金山）、小辛辣、一悟', sortUnits(many, (u) => u.unit));
ok(many.map((u) => u.unit).join() === before && pickUnit(many, '') === many[0].unit && pickUnit(many, 'mala-gf') === 'mala-gf', '排選項不動原陣列：預設單位與記住的單位不變');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
