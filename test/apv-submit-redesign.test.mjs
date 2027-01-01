// node test/apv-submit-redesign.test.mjs —— 送單頁改版（2026-12-15）的單元檢查：「送出後會經過」文字、樣式只作用在送單頁、欄位標示
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { routeBodyHtml, finalStepText, stepView, emptyNote, ladderHtml } = await import('../modules/approvals/route-card.js');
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
    { role: 'adv_ops', label: '營運總監', status: 'pending', candidates: [] }]) }, esc);
  const t = text(h);
  ok(t.includes('區經理（測試區經理）'), '有人的關：職稱接姓名', t);
  ok(t.includes('營運總監（目前沒有人，略過）'), '沒人的關照實寫「目前沒有人，略過」（職稱與說明連在一起）', t);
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

// 6. 核決階梯（2026-12-15）：資料只來自後端 matrix.ladder／at；沒有 ladder 就完全不輸出
{
  const LAD = [{ max: 2000, role: 'adv_area', label: '區經理' }, { max: 5000, role: 'adv_ops', label: '營運總監' }, { max: 10000, role: 'ceo', label: '執行長' }, { max: null, role: 'gm', label: '總經理' }];
  const steps2 = [{ role: 'adv_area', label: '區經理', status: 'pending', candidates: [P('甲')] }, { role: 'adv_ops', label: '營運總監', status: 'pending', candidates: [P('乙')] }];
  const mk = (extra, st) => routeBodyHtml('advance', Object.assign({ kind: 'ok', amount: 4200, amountText: '4,200', route: { steps: steps2, handler: 'fin', matrix: Object.assign({ table: 'store', name: '店長' }, extra) } }, st || {}), esc);
  const withAt = mk({ ladder: LAD, at: 1 });
  const gates = withAt.match(/<li class="apv-lad-gate[^>]*>/g) || [];
  ok(/data-role="route-ladder"/.test(withAt) && gates.length === 4 && gates.every((g) => /data-role="ladder-gate"/.test(g)), '4 關：容器 route-ladder、每關 ladder-gate', gates.length);
  const t = text(withAt);
  ok(t.includes('2,000 以內') && t.includes('5,000 以內') && t.includes('10,000 以內') && t.includes('超過 10,000'), '金額字樣：「2,000 以內」…「超過 10,000」', t);
  ok(['區經理', '營運總監', '執行長', '總經理'].every((n) => t.includes(n)) && (withAt.match(/>簽</g) || []).length === 4, '角色名與四個「簽」');
  ok(gates.map((g) => /data-on="1"/.test(g)).join() === 'true,true,false,false' && gates.map((g) => /data-end="1"/.test(g)).join() === 'false,true,false,false', 'at=1：第 0～1 關 data-on、只有第 1 關 data-end', gates);
  ok(gates.map((g) => /is-on/.test(g) ? 'on' : /is-off/.test(g) ? 'off' : 'n').join() === 'on,on,off,off', 'at=1：前兩關 is-on、後兩關 is-off');
  ok(t.includes('這張 4,200 元，簽到『營運總監』為止'), '有 at：說明寫金額與簽到哪一關', t);
  ok(withAt.indexOf('route-ladder') < withAt.indexOf('data-role="route"') && /data-role="route"/.test(withAt) && withAt.includes('財務部匯款'), '階梯在逐關清單上方；逐關清單與最後一步照舊');
  ok(!/adv_/.test(withAt), '輸出不含 adv_ 代碼（ladder 的 role 不外露）');
  const noAt = mk({ ladder: LAD });
  const g2 = noAt.match(/<li class="apv-lad-gate[^>]*>/g) || [];
  ok(g2.length === 4 && g2.every((g) => !/data-on|data-end|is-on|is-off/.test(g)), '沒有 at：全部中性色、沒有 on／end 標記');
  ok(text(noAt).includes('金額在標示數字以內，簽到那一關為止'), '沒有 at：通用說明');
  const last = mk({ ladder: LAD, at: 3 });
  ok(/data-end="1"/.test(last.match(/<li class="apv-lad-gate[^>]*>/g)[3]) && (last.match(/data-on="1"/g) || []).length === 4 && !/is-off/.test(last), 'at=3（最高一級）：四關全亮、最後一關 end');
  ok(mk({ ladder: LAD, at: 0 }).match(/data-on="1"/g).length === 1, 'at=0：只亮第一關');
  // 沒有 ladder：與沒有這個功能時逐字相同
  const plain = mk({});
  ok(!/apv-ladder|ladder-gate|route-ladder/.test(plain), '後端沒回 ladder：不輸出階梯');
  ok(plain === mk({ ladder: undefined, at: 2 }) && plain === mk({ ladder: [] }) && plain === mk({ ladder: null }) && plain === mk({ ladder: 'x' }), 'ladder 缺／空／壞掉：輸出逐字相同');
  ok(/<\/p><ol class="apv-steps" data-role="route"><li class="apv-st /.test(plain), '沒有 ladder：lead 後面直接接逐關清單（版面與改動前相同）');
  ok(ladderHtml(undefined) === '' && ladderHtml({}) === '' && ladderHtml({ table: 'spend', name: '現行核決權限' }) === '', 'ladderHtml 沒資料回空字串');
  ok(ladderHtml({ ladder: [{ max: null, label: '總經理' }] }).includes('不限金額'), '只有一級且無上限：寫「不限金額」');
  ok(mk({ ladder: LAD, at: 1 }, { kind: 'loading' }).includes('apv-ladder is-stale'), '查詢中：階梯淡色保留');
  const xss = ladderHtml({ ladder: [{ max: 10, role: 'x', label: '<b>惡</b>' }], at: 0 }, '10', esc);
  ok(!xss.includes('<b>惡') && xss.includes('&lt;b&gt;'), '角色名會跳脫');
  // 樣式：全掛 .apv-sub、不寫死色碼、有等寬欄與 min-width:0
  ok(/\.apv-sub \.apv-lad-row\{[^}]*minmax\(0,1fr\)/.test(SUBMIT_CSS) && /\.apv-sub \.apv-lad-gate\{[^}]*min-width:0/.test(SUBMIT_CSS), '階梯樣式：等寬欄、min-width:0（窄欄不溢出）');
  ok(/\.apv-lad-gate\.is-on \.apv-lad-dot\{[^}]*var\(--danger\)/.test(SUBMIT_CSS), '朱紅用 --danger token');
  const fe = read('modules/approvals/route-card.js');
  ok(!/\b(2000|5000|10000|9000|8000|3000)\b/.test(fe), 'route-card.js 沒有內建級距數字');
}

// 送單頁的「送出」與帳號提示。登入者照 Auth.gs login／me 實際回的形狀：只有 id／name／role／node、沒有 username，
// 分不出系統帳號與 DZY 編號的主管 → 一律不停用，提示只寫「如果」、不斷定對方用的是系統帳號
{
  const { mountSubmit } = await import('../modules/approvals/views/submit.js');
  const fmt = await import('../platform/fmt.js');
  const render = (user) => {
    const formBox = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
    const el = { innerHTML: '', querySelector: (s) => (s === '[data-role="form"]' ? formBox : null), addEventListener: () => {}, removeEventListener: () => {} };
    const stop = mountSubmit(el, { fmt, user, params: {}, ui: { toast: () => {}, loading: () => {} }, nav: () => {}, api: { call: async () => ({ ok: false, error: 'x' }) } });
    const html = el.innerHTML;
    stop();
    return {
      btn: (html.match(/<button[^>]*data-role="send-btn"[^>]*>/) || [''])[0],
      note: text((html.match(/<p[^>]*data-role="sys-acct-note"[^>]*>.*?<\/p>/) || [''])[0])
    };
  };
  const loginUser = (role, id) => ({ id, name: '測試人員', role, node: '' });
  const canPress = (r) => r.btn !== '' && !/\bdisabled\b/.test(r.btn);
  // 非同仁角色：本人可能是 DZY 編號的主管、會計，也可能是系統帳號
  for (const role of ['admin', 'manager', 'accountant', 'lead']) {
    const r = render(loginUser(role, 'u007'));
    ok(canPress(r), `非同仁角色（${role}）＋DZY 編號：「送出」按得下去`, r.btn);
    ok(r.note.includes('如果你現在用的是系統帳號') && r.note.includes('DZY') && !r.note.includes('不是同仁帳號'), `${role}：提示只寫「如果」，不斷定是系統帳號`, r.note);
  }
  const staff = render(loginUser('staff', 'u008'));
  ok(canPress(staff) && staff.note === '', '同仁角色：可送、沒有提示', staff);
  for (const [name, user] of [['沒帶角色', { id: 'u009', name: '測試人員' }], ['拿不到登入者', null]]) {
    const r = render(user);
    ok(canPress(r) && r.note === '', `判斷不出來（${name}）：不停用、沒有提示`, r);
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
