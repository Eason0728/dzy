// node test/inspection-ui.test.mjs —— 營運巡檢改外觀（2026-12-22）新增的純函式：清單摘要四格、日期顯示、題目「給分方式」一行字、權重合計。
// 畫面與送出的請求由 test/e2e/e2e_t19_inspection.py、dd_ops_inspection.py、insp_req_compare.py 驗。全部假資料。
'use strict';
import { dateLabel, listSummary } from '../modules/inspection/views/list.js';
import { typeText, weightSum, bonusPossible, verText } from '../modules/inspection/views/bank.js';

let passed = 0, failed = 0;
const eq = (a, b, l) => { if (JSON.stringify(a) === JSON.stringify(b)) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + '\n  got ' + JSON.stringify(a) + '\n  want ' + JSON.stringify(b)); } };

eq(dateLabel('2026-12-19'), '12/19（六）', '日期：12/19（六）');
eq(dateLabel('2026-12-19', true), '2026/12/19（六）', '日期帶年：2026/12/19（六）');
eq(dateLabel('壞的'), '壞的', '日期格式不對原樣回');

const it = (id, unit, score, defects) => ({ id, unit, brand_name: '品牌', unit_name: unit, summary: { operationalScore: score, defects } });
const sm = listSummary([it('a', 'u1', 95, 2), it('b', 'u2', 76.4, 9), it('c', 'u1', null, 3), it('d', 'u3', 88, 1)]);
eq([sm.count, sm.stores, sm.avg, sm.low.id, sm.defects], [4, 3, 86.5, 'b', 15], '摘要：次數 4、3 家店、平均只算有分數的 3 筆＝86.5、最低是 b、缺失 15');
eq(listSummary([]), { count: 0, stores: 0, avg: null, low: null, defects: 0 }, '摘要：沒有紀錄');

eq(typeText({ type: 'score' }), '0～5 分', '給分方式：0～5 分');
eq(typeText({ type: 'critical' }), '重大缺失', '給分方式：重大缺失');
eq(typeText({ type: 'bonus', points: 2 }), '打勾加分 ＋2', '給分方式：打勾加分');
eq(typeText({ type: 'bonus_free', points: 2, max: 3 }), '自由填寫加分 ＋2／項，最多 3 項', '給分方式：自由填寫加分');
eq(typeText({ type: 'penalty', points: 10 }), '勾選扣 10 分', '給分方式：加重扣分');

const f = (ws, extra = []) => ({ categories: ws.map((w) => ({ role: 'scored', weight: w, items: [] })).concat(extra) });
eq(weightSum(f([0.2, 0.4, 0.15, 0.25])), 100, '權重合計 100');
eq(weightSum(f([0.2, 0.4])), 60, '權重合計 60（不是 100%）');
eq(weightSum({ categories: [{ role: 'bonus', items: [] }] }), null, '沒有評分分類＝null');
eq(bonusPossible({ categories: [{ role: 'bonus', items: [{ type: 'bonus', points: 2 }, { type: 'bonus_free', points: 2, max: 3 }] }] }), 8, '加分題合計可拿 2＋2×3＝8');

eq([verText('', 0), verText('', 42), verText('v3', 0)], ['尚未存過，這個品牌還沒有題目', '尚未存過（顯示的是預設）', '目前版本 v3'], '2026-12-30 驗收 C2：沒存過又 0 題不寫「顯示的是預設」');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
