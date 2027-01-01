// node test/apv-adv-custom-cat.test.mjs —— 個人代墊「自訂類別」（2026-12-15）：真後端（.gs 進 vm＋假試算表）＋真前端函式（modules/approvals/lib.js、cards.js）
// 資料：category 仍存 other，自訂名稱另存選填 category_note；損益照舊 A107；退回舊版程式時舊單顯示「其他」。
// ⚠ 姓名、編號全是假資料（harness 內）；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, counter, post, send, upload, resubmit, decide, rowsOf, formRow, tp, J, eq } from './fixtures/apv-adv-harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = await import('../modules/approvals/lib.js');
const cards = await import('../modules/approvals/cards.js');
const { esc } = await import('../platform/fmt.js');
const { ok, done } = counter();

const make = (o) => freshApp(Object.assign({ on: '1', monthly: '1' }, o));
const body = (app, id) => JSON.parse(formRow(app, id).body_json);
const adv = (app, emp, cat, note, amount) => send(app, emp, amount || 1500, { b: Object.assign({ category: cat }, note === undefined ? {} : { category_note: note }) });
const remit = (app, p) => post(app, 'DZY909', 'apvRemitList', p || {});
const msgOf = (r) => (r && ((r.data && r.data.message) || r.message)) || '';
const SMALL = 1500;   // 店長 1,500 只要區經理（DZY916）

// ===== 1. 後端：存檔 =====
{
  const app = make();
  const plain = send(app, 'DZY902', SMALL, { b: { category: 'supplies' } });
  const r = adv(app, 'DZY902', 'other', '外送費');
  ok(r.ok, '自訂類別送出成功', r);
  ok(eq(Object.entries(body(app, r.data.id)).sort(), Object.entries({ category: 'other', category_note: '外送費', amount: SMALL, desc: '測試文具', payee: 'self', spend_date: '2026-12-10' }).sort()), '存成 category=other＋category_note', body(app, r.data.id));
  const ra = post(app, 'admin', 'apvGet', { id: r.data.id }).data.form, rp = post(app, 'admin', 'apvGet', { id: plain.data.id }).data.form;
  ok(ra.body.category === 'other' && ra.body.category_note === '外送費', 'apvGet 回得出 category_note（前端退回再送、顯示都靠它）');
  ok(eq(ra.route.steps.map((s) => s.role), rp.route.steps.map((s) => s.role)) && ra.amount === rp.amount && eq(ra.handler_dept, rp.handler_dept), '路線、金額、承辦部門與沒自訂時相同（不動簽核）');
  ok(eq(Object.keys(body(app, plain.data.id)), ['category', 'amount', 'desc', 'payee', 'spend_date']), '沒有自訂：存檔鍵與改版前相同、沒有 category_note');
  const o2 = adv(app, 'DZY902', 'other'), o3 = adv(app, 'DZY902', 'other', '');
  ok(o2.ok && o3.ok && !('category_note' in body(app, o2.data.id)) && !('category_note' in body(app, o3.data.id)), '選「其他」沒填名稱／空字串：不存 category_note（＝原本的其他）');
}

