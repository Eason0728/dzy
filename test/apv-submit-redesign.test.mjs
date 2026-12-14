// node test/apv-submit-redesign.test.mjs —— 送單頁改版（2026-12-15）的單元檢查：「送出後會經過」文字、樣式只作用在送單頁、欄位標示
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { routeBodyHtml, finalStepText, stepView, emptyNote } = await import('../modules/approvals/route-card.js');
const { SUBMIT_CSS } = await import('../modules/approvals/submit-style.js');
const { esc } = await import('../platform/fmt.js');

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const text = (h) => h.replace(/<[^>]+>/g, '');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');   // 去掉註解再比對

const P = (name) => ({ emp: 'DZY9', name });
const matrix = { table: 'store', name: '店長' };
const mroute = (steps) => ({ steps, handler: 'fin', matrix });

// 1. 步驟文字
{
  const h = routeBodyHtml('advance', { kind: 'ok', amount: 4800, amountText: '4,800', route: mroute([
    { role: 'adv_area', label: '區經理', status: 'pending', candidates: [P('測試區經理')] },
    { role: 'adv_ops', label: '營運主管', status: 'pending', candidates: [] }]) }, esc);
  const t = text(h);
  ok(t.includes('區經理（測試區經理）'), '有人的關：職稱接姓名', t);
  ok(t.includes('營運主管（目前沒有人，略過）'), '沒人的關照實寫「目前沒有人，略過」（職稱與說明連在一起）', t);
  ok(t.includes('金額 NT$ 4,800') && t.includes('「店長」'), '有 matrix：標金額與核決表名稱', t);
  ok(t.includes('財務部匯款（匯到你本人的帳戶）'), '個人代墊最後一步：匯到本人帳戶', t);
  ok(/data-role="route"/.test(h) && (h.match(/<li /g) || []).length === 3, '關卡＋最後一步都是 li，ol 帶 data-role=route');
  ok(!/adv_/.test(h), '畫面不出現 adv_ 代碼');
}
{
  const h = routeBodyHtml('advance', { kind: 'ok', amount: 900, route: mroute([{ role: 'adv_area', label: '區經理', self: true, status: 'pending', candidates: [] }]) }, esc);
  ok(text(h).includes('區經理（你本人，免簽）'), '本人那關寫「你本人，免簽」', text(h));
  const d = stepView({ role: 'gm', status: 'done', dup: true, label: '總經理' });
  ok(d.note === '前面已簽過，自動完成', 'dup 關', d);
}
// 2. 其他單種
{
  const legacy = { steps: [{ role: 'head', status: 'pending', candidates: [P('測試店長')] }, { role: 'fin_head', status: 'pending', self: true, candidates: [] }], handler: 'fin' };
  const t = text(routeBodyHtml('unitpay', { kind: 'ok', route: legacy }, esc));
  ok(t.includes('單位主管（測試店長）') && t.includes('財務部主管（你本人，免簽）') && t.includes('財務部匯款（匯給廠商）'), '單位請款：舊格式路線、本人免簽、最後匯給廠商', t);
  const hr = text(routeBodyHtml('personnel', { kind: 'ok', route: { steps: [{ role: 'self_sign', status: 'pending', candidates: [] }, { role: 'direct', status: 'pending', candidates: [P('測試主管')] }], handler: 'hr' } }, esc));
  ok(hr.includes('本人簽名') && !hr.includes('本人簽名（') && hr.includes('直屬主管（測試主管）') && hr.includes('人資部承辦'), '人事異動：本人簽名不留空括號、最後人資承辦', hr);
  ok(finalStepText('travel').note === '匯到你本人的帳戶' && finalStepText('unitpay').note === '匯給廠商' && finalStepText('personnel', { handler: 'hr' }).title === '人資部承辦', '最後一步依單種');
}
// 3. 沒資料不留空白
{
  for (const [type, kind] of [['advance', 'idle'], ['unitpay', 'idle'], ['personnel', 'idle'], ['travel', 'idle'], ['advance', 'off'], ['unitpay', 'error'], ['advance', 'loading']]) {
    const h = routeBodyHtml(type, { kind }, esc);
    ok(text(h).trim().length > 10 && /route-note/.test(h), `${type}／${kind}：有說明文字、不是空白`, text(h));
  }
  ok(emptyNote('unitpay', '') === '填完金額後會顯示誰要簽。', '單位請款說明');
  const stale = routeBodyHtml('advance', { kind: 'loading', amount: 1, route: mroute([{ role: 'adv_area', label: '區經理', status: 'pending', candidates: [P('甲')] }]) }, esc);
  ok(/is-stale/.test(stale), '查詢中：舊結果淡色保留');
  const err = text(routeBodyHtml('unitpay', { kind: 'error', msg: '連不上' }, esc));
  ok(err.includes('連不上') && err.includes('匯給廠商'), '查詢失敗：寫原因、不壞');
}
// 4. 樣式只作用在送單頁
{
  const sel = SUBMIT_CSS.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.trim()).filter((l) => l && !/^@/.test(l) && !/^}/.test(l));
  const bad = sel.filter((l) => !/^\.apv-sub/.test(l));
  ok(bad.length === 0, '所有規則都掛在 .apv-sub 底下', bad.slice(0, 3));
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(SUBMIT_CSS.replace(/&#\d+;/g, '')), '樣式不寫死色碼（只有 rgba 陰影）');
  ok(/@media \(max-width:860px\)/.test(SUBMIT_CSS) && /@container apv \(min-width:900px\)/.test(SUBMIT_CSS), '手機 860 斷點、寬版容器斷點');
  ok(/font-size:calc\(16px \* var\(--fz\)\)/.test(SUBMIT_CSS), '手機輸入框 16px（乘字體倍率）');
}
// 5. 欄位標示：不寫「必填」，必填有 aria-required，選填有標示；不寫「拖曳」
{
  const sub = read('modules/approvals/views/submit.js');
  const tf = read('modules/approvals/views/travel-form.js');
  const wd = read('modules/approvals/widgets.js');
  ok(!/（必填|必填）|，必填/.test(sub), 'submit.js 沒有「必填」字樣');
  ok(!/必填/.test(tf.replace(/NOTE_LABEL = '[^']*'/, '')), 'travel-form.js 只剩備註那句條件說明有「必填」（同一天同一段路第二筆）');
  ok(!/拖曳/.test(sub + tf + wd), '沒有「拖曳」字樣（沒做拖曳上傳）');
  const optFields = ['f-fu', 'f-ft', 'f-fp', 'f-tt', 'f-vendor'];
  ok(optFields.every((id) => new RegExp(`lab\\('${id}', '[^']+', true\\)`).test(sub)), '人事異動原單位、原職稱、原薪資、新職稱與請購廠商標「選填」');
  ok(['f-amount', 'f-desc', 'f-eff', 'f-reason', 'f-tu', 'f-tp', 'f-subject', 'f-pdate', 'f-vname'].every((id) => new RegExp(`id="${id}"[^>]*\\$\\{REQ\\}`).test(sub)), '必填欄位都有 aria-required');
  ok(/id="tv-from"[^>]*\$\{REQ\}/.test(tf) && /id="tv-desc"[^>]*\$\{REQ\}/.test(tf), '差旅必填欄位有 aria-required');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
