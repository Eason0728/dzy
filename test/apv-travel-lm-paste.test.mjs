// node test/apv-travel-lm-paste.test.mjs —— 差旅設定「一次貼上多筆地標」（modules/approvals/views/tcfg.js）
// 純函式 parseLandmarkPaste ＋ 用假 DOM 跑 mountTcfg 的加入流程（跳脫、其他未存編輯保留、不自動存檔）。⚠ 全部假名稱假座標（測試地標、24.x／120.x），dzy 是 public repo。
'use strict';

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });

globalThis.document = { createElement: () => ({ innerHTML: '' }) };   // 只給 save() 的確認框用（widgets.domOf）
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const tcfg = await import('../modules/approvals/views/tcfg.js');
const { esc } = await import('../platform/fmt.js');
const P = tcfg.parseLandmarkPaste;

// ── 1. 35 筆、三種分隔 ──
{
  const lines = [];
  for (let i = 1; i <= 35; i++) lines.push(`測試地標${i},${(24 + i / 100).toFixed(4)},${(120 + i / 100).toFixed(4)}`);
  const r = P(lines.join('\n'), []);
  ok(r.ok && r.items.length === 35, '35 筆一次貼上全部收下');
  eq(r.items[0], { name: '測試地標1', lat: '24.0100', lng: '120.0100' }, '第 1 筆名稱座標原樣');
  eq(r.items[34], { name: '測試地標35', lat: '24.3500', lng: '120.3500' }, '第 35 筆名稱座標原樣');
  const r2 = P('甲,24.5,120.5\n乙，24.6，120.6\n丙\t24.7\t120.7', []);
  eq(r2.items && r2.items.map((x) => x.name), ['甲', '乙', '丙'], '半形逗號、全形逗號、Tab 三種分隔都收');
  eq(r2.items[1], { name: '乙', lat: '24.6', lng: '120.6' }, '全形逗號那行座標正確');
  const r3 = P('甲,24.5，120.5\n乙\t24.6,120.6', []);
  ok(r3.ok && r3.items.length === 2, '同一行混用分隔也收');
}
// ── 2. 空白行、前後空白、名稱含空格、CRLF ──
{
  const r = P('\n  測試 地標 甲 ,  24.5 , 120.5  \n\n   \r\n乙,24.6,120.6\r\n', []);
  ok(r.ok && r.items.length === 2, '空白行略過');
  eq(r.items[0], { name: '測試 地標 甲', lat: '24.5', lng: '120.5' }, '前後空白去掉、名稱中間空格保留');
  const e = P('甲,24.5,120.5\n\n乙,99,120.6', []);
  eq(e.errors.map((x) => x.line), [3], '行號含空白行（文字框的第幾行）');
  ok(!P('', []).ok && !P('  \n \n', []).ok, '全空＝不能加入（有說明）');
}
// ── 3. 範圍與格式 ──
{
  const sw = P('甲,121.5,24.5', []);
  ok(!sw.ok && /填反/.test(sw.errors[0].msg) && sw.errors[0].line === 1, '緯經度顛倒被擋，訊息說填反了');
  ok(!P('甲,21.7,120', []).ok && !P('甲,25.5,120', []).ok, '緯度超出 21.8～25.4 被擋');
  ok(!P('甲,24,119.2', []).ok && !P('甲,24,122.2', []).ok, '經度超出 119.3～122.1 被擋');
  ok(P('甲,21.8,119.3\n乙,25.4,122.1', []).ok, '邊界值 21.8／25.4／119.3／122.1 收');
  ok(!P('甲,abc,120', []).ok && !P('甲,24,', []).ok && !P('甲,,120', []).ok, '非數字、空欄被擋');
  ok(!P('甲,24.5', []).ok && !P('甲,24.5,120.5,1', []).ok, '欄數不是 3 被擋');
  ok(!P(',24.5,120.5', []).ok, '沒名稱被擋');
  ok(!P('甲,1e1,120', []).ok && !P('甲,24.5.1,120', []).ok, '科學記號、多個小數點被擋');
  ok(P('三十字'.padEnd(30, '字') + ',24.5,120.5', []).ok, '名稱 30 字收');
  const long = P('三十字'.padEnd(31, '字') + ',24.5,120.5', []);
  ok(!long.ok && /30/.test(long.errors[0].msg), '名稱 31 字被擋');
}
// ── 4. 重複、同名、壞行整批不加、總數 ──
{
  const d = P('甲,24.5,120.5\n乙,24.6,120.6\n 甲 ,24.7,120.7', []);
  ok(!d.ok && d.errors.length === 1 && d.errors[0].line === 3 && /第 1 行重複/.test(d.errors[0].msg), '同批重複：指出第 3 行跟第 1 行重複');
  const ex = P('甲,24.5,120.5\n乙,24.6,120.6', ['乙', '丙']);
  ok(!ex.ok && ex.errors.length === 1 && ex.errors[0].line === 2 && /已經有了/.test(ex.errors[0].msg), '與清單現有同名：不覆蓋，當錯誤列出');
  const bad = P('甲,24.5,120.5\n乙,99,120.6\n丙,24.7,120.7', []);
  ok(!bad.ok && bad.items === undefined && bad.errors.length === 1 && bad.errors[0].line === 2, '壞行整批不加入（沒有 items），指出第 2 行');
  const many = P('甲,99,120\n乙,24,10\n丙', []);
  eq(many.errors.map((x) => x.line), [1, 2, 3], '多行有錯一次全列');
  const existing = Array.from({ length: 190 }, (_, i) => '舊' + i);
  const lines = Array.from({ length: 11 }, (_, i) => `新${i},24.5,120.5`).join('\n');
  const over = P(lines, existing);
  ok(!over.ok && over.errors[0].line === 0 && /200/.test(over.errors[0].msg), '總數超過 200 筆被擋（清單 190＋11）');
  ok(P(lines.split('\n').slice(0, 10).join('\n'), existing).ok, '剛好 200 筆收');
  ok(P('甲,24.5,120.5', ['', '  ']).ok, '現有清單的空名稱列不影響');
}