// ===== 2. 後端：正規化與拒收 =====
{
  const app = make();
  const note = (n) => { const r = adv(app, 'DZY902', 'other', n); return r.ok ? body(app, r.data.id).category_note : r; };
  ok(note('  外送\n\t  費 ') === '外送 費', '頭尾空白去掉、連續空白與換行併成一個空白');
  ok(note('   ') === undefined, '全空白＝不存這個欄位');
  ok(note('一'.repeat(20)) === '一'.repeat(20), '剛好 20 字可以');
  const long = adv(app, 'DZY902', 'other', '一'.repeat(21));
  ok(!long.ok && long.error === 'bad_request' && /20 字/.test(msgOf(long)), '21 字 → bad_request 中文錯誤', long);
  ok(note('😀'.repeat(20)) === '😀'.repeat(20) && !adv(app, 'DZY902', 'other', '😀'.repeat(21)).ok, '字數以字元計（表情符號算一字）');
  ok(note('  ' + '二'.repeat(20) + '  \n') === '二'.repeat(20), '空白不算進 20 字');
  [['\u0000', 'NUL'], ['外\u0007送', 'BEL'], ['外\u001b[31m送', 'ESC'], ['外\u007f送', 'DEL'], ['外\u0085送', 'C1 控制'], ['外​送', '零寬空白'], ['外‮送', '雙向覆寫']].forEach(([n, l]) => {
    const r = adv(app, 'DZY902', 'other', n);
    ok(!r.ok && r.error === 'bad_request' && /控制字元/.test(msgOf(r)), `拒收控制字元：${l}`, r);
  });
  [123, {}, [], true].forEach((n) => ok(adv(app, 'DZY902', 'other', n).error === 'bad_request', `category_note 不是字串（${J(n)}）→ bad_request`));
  ['repair', 'other', 'transport'].forEach((n) => ok(adv(app, 'DZY902', 'other', n).error === 'bad_request', `名稱跟內部代碼同字（${n}）→ bad_request（月底清單查表會被當成別的類別）`));
  ['constructor', '__proto__', 'toString', '=HYPERLINK("x")', '<b onerror=1>'].forEach((n) => ok(note(n) === n, `原型鍵、公式、HTML 字串當一般名稱收（輸出端負責跳脫）：${n}`));
  ok(note('交通') === undefined && body(app, adv(app, 'DZY902', 'other', '交通').data.id).category === 'transport', '自訂名稱＝既有名稱（交通）→ 記成既有類別 transport、不存 category_note');
  const same = adv(app, 'DZY902', 'other', ' 文具耗材 ');
  ok(body(app, same.data.id).category === 'supplies' && !('category_note' in body(app, same.data.id)), '前後空白也算同名 → supplies');
  const oth = adv(app, 'DZY902', 'other', '其他');
  ok(body(app, oth.data.id).category === 'other' && !('category_note' in body(app, oth.data.id)), '自訂「其他」＝原本的其他');
}

// ===== 3. 後端：不是個人代墊、不是 other：忽略該欄位 =====
{
  const app = make();
  const t = adv(app, 'DZY902', 'transport', '外送費');
  ok(t.ok && eq(Object.keys(body(app, t.data.id)), ['category', 'amount', 'desc', 'payee', 'spend_date']) && body(app, t.data.id).category === 'transport', '類別不是 other：category_note 忽略、不存（連 21 字、控制字元也不驗）');
  const t2 = adv(app, 'DZY902', 'supplies', '一'.repeat(40) + '\u0007');
  ok(t2.ok && !('category_note' in body(app, t2.data.id)), '類別不是 other 時，壞名稱也不擋單');
  const u = send(app, 'DZY902', 800, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'other', category_note: '外送費', amount: 800, desc: 'x', vendor_name: '範例行' } });
  ok(u.ok && body(app, u.data.id).category_note === '外送費' && body(app, u.data.id).category === 'other', '單位請款：2027-01-02 起也收自訂類別，category 仍是 other');
  const u2 = send(app, 'DZY902', 800, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'other', category_note: '一'.repeat(40), amount: 800, desc: 'x', vendor_name: '範例行' } });
  ok(u2.error === 'bad_request', '單位請款帶了超長名稱：跟個人代墊一樣擋下', u2);
  const e = app.sb.apvNormalize_({ me: { unit: 'mala-gf', emp: 'DZY902' } }, 'expense', { spend_date: '2026-12-10', category: 'other', category_note: '外送費', amount: 500, desc: 'x', payee: 'self' }, [upload(app, 'DZY902')], null, [], null);
  ok(e.ok === true && e.body.category === 'other' && !('category_note' in e.body), '舊費用請款（退回再送才會走到）：不收 category_note', e);
  const bad = send(app, 'DZY902', SMALL, { b: { category: 'oops', category_note: '外送費' } });
  ok(bad.error === 'bad_request', '類別不在六項內仍 bad_request（驗證不變）');
}

// ===== 4. 後端：退回再送帶回與清除 =====
{
  const app = make();
  const id = adv(app, 'DZY902', 'other', '外送費').data.id;
  decide(app, 'DZY916', id, 'reject', '重拍');
  const g = post(app, 'DZY902', 'apvGet', { id }).data.form;
  ok(g.can.resubmit && g.body.category_note === '外送費', '被退回後 apvGet 仍帶 category_note（前端可帶回）');
  const r2 = resubmit(app, 'DZY902', id, SMALL, { category: 'other', category_note: '加班餐費' });
  ok(r2.ok && body(app, id).category_note === '加班餐費', '退回再送改名稱：新名稱取代舊的', r2);
  decide(app, 'DZY916', id, 'reject', '再重拍');
  const r3 = resubmit(app, 'DZY902', id, SMALL, { category: 'transport', category_note: '加班餐費' });
  ok(r3.ok && body(app, id).category === 'transport' && !('category_note' in body(app, id)), '改回既有類別：category_note 清掉（前端不帶；就算帶了後端也不存）');
  decide(app, 'DZY916', id, 'reject', '三拍');
  const r4 = resubmit(app, 'DZY902', id, SMALL, { category: 'other' });
  ok(r4.ok && !('category_note' in body(app, id)), '再送不帶名稱 → 沒有 category_note');
  decide(app, 'DZY916', id, 'reject', '四拍');
  const r5 = resubmit(app, 'DZY902', id, SMALL, { category: 'other', category_note: '一'.repeat(21) });
  ok(r5.error === 'bad_request' && formRow(app, id).status === 'rejected', '再送名稱超長 → bad_request，單仍是退回');
}

// ===== 5. 後端：匯款清單（待出帳、已匯款、匯出）顯示自訂名稱 =====
{
  const app = make();
  const cu = adv(app, 'DZY902', 'other', '外送費').data.id, nm = adv(app, 'DZY902', 'supplies').data.id, ot = adv(app, 'DZY902', 'other').data.id;
  const xss = adv(app, 'DZY902', 'other', '<b onclick=1>&"\'').data.id, fm = adv(app, 'DZY902', 'other', '=1+1').data.id;
  [cu, nm, ot, xss, fm].forEach((id) => ok(decide(app, 'DZY916', id, 'approve').ok, '區經理簽過 ' + id));
  const rows = () => Object.fromEntries(remit(app).data.rows.map((x) => [x.id, x]));
  const R = rows();
  ok(R[cu].category === '外送費' && R[nm].category === '文具耗材' && R[ot].category === '其他', '待出帳：自訂顯示自訂名稱；一般類別、其他照舊', [R[cu].category, R[nm].category, R[ot].category]);
  ok(R[xss].category === '<b onclick=1>&"\'' && R[fm].category === '=1+1', '後端回原字串（前端輸出時跳脫）');
  const mk = post(app, 'DZY909', 'apvRemitMark', { id: cu, rev: 1, paid_date: '2026-12-15' });
  ok(mk.ok, '標記已匯款', mk);
  const paid = remit(app, { state: 'paid', month: '2026-12' }).data.rows.find((x) => x.id === cu);
  ok(paid && paid.category === '外送費' && paid.state === 'paid', '已匯款：仍顯示自訂名稱');
  const exp = post(app, 'DZY909', 'apvExport', { month: '2026-12' }).data.rows.find((x) => x.id === cu);
  ok(exp && exp.category === '外送費' && exp.type === 'advance', '匯出（apvExport）的類別欄＝自訂名稱', exp);
  // 損益：科目照 category（other → A107），類別文字不進推送內容
  const f = app.sb.apvReadForms_().find((x) => x.f.id === cu).f, pi = app.sb.apvPnlItemOf_(f, 1500);
  ok(pi && pi.acc_id === 'A107' && pi.store_id === 'S01' && pi.amount === 1500 && !J(pi).includes('外送費'), '推損益：科目仍是 A107，推送內容不含類別文字', pi);
  const nf = app.sb.apvReadForms_().find((x) => x.f.id === ot).f;
  ok(app.sb.apvPnlItemOf_(nf, 1500) === null, '（對照）沒標記完成的單不推：自訂與否規則相同');
  // 沒有自訂時：匯出、匯款列整列跟改版前形狀相同
  ok(eq(Object.keys(R[nm]).filter((k) => /categor/.test(k)), ['category']), '匯款列沒有多出別的類別欄位');
}