// ── 5. 假 DOM 跑 mountTcfg ──
function mount(cfg) {
  const handlers = {};
  const el = { innerHTML: '', addEventListener(t, f) { handlers[t] = f; }, removeEventListener() {}, querySelector() { return null; } };
  const calls = [];
  const toasts = [];
  const ctx = {
    fmt: { esc, datetime: (x) => String(x) },
    api: { call: async (m, action, payload) => { calls.push({ action, payload }); return { ok: true, data: { ver: 3, cfg, landmarks: cfg.landmarks, on: true, fare_ver: 'T', log: [] } }; } },
    ui: { toast: (m, k) => toasts.push([m, k]), loading() {}, dialog: async () => 'ok' }
  };
  const unmount = tcfg.mountTcfg(el, ctx);
  const attr = (o) => ({ getAttribute: (k) => (k in o ? o[k] : null), ...o.props });
  return {
    el, calls, toasts, unmount,
    typePaste: (v) => handlers.input({ target: { ...attr({ 'data-paste': '1' }), value: v } }),
    typeFld: (f, v) => handlers.input({ target: { ...attr({ 'data-fld': f }), value: v } }),
    typeLm: (lm, i, v, checked) => handlers.input({ target: { ...attr({ 'data-lm': lm, 'data-i': String(i) }), value: v, checked } }),
    click: (act) => handlers.click({ target: { closest: () => ({ getAttribute: (k) => (k === 'data-act' ? act : null) }) } })
  };
}
const CFG = { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['測試關鍵'], landmarks: [{ id: 'LM1', name: '既有地標', lat: 24.8, lng: 120.97, on: true }] };
{
  const m = mount(CFG);
  await new Promise((r) => setTimeout(r, 0));
  ok(m.el.innerHTML.includes('data-act="lm-paste-add"') && m.el.innerHTML.includes('加入清單') && m.el.innerHTML.includes('id="lm-paste"'), '畫面有貼上框與「加入清單」鈕');
  // 其他未存編輯
  m.typeFld('rate', '5.5'); m.typeFld('keys', '甲關鍵\n乙關鍵'); m.typeLm('name', 0, '既有地標改名'); m.typeLm('on', 0, '', false);
  m.typePaste('<b>x</b>&"\'地標,24.5,120.5\n新乙,24.6,120.6');
  m.click('lm-paste-add');
  ok(m.el.innerHTML.includes('已加入 2 筆，還沒儲存，請按最下面的儲存'), '成功提示「已加入 N 筆，還沒儲存，請按最下面的儲存」');
  ok(m.el.innerHTML.includes('value="5.5"') && m.el.innerHTML.includes('甲關鍵\n乙關鍵') && m.el.innerHTML.includes('value="既有地標改名"'), '加入後其他未存編輯（費率、關鍵字、既有地標改名）都還在');
  ok(m.el.innerHTML.includes('value="&lt;b&gt;x&lt;/b&gt;&amp;&quot;&#39;地標"') && !m.el.innerHTML.includes('<b>x</b>'), 'HTML 字元在名稱欄位被跳脫');
  ok((m.el.innerHTML.match(/data-role="lm-row"/g) || []).length === 3, '清單由 1 變 3 列');
  ok(m.el.innerHTML.match(/id="lm-on-[12]" data-lm="on" data-i="[12]" checked/g).length === 2, '新加的兩筆 on＝true（勾選）');
  ok(m.calls.every((c) => c.action === 'apvTravelCfgGet'), '加入時沒有打任何存檔（不自動存檔）');
  const tbody = m.el.innerHTML.match(/<textarea[^>]*id="lm-paste"[^>]*>([^<]*)<\/textarea>/);
  ok(tbody && tbody[1] === '', '成功後貼上框清空');
  m.click('save');
  await new Promise((r) => setTimeout(r, 0));
  const sv = m.calls.filter((c) => c.action === 'apvTravelCfgSave');
  ok(sv.length === 1 && sv[0].payload.expected_ver === 3 && sv[0].payload.cfg.landmarks.length === 3 && sv[0].payload.cfg.rate_c === 550, '按儲存才存：帶版本、3 筆地標、未存的費率 5.5 → 550');
  const lm = sv[0].payload.cfg.landmarks;
  ok(lm[1].name === '<b>x</b>&"\'地標' && lm[1].lat === 24.5 && lm[1].lng === 120.5 && lm[1].on === true && lm[0].on === false, '送出的名稱原樣（沒被跳脫）、座標轉數字、新筆 on＝true、既有那筆的未存編輯（停用）保留');
  m.unmount();
}
{
  const m = mount(CFG);
  await new Promise((r) => setTimeout(r, 0));
  m.typeFld('rate', '6');
  const txt = '好,24.5,120.5\n<img src=x onerror=1>,99,120\n既有地標,24.5,120.5';
  m.typePaste(txt);
  m.click('lm-paste-add');
  ok(m.el.innerHTML.includes('整批沒有加入') && m.el.innerHTML.includes('第 2 行：') && m.el.innerHTML.includes('第 3 行：') && !m.el.innerHTML.includes('第 1 行：'), '有壞行：整批不加入，指出第 2、3 行（第 1 行沒錯不列）');
  ok((m.el.innerHTML.match(/data-role="lm-row"/g) || []).length === 1, '清單沒有被加東西');
  const tb = m.el.innerHTML.match(/<textarea[^>]*id="lm-paste"[^>]*>([^<]*)<\/textarea>/);
  ok(tb && tb[1] === esc(txt), '文字保留讓人改（跳脫後）');
  ok(m.el.innerHTML.includes('value="6"'), '失敗時其他未存編輯也在');
  ok(!m.el.innerHTML.includes('<img src=x'), '錯誤訊息與文字框的 HTML 字元被跳脫');
  // 名稱含 HTML 又同名：錯誤訊息引用名稱也要跳脫
  m.typePaste('<i>a</i>,24.5,120.5\n<i>a</i>,24.5,120.5');
  m.click('lm-paste-add');
  ok(m.el.innerHTML.includes('&lt;i&gt;a&lt;/i&gt;') && !m.el.innerHTML.includes('<i>a</i>'), '重複名稱的錯誤訊息跳脫');
  // 改好再按
  m.typePaste('好,24.5,120.5\n乙,24.6,120.6');
  m.click('lm-paste-add');
  ok(m.el.innerHTML.includes('已加入 2 筆') && !m.el.innerHTML.includes('整批沒有加入'), '改好再按一次就加入、錯誤訊息消失');
  m.unmount();
}
{
  const m = mount(CFG);
  await new Promise((r) => setTimeout(r, 0));
  const many = Array.from({ length: 15 }, (_, i) => `甲${i},99,120`).join('\n');
  m.typePaste(many);
  m.click('lm-paste-add');
  ok(m.el.innerHTML.includes('還有 5 項問題') && (m.el.innerHTML.match(/<li>第 \d+ 行/g) || []).length === 10, '錯誤太多只列前 10 項，說還有幾項');
  m.click('reset');
  ok(!m.el.innerHTML.includes('整批沒有加入'), '還原：貼上框的錯誤一併清掉');
  m.unmount();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