// ===== 6. 後端：月底彙整清單 =====
{
  const app = make();
  app.now = tp('2026-12-05 10:00');
  const a = adv(app, 'DZY902', 'other', '外送費').data.id, b = adv(app, 'DZY902', 'supplies').data.id, c = adv(app, 'DZY902', 'other', 'constructor').data.id, d = adv(app, 'DZY902', 'other').data.id;
  app.now = tp('2026-12-31 23:30');
  const run = app.sb.apvAdvMonthlyRun_();
  ok(run.ok && run.created.length === 1, '月底清單產生', run);
  const L = post(app, 'DZY902', 'apvAdvMonthlyGet', { id: run.created[0] }).data.list;
  const cat = (id) => L.items.find((i) => i.form_id === id).category;
  ok(cat(a) === '外送費' && cat(b) === '文具耗材' && cat(d) === '其他', '清單明細：自訂顯示自訂名稱、一般與其他照舊', L.items.map((i) => i.category));
  ok(cat(c) === 'constructor', '★名稱是 constructor（Object 原型鍵）：查表不出錯、顯示原字', cat(c));
  const items = rowsOf(app, 'apv_adv_monthly_items');
  ok(items.find((i) => i.form_id === a).category === '外送費' && items.find((i) => i.form_id === b).category === 'supplies', '清單列的 category：自訂存名稱、一般仍存代碼（跟改版前一致）');
  // 舊版程式的讀法（APV_CATEGORY_NAME[x] || x）也讀得出：新資料用舊讀法
  const oldRead = (x) => app.sb.APV_CATEGORY_NAME[x] || x;
  ok(oldRead(items.find((i) => i.form_id === a).category) === '外送費' && oldRead('supplies') === '文具耗材', '舊版讀法也顯示得出（自訂名稱原樣、代碼照舊）');
  // 退回改列：moved 列保留 category
  ok(app.sb.apvCatNameOf_('__proto__') === '__proto__' && app.sb.apvCatNameOf_('hasOwnProperty') === 'hasOwnProperty' && app.sb.apvCatNameOf_('repair') === '設備維修' && app.sb.apvCatNameOf_('') === '', 'apvCatNameOf_：只認自己的鍵');
}

// ===== 7. 前端 lib：顯示名稱、正規化、記住的清單 =====
{
  const { catLabel, resolveAdvCat, advCatState, normCatName, loadAdvCats, rememberAdvCat, forgetAdvCat, CAT_NEW, CAT_SAVED, toCsv, CATEGORY } = lib;
  ok(catLabel('advance', { category: 'other', category_note: '外送費' }) === '外送費' && catLabel('advance', { category: 'other' }) === '其他' && catLabel('advance', { category: 'supplies' }) === '文具耗材', 'catLabel：有 note 用 note，否則照舊');
  ok(catLabel('unitpay', { category: 'other', category_note: '外送費' }) === '外送費' && catLabel('expense', { category: 'other', category_note: '外送費' }) === '其他' && catLabel('advance', { category: 'transport', category_note: 'x' }) === '交通', 'catLabel：單位請款也用 note；舊費用請款、非 other 不看 note');
  ok(catLabel('advance', { category: 'constructor' }) === 'constructor' && catLabel('advance', {}) === undefined && catLabel('advance', null) === undefined, 'catLabel：原型鍵、空資料不出錯');

  ok(eq(resolveAdvCat('supplies', ''), { category: 'supplies' }), 'resolve：一般類別照舊');
  ok(eq(resolveAdvCat(CAT_NEW, '  外送\n費 '), { category: 'other', category_note: '外送 費' }), 'resolve：新增自訂 → other＋note（正規化）');
  ok(eq(resolveAdvCat(CAT_SAVED + '外送費', 'ignored'), { category: 'other', category_note: '外送費' }), 'resolve：記住的項目 → other＋note，名稱框的字不看');
  ok(eq(resolveAdvCat(CAT_NEW, '交通'), { category: 'transport' }) && eq(resolveAdvCat(CAT_NEW, '其他'), { category: 'other' }), 'resolve：自訂名稱同既有名稱 → 選回既有類別，不帶 note');
  ok(resolveAdvCat(CAT_NEW, '   ').error === '請填自訂類別名稱' && resolveAdvCat(CAT_NEW, '').error, 'resolve：選了自訂沒填名稱 → 擋下並提示');
  ok(/20 字/.test(resolveAdvCat(CAT_NEW, '一'.repeat(21)).error) && !resolveAdvCat(CAT_NEW, '一'.repeat(20)).error, 'resolve：21 字擋、20 字過');
  ok(/控制字元/.test(resolveAdvCat(CAT_NEW, '外\u0007送').error) && resolveAdvCat(CAT_NEW, 'repair').error, 'resolve：控制字元、內部代碼同字擋');
  ok(resolveAdvCat('', '').error && resolveAdvCat(undefined, '').error && resolveAdvCat('constructor', '').error, 'resolve：不認得的下拉值不會送出（包含原型鍵）');
  ok(!J(resolveAdvCat(CAT_NEW, '外送費')).includes('__new') && !J(resolveAdvCat(CAT_SAVED + '外送費', '')).includes('c:'), 'resolve：內部值（__new、c:）不會出現在要送的內容');

  ok(eq(advCatState({ category: 'transport' }, ['外送費']), { sel: 'transport', note: '' }), 'state：一般類別');
  ok(eq(advCatState({ category: 'other', category_note: '加班餐費' }, ['外送費']), { sel: CAT_NEW, note: '加班餐費' }), 'state：退回再送（other＋note，不在記住清單）→ 新增自訂＋名稱帶回');
  ok(eq(advCatState({ category: 'other', category_note: '外送費' }, ['外送費']), { sel: CAT_SAVED + '外送費', note: '外送費' }), 'state：note 在記住清單裡 → 選到那一項');
  ok(eq(advCatState({ category: CAT_NEW, category_note: 'abc' }, []), { sel: CAT_NEW, note: 'abc' }) && eq(advCatState({ category: CAT_SAVED + '已移除', category_note: '' }, []), { sel: CAT_NEW, note: '已移除' }), 'state：草稿（新增中、記住的項目被移除了）→ 回到新增自訂、名稱不丟');
  ok(eq(advCatState({ category: 'other' }, []), { sel: 'other', note: '' }) && eq(advCatState({}, []), { sel: '', note: '' }), 'state：其他、空資料');
  ok(eq(advCatState({ category: 'transport', category_note: '殘留' }, []), { sel: 'transport', note: '' }), 'state：改回既有類別 → 名稱清掉');

  const mem = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; }, _m: m }; };
  const s = mem();
  ok(eq(loadAdvCats(s, 'u1'), []) && rememberAdvCat(s, 'u1', ' 外送費 ') && rememberAdvCat(s, 'u1', '加班餐費') && eq(loadAdvCats(s, 'u1'), ['加班餐費', '外送費']), 'remember：最新排最前面、名稱正規化');
  rememberAdvCat(s, 'u1', '外送費');
  ok(eq(loadAdvCats(s, 'u1'), ['外送費', '加班餐費']), 'remember：重複的移到最前面、不重複');
  ok(Object.keys(s._m).every((k) => k.startsWith('dzy.u.u1.')) && lib.advCatsKey('u1') === 'dzy.u.u1.apv_adv_cats' && eq(loadAdvCats(s, 'u2'), []), '鍵比照草稿 dzy.u.<id>.…，每個帳號各自一份');
  for (let i = 0; i < 30; i++) rememberAdvCat(s, 'u1', '類別' + i);
  ok(loadAdvCats(s, 'u1').length === 20 && loadAdvCats(s, 'u1')[0] === '類別29' && !loadAdvCats(s, 'u1').includes('外送費'), 'remember：最多 20 個，舊的被擠掉');
  forgetAdvCat(s, 'u1', '類別29');
  ok(loadAdvCats(s, 'u1').length === 19 && !loadAdvCats(s, 'u1').includes('類別29'), 'forget：只移除那一個');
  ok(!rememberAdvCat(s, 'u1', '') && !rememberAdvCat(s, 'u1', 'repair') && !rememberAdvCat(s, 'u1', '外\u0007') && !rememberAdvCat(s, 'u1', '交通' + '一'.repeat(30)), 'remember：空、代碼、控制字元、超長都不記');
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('denied'); } };
  ok(eq(loadAdvCats(broken, 'u1'), []) && rememberAdvCat(broken, 'u1', '外送費') === false && forgetAdvCat(broken, 'u1', 'x') === false && eq(loadAdvCats(null, 'u1'), []) && rememberAdvCat(null, 'u1', 'x') === false, '★localStorage 讀寫失敗／沒有：不丟例外（照常送單）');
  const junk = mem(); junk.setItem('dzy.u.u1.apv_adv_cats', '{"a":1}'); const j2 = mem(); j2.setItem('dzy.u.u1.apv_adv_cats', '["好",3,null,"好","repair","a\\u0007"]');
  ok(eq(loadAdvCats(junk, 'u1'), []) && eq(loadAdvCats(j2, 'u1'), ['好']), 'load：壞資料（非陣列、混入非字串、重複、代碼、控制字元）會被濾掉');

  // CSV：公式注入防護、原型鍵
  const csvRow = (cat, type) => toCsv([{ id: 'APV-1', rev: 1, type: type || 'advance', unit_name: 'u', sender_name: 's', amount: 1, category: cat, desc: 'd' }]).split('\r\n')[1].replace(/^APV-1,1,個人代墊,u,s,1,/, '').replace(/,,d,.*$/, '');
  ok(csvRow('外送費') === '外送費' && csvRow('文具耗材') === '文具耗材' && csvRow('supplies') === '文具耗材', 'CSV：自訂名稱、一般名稱、舊代碼都對');
  ok(csvRow('=1+1') === "'=1+1" && csvRow('+1') === "'+1" && csvRow('-1') === "'-1" && csvRow('@SUM(A1)') === "'@SUM(A1)", '★CSV：= + - @ 開頭的自訂名稱前面加 \'（公式注入防護涵蓋）');
  ok(csvRow('constructor') === 'constructor' && csvRow('__proto__') === '__proto__', 'CSV：原型鍵不會變成函式原始碼');
  ok(csvRow('a,b"c') === '"a,b""c"', 'CSV：逗號、引號跳脫');
  const remitLib = await import('../modules/remit/lib.js');
  const rcsv = remitLib.toCsv([{ id: 'APV-1', date: '2026-12-10', type_name: '個人代墊', unit_name: 'u', payee: 'p', category: '=cmd|x', desc: 'd', amount: 1, state: 'pending', self_pay: true }]).split('\r\n')[1];
  ok(rcsv.includes(",'=cmd|x,") || rcsv.includes("'=cmd|x"), '匯款清單匯出 CSV：自訂名稱同樣有公式注入防護', rcsv);
  void CATEGORY; void normCatName;
}

// ===== 8. 前端 cards：簽核卡／單據明細（跳脫） =====
{
  const html = (b, route) => cards.bodyHtml({ type: 'advance', body: Object.assign({ spend_date: '2026-12-10', amount: 1500, desc: 'd' }, b), route }, esc);
  ok(/<th>類別<\/th><td>外送費<\/td>/.test(html({ category: 'other', category_note: '外送費' })), '單據明細：顯示自訂名稱');
  ok(/<th>類別<\/th><td>文具耗材<\/td>/.test(html({ category: 'supplies' })) && /<th>類別<\/th><td>其他<\/td>/.test(html({ category: 'other' })), '單據明細：一般類別、其他照舊');
  const x = html({ category: 'other', category_note: '<img src=x onerror=alert(1)>"\'&' });
  ok(!x.includes('<img') && x.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'), '★單據明細：自訂名稱 HTML 跳脫', x.match(/<th>類別.*?<\/td>/)[0]);
  ok(/<th>類別<\/th><td>constructor<\/td>/.test(html({ category: 'other', category_note: 'constructor' })), '單據明細：原型鍵名稱照字顯示');
  const old = html({ category: 'other', category_note: '外送費' }, { matrix: { v: 1 }, steps: [] });
  ok(old.includes('table-wrap') && old.includes('外送費'), '新規則的單（matrix）：包 table-wrap 且顯示自訂名稱');
  const up = cards.bodyHtml({ type: 'unitpay', body: { pay_date: '2026-12-25', category: 'other', category_note: '外送費', amount: 1, vendor_name: 'v', desc: 'd' } }, esc);
  ok(/<th>類別<\/th><td>外送費<\/td>/.test(up), '單位請款：顯示自訂名稱（2027-01-02 起）');
}

// ===== 9. 真前端 payload → 真後端 =====
{
  const app = make();
  const sendFront = (sel, note, emp) => {
    const r = lib.resolveAdvCat(sel, note);
    return r.error ? r : send(app, emp || 'DZY902', SMALL, { b: r });
  };
  const a = sendFront(lib.CAT_NEW, ' 外送  費 ');
  ok(a.ok && body(app, a.data.id).category === 'other' && body(app, a.data.id).category_note === '外送 費', '前端「新增自訂」的 payload → 後端存成 other＋note');
  const b = sendFront(lib.CAT_SAVED + '外送 費', '');
  ok(b.ok && body(app, b.data.id).category_note === '外送 費', '前端「記住的項目」的 payload → 後端');
  const c = sendFront(lib.CAT_NEW, '交通');
  ok(c.ok && body(app, c.data.id).category === 'transport' && !('category_note' in body(app, c.data.id)), '前端同名正規化 → 後端存 transport');
  // 退回再送：前端用 apvGet 的 body 還原畫面狀態，再組出送回去的 payload
  const g = post(app, 'DZY902', 'apvGet', { id: a.data.id }).data.form;
  decide(app, 'DZY916', a.data.id, 'reject', '重拍');
  const st = lib.advCatState(Object.assign({}, g.body), []);
  ok(st.sel === lib.CAT_NEW && st.note === '外送 費', '退回再送：畫面帶回名稱');
  const g2 = post(app, 'DZY902', 'apvGet', { id: a.data.id }).data.form;
  const re = resubmit(app, 'DZY902', a.data.id, SMALL, lib.resolveAdvCat(lib.advCatState(g2.body, []).sel, st.note));
  ok(re.ok && body(app, a.data.id).category_note === '外送 費', '退回再送原樣送回：名稱保留');
}

// ===== 10. 原始碼：說明文字、單位請款的自訂選項看能力旗標 =====
{
  const src = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/submit.js'), 'utf8');
  ok(src.includes('你先墊了錢，請公司還給你。下個月 10 號會將代墊款項撥款到個人帳戶。') && !src.includes('簽完後財務部會匯到你的帳戶'), '個人代墊說明文字已改');
  const un = src.slice(src.indexOf('function unitpayHtml'), src.indexOf('async function loadVendorNames'));
  ok(src.includes('if (customOk()) return [advCatField(v), advCatNewField(v)];') && un.includes('unitCatFields(v)'), '單位請款的自訂類別跟個人代墊同一個元件、看 custom_category 旗標');
  const seed = fs.readFileSync(path.join(ROOT, 'apps-script/platform/AiHelpSeed.gs'), 'utf8').split('\n').filter((l) => l.includes('個人代墊') && l.includes('"question"'));
  const kb = seed.map((l) => JSON.parse(l.trim().replace(/,$/, '')));
  const q = kb.find((x) => x.question.includes('什麼時候會拿到錢')), q2 = kb.find((x) => x.question.includes('怎麼送個人代墊'));
  ok(q.answer.includes('下個月 10 號會將代墊款項撥款到你的個人帳戶') && q.answer.length <= 300 && q.answer.includes('單位請款是直接匯給廠商'), 'AI 小幫手：拿到錢的時間改成下個月 10 號（≤300 字），單位請款說法不變', q.answer.length);
  ok(q2.answer.includes('新增自訂類別') && q2.answer.length <= 300 && kb.filter((x) => x.question === q.question).length === 1, 'AI 小幫手：送單題補自訂類別一句、沒有新增題');
}

done();
