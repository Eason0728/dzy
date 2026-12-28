// node test/apv-adv-dup.test.mjs —— 同一個 client_id、內容卻不同，不能被靜默當成成功（docs/approvals/adv-cost-unit.md 第 7 節；外部審查 2026-12-28 B1／O1／O2／O3）
// 後端＝真 .gs 進 vm＋假試算表；前端＝真的 adv-batch.js。⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { errText } from '../modules/approvals/lib.js';
import { freshApp, peopleWith, J, eq, counter, post, rowsOf, formRow, upload, decide } from './fixtures/apv-adv-harness.mjs';
import * as batch from '../modules/approvals/adv-batch.js';

const { newEntry, entryBody, classify, runBatch, draftOf, fromDraft, patchDraft, isPending, isEditable } = batch;
const { ok, done } = counter();
const WHO = 'DZY915';   // 總部總監：全部啟用單位都能選
const OWN = 'dzy-hq';
const CODE = 'duplicate_mismatch';

function make() {
  const app = freshApp({ v2: '1', people: peopleWith({}, []) });
  app.props.APV_ADV_COST_UNIT_ON = '1';
  return app;
}
const forms = (app) => rowsOf(app, 'apv_forms');
const snap = (app) => J([rowsOf(app, 'apv_forms'), rowsOf(app, 'apv_revisions'), rowsOf(app, 'apv_events'), rowsOf(app, 'apv_files')]);
let n = 0;
const cid = () => `dup-cid-${++n}-x`;
const BODY = (o) => Object.assign({ spend_date: '2026-12-10', category: 'supplies', amount: 111, desc: '測試文具', cost_unit: 'mzt-js' }, o || {});
const submit = (app, id, body, files, extra) => post(app, WHO, 'apvSubmit', Object.assign({ client_id: id, type: 'advance', body, files }, extra || {}));

// ===== A. 後端：重複的 client_id 要比內容 =====
{
  const app = make();
  const id = cid(), files = [upload(app, WHO), upload(app, WHO)];
  const first = submit(app, id, BODY(), files);
  ok(first.ok, 'A 第一次送出', first);
  const before = snap(app);
  const same = [
    ['一字不差', BODY(), files], ['照片順序反過來', BODY(), files.slice().reverse()], ['說明前後多空白', BODY({ desc: '  測試文具 ' }), files],
    ['沒帶照片（重新整理後再問）', BODY(), []], ['沒帶照片、sent_files 相同', BODY(), [], { sent_files: files }]
  ];
  for (const [name, b, f, extra] of same) {
    const r = submit(app, id, b, f, extra);
    ok(r.ok && r.data.id === first.data.id && r.data.cost_unit === 'mzt-js' && eq(Object.keys(r.data), Object.keys(first.data)), `A 內容相同（${name}）→ 回原單，回應形狀不變`, r);
  }
  const diff = [
    ['金額', BODY({ amount: 777 }), files], ['支出日', BODY({ spend_date: '2026-12-11' }), files], ['類別', BODY({ category: 'misc' }), files], ['說明', BODY({ desc: '另一件' }), files],
    ['歸屬改別家', BODY({ cost_unit: 'mala-gf' }), files], ['歸屬改回自己', BODY({ cost_unit: OWN }), files], ['歸屬欄位沒帶', BODY({ cost_unit: undefined }), files],
    ['換了一張照片', BODY(), [files[0], upload(app, WHO)]], ['少了一張照片', BODY(), [files[0]]], ['沒帶照片、sent_files 不同', BODY(), [], { sent_files: ['F00000000000000000000'] }],
    ['沒帶照片、金額不同', BODY({ amount: 777 }), []]
  ];
  for (const [name, b, f, extra] of diff) {
    const b4 = snap(app);
    const r = submit(app, id, b, f, extra);
    ok(r.ok === false && r.error === CODE && r.id === first.data.id && String(r.message).includes(first.data.id) && snap(app) === b4, `A 內容不同（${name}）→ 衝突、帶原單號、什麼都不寫`, r);
  }
  ok(forms(app).length === 1 && formRow(app, first.data.id).amount === 111, 'A 原單沒被改', forms(app));
  ok(before.length > 0 && forms(app).length === 1, 'A 沒有多一張');

  // 自己單位：沒帶欄位、帶自己的代碼是同一件事
  const id2 = cid(), f2 = [upload(app, WHO)];
  const own = submit(app, id2, BODY({ cost_unit: undefined }), f2);
  const own2 = submit(app, id2, BODY({ cost_unit: OWN }), f2), own3 = submit(app, id2, BODY({ cost_unit: '' }), f2);
  ok(own.ok && own2.ok && own3.ok && own2.data.id === own.data.id && own3.data.id === own.data.id, 'A 自己單位：沒帶／空字串／自己代碼 視為相同', [own2, own3]);
  ok(submit(app, id2, BODY(), f2).error === CODE, 'A 原本算自己、重送改成別家 → 衝突');

  // 自訂類別名稱
  const id3 = cid(), f3 = [upload(app, WHO)];
  const c1 = submit(app, id3, BODY({ category: 'other', category_note: '外送  費' }), f3);
  ok(c1.ok && submit(app, id3, BODY({ category: 'other', category_note: ' 外送 費 ' }), f3).data?.id === c1.data.id, 'A 自訂類別：空白寫法不同視為相同', c1);
  ok(submit(app, id3, BODY({ category: 'other', category_note: '停車費' }), f3).error === CODE, 'A 自訂類別名稱不同 → 衝突');
  const id4 = cid(), f4 = [upload(app, WHO)];
  const name = app.sb.APV_CATEGORY_NAME.transport;
  const d1 = submit(app, id4, BODY({ category: 'other', category_note: name }), f4);
  ok(d1.ok && submit(app, id4, BODY({ category: 'transport' }), f4).data?.id === d1.data.id && submit(app, id4, BODY({ category: 'other', category_note: name }), f4).data?.id === d1.data.id,
    'A 自訂名稱同既有類別（後端記成既有）→ 兩種寫法都認得', d1);

  // 同一個 client_id 換單種
  const id5 = cid(), pur = { items: [{ name: '測試品', qty: 2, unit: '個', price: 100 }], purpose: '測試用途', need_date: '2026-12-30' };
  const p1 = post(app, WHO, 'apvSubmit', { client_id: id5, type: 'purchase', body: pur, files: [] });
  ok(p1.ok && submit(app, id5, BODY(), [upload(app, WHO)]).error === CODE, 'A 原單是別的單種、這次送個人代墊 → 衝突', p1);
}
{
  // 開關關掉也一樣擋（草稿可能是開著時存的）
  const app = make();
  const id = cid(), f = [upload(app, WHO)];
  const first = submit(app, id, BODY({ cost_unit: undefined }), f);
  app.props.APV_ADV_COST_UNIT_ON = '';
  ok(submit(app, id, BODY({ cost_unit: undefined }), f).data?.id === first.data.id && submit(app, id, BODY({ cost_unit: undefined, amount: 5 }), f).error === CODE, 'A 開關關：相同回原單、不同擋下');
}
{
  // 退回再送改過內容之後，舊畫面重送「原本那次」仍回原單（比的是這個 client_id 當初送的第 1 版）
  const app = make();
  const id = cid(), f = [upload(app, WHO)];
  const first = submit(app, id, BODY(), f);
  const who = ((post(app, 'admin', 'apvGet', { id: first.data.id }).data.form.route.steps.find((s) => s.status === 'pending') || {}).candidates || [])[0];
  const rej = who ? decide(app, who.emp || who, first.data.id, 'reject', '改一下') : null;
  const again = rej && rej.ok ? post(app, WHO, 'apvResubmit', { id: first.data.id, rev: 1, step: null, body: BODY({ amount: 222 }), files: [upload(app, WHO)] }) : null;
  ok(again && again.ok, 'A 前置：退回、改金額再送', [rej, again]);
  ok(submit(app, id, BODY(), f).data?.id === first.data.id && submit(app, id, BODY({ amount: 222 }), f).error === CODE, 'A 再送過的單：原內容重送回原單；拿後來的內容重送 → 衝突');
}
{
  // 其他單種：行為不變（內容相同、不同都回原單）
  const app = make();
  const pur = (o) => Object.assign({ items: [{ name: '測試品', qty: 2, unit: '個', price: 100 }], purpose: '測試用途', need_date: '2026-12-30' }, o || {});
  const uni = (o) => Object.assign({ pay_date: '2026-12-20', category: 'supplies', amount: 900, desc: '測試單位請款', vendor_name: '測試廠商' }, o || {});
  const leave = (o) => Object.assign({ kind: 'leave', effective: '2026-12-20', from: { unit: 'mala-gf', title: 'ft' }, to: {}, reason: '測試原因' }, o || {});
  const sg = app.sb.apvFileRegister_('DZY901', { kind: 'sign', bytes: 1000, sha256: 'b'.repeat(64) });
  app.sb.apvFileCommit_(sg.id);
  const cases = [
    ['請購', WHO, { type: 'purchase', body: pur(), files: [] }, { body: pur({ purpose: '改過' }) }],
    ['單位請款', WHO, { type: 'unitpay', body: uni(), files: [upload(app, WHO)] }, { body: uni({ amount: 1 }) }],
    ['人事離職', 'DZY901', { type: 'personnel', subject: 'DZY901', body: leave({ sign_file: sg.id }), files: [] }, { body: leave({ reason: '改過' }) }]
  ];
  for (const [name, who, payload, change] of cases) {
    const id = cid();
    const a = post(app, who, 'apvSubmit', Object.assign({ client_id: id }, payload));
    const b = post(app, who, 'apvSubmit', Object.assign({ client_id: id }, payload));
    const c = post(app, who, 'apvSubmit', Object.assign({ client_id: id }, payload, change));
    ok(a.ok && b.ok && c.ok && b.data.id === a.data.id && c.data.id === a.data.id, `A 其他單種行為不變（${name}）：重送回原單，不加比對`, [a, b, c]);
  }
}

// ===== B. 前端邏輯：兩個分頁載入同一份多張草稿 =====
const files = new Map();
function tab(app, draft, edit) {
  const es = fromDraft(JSON.parse(J(draft)));
  if (edit) edit(es);
  const fm = new Map(es.map((e) => [e, [upload(app, WHO)]]));   // 每個分頁都要自己重附照片
  const send = async (e) => {
    const r = entryBody(e, { fileCount: fm.get(e).length, withCost: true, own: OWN });
    const res = post(app, WHO, 'apvSubmit', { client_id: e.client_id, type: 'advance', body: r.body, files: fm.get(e) });
    return res.ok ? res : { ok: false, error: res.error, data: { message: res.message, id: res.id } };
  };
  const filesOf = (e) => fm.get(e);
  return { es, send, filesOf, chosenOf: (e) => (e.cost_unit && e.cost_unit !== OWN ? e.cost_unit : ''), run() { return runBatch(es, { send, filesOf, chosenOf: this.chosenOf }); } };
}
{
  const app = make();
  const draft = draftOf([newEntry(cid(), BODY({ amount: '111' })), newEntry(cid(), BODY({ amount: '50', cost_unit: 'mala-gf' }))]);
  const A = tab(app, draft), B = tab(app, draft, (es) => { es[0].amount = '777'; es[0].cost_unit = ''; });
  await A.run();
  await B.run();
  const e = B.es[0];
  ok(A.es.every((x) => x.status === 'sent') && forms(app).length === 2, 'B1 分頁 A 兩筆成功', A.es);
  ok(e.status === 'conflict' && e.id === A.es[0].id && e.msg.includes('這筆已用不同內容送過') && e.msg.includes(e.id), 'B1 ★分頁 B 改過的那筆：不是成功，標衝突、顯示原單號', e);
  ok(!isPending(e) && !isEditable(e) && B.es[1].status === 'conflict', 'B1 衝突的不自動重送、要使用者決定；第 2 筆照片不同也要他決定', B.es);
  const calls = forms(app).length;
  await B.run();
  ok(forms(app).length === calls && B.es[0].status === 'conflict', 'B1 按重送不會把衝突的送出去');
  ok(fromDraft(draftOf(B.es))[0].status === 'conflict', 'B1 草稿保留衝突狀態');
  // 以新內容另送一張
  const old = e.client_id;
  if (batch.renewEntry) batch.renewEntry(e, cid()); else ok(false, 'B1 沒有「另送一張」的函式');
  ok(e.client_id !== old && e.status === 'new' && e.id === '' && e.msg === '' && e.amount === '777' && isEditable(e), 'B1 另送一張：換新 client_id、內容保留、可改');
  const fm = [upload(app, WHO)];
  const r = post(app, WHO, 'apvSubmit', { client_id: e.client_id, type: 'advance', body: entryBody(e, { fileCount: 1, withCost: true, own: OWN }).body, files: fm });
  ok(r.ok && r.data.id !== A.es[0].id && formRow(app, r.data.id).amount === 777 && forms(app).length === 3, 'B1 ★另送後 777 元有進庫', r);
}
{
  // 文字全同、只有照片不同（另一張收據）：第一次就擋；回應遺失＋重新整理後再問（沒照片）也不能當成功
  const app = make();
  const draft = draftOf([newEntry(cid(), BODY({ amount: '111' }))]);
  const A = tab(app, draft), B = tab(app, draft);
  await A.run();
  let saved = null;
  const lost = async (e) => { await B.send(e); return { ok: false, error: '請求逾時，請稍後再試' }; };
  let alive = true;
  await runBatch(B.es, { send: async (e) => { const res = await lost(e); alive = false; return res; }, filesOf: B.filesOf, isAlive: () => alive, onChange: () => { saved = J(draftOf(B.es)); } });
  const back = fromDraft(JSON.parse(saved));
  ok(back[0].status === 'unsure' && Array.isArray(back[0].sent_files) && back[0].sent_files.length === 1, 'B2 前置：B 的草稿是「不確定」，記著那次送的照片檔號（只供比對）', back);
  const r = post(app, WHO, 'apvSubmit', batch.payloadOf(back[0], entryBody(back[0], { fileCount: 0, withCost: true, own: OWN }).body, []));
  ok(r.ok === false && r.error === CODE && forms(app).length === 1, 'B2 ★重新整理後再問：照片不是原單那張 → 衝突，不當成功', r);
}

// ===== C. O1：第一次逾時、自動重試遇登入過期 → 內容要維持鎖住 =====
{
  const app = make();
  const t = tab(app, draftOf([newEntry(cid(), BODY({ amount: '111' }))]));
  let k = 0;
  const r = await runBatch(t.es, { send: async (e) => { k++; if (k === 1) { await t.send(e); return { ok: false, error: '請求逾時，請稍後再試' }; } return { ok: false, error: 'unauthorized' }; }, chosenOf: t.chosenOf });
  ok(k === 2 && r.stop === 'auth' && t.es[0].status === 'unsure' && !isEditable(t.es[0]), 'C ★逾時後重試遇登入過期：仍是「不確定」、內容鎖住', [r, t.es[0]]);
  await t.run();
  ok(t.es[0].status === 'sent' && forms(app).length === 1, 'C 重新登入後用原內容再問：回原單', t.es[0]);
}
{
  ok(classify({ ok: false, error: CODE, data: { id: 'APV-1' } }, false) === 'conflict' && classify({ ok: false, error: CODE }, true) === 'conflict', 'C 衝突是確定的結果（逾時之後問到也一樣）');
}

// ===== D. O2：回應記的歸屬單位跟這次選的不一樣（含改回自己）就要警示 =====
{
  for (const [name, want, echo] of [['選別家、回另一家', 'mala-gf', 'mzt-js'], ['改回自己、回別家', '', 'mzt-js'], ['選別家、沒回', 'mzt-js', undefined]]) {
    const es = [newEntry(cid(), BODY())];
    const r = await runBatch(es, { send: async () => ({ ok: true, data: Object.assign({ id: 'APV-X' }, echo ? { cost_unit: echo } : {}) }), chosenOf: () => want });
    ok(r.stop === 'warn' && es[0].status === 'warn' && es[0].msg === batch.warnText('APV-X', echo), `D 警示（${name}）`, es[0]);
  }
  const es = [newEntry(cid(), BODY())];
  await runBatch(es, { send: async () => ({ ok: true, data: { id: 'APV-Y' } }), chosenOf: () => '' });
  ok(es[0].status === 'sent', 'D 自己單位、回應沒有 cost_unit → 成功');
}

// 12：畫面離開後草稿只改那一筆，衝突的要留著
{
  const a = newEntry(cid(), BODY()), b = newEntry(cid(), BODY());
  const next = patchDraft(draftOf([a, b]), Object.assign({}, b, { status: 'conflict', id: 'APV-Z' }));
  ok(next && next.batch[1].status === 'conflict' && patchDraft(draftOf([Object.assign({}, a, { status: 'sent' }), b]), Object.assign({}, b, { status: 'conflict', id: 'APV-Z' })) !== null, 'D 只剩衝突的那筆時草稿不清掉', next);
}

// ===== E. 另送一張：原本的照片已綁在原單，不能沿用（驗收擋項 2026-12-29） =====
{
  const app = make();
  const es = [newEntry(cid(), BODY({ amount: '111' }))];
  let fm = [upload(app, WHO)];
  const wire = (e) => batch.payloadOf(e, entryBody(e, { fileCount: fm.length, withCost: true, own: OWN }).body, fm);
  const send = async (e) => { const r = post(app, WHO, 'apvSubmit', wire(e)); return r.ok ? r : { ok: false, error: r.error, data: { message: r.message, id: r.id } }; };
  const go = () => runBatch(es, { send, filesOf: () => fm, chosenOf: () => 'mzt-js' });
  const first = post(app, WHO, 'apvSubmit', wire(es[0]));
  es[0].amount = '777';
  await go();
  ok(first.ok && es[0].status === 'conflict', 'E 前置：改了金額再送 → 衝突', es[0]);
  batch.renewEntry(es[0], cid());
  ok(es[0].prev_id === first.data.id && eq(es[0].sent_files, []), 'E ★另送一張：記住原單號（畫面據此要求重附）、清掉檔號', es[0]);
  ok(fromDraft(draftOf(es))[0].prev_id === first.data.id && !/F[0-9A-Z]{8}/.test(J(draftOf(es))), 'E 草稿保留原單號、不留檔號');
  ok(/收據照片/.test(entryBody(es[0], { fileCount: 0, withCost: true, own: OWN }).error || ''), 'E 照片清掉後：沒補照片不能送');
  await go();   // 沿用原檔號（修之前的畫面就是這樣送的）
  ok(es[0].status === 'failed' && forms(app).length === 1, 'E 沿用原檔號：後端照舊不收', es[0]);
  ok(!es[0].msg.includes('格式不對') && /重新/.test(es[0].msg), 'E ★訊息不再說「格式不對」，叫他重新附', es[0].msg);
  fm = [upload(app, WHO)];
  await go();
  ok(es[0].status === 'sent' && forms(app).length === 2 && formRow(app, es[0].id).amount === 777, 'E 附新照片 → 得到第二張單', es[0]);
}
{
  ok(errText({ error: 'file_invalid' }) === '照片格式不對，請重新拍一張' && errText({ error: 'file_invalid', data: { message: '檔案種類不符' } }) === '照片格式不對，請重新拍一張', 'E 其他 file_invalid 的字樣不變');
}

// ===== F. N1：送完之後送件人調職，原封不動重送不能變成衝突（外部審查第 2 輪） =====
/** 調職：改名單那一列的單位／部門／職稱（後端每次請求重讀） */
function move(app, unit, title, dept) {
  const C = app.sb.STF_COL, row = app.sheets.staff._data.find((r) => r[C.emp_no] === WHO);
  row[C.unit] = unit; row[C.title] = title; row[C.dept] = dept || '';
}
const own = (app) => post(app, WHO, 'apvCostUnits', {}).data.own.unit;
/** 對同一個 client_id 逐個重送：want＝'same'（回原單）或 'clash'（衝突）；兩種都不准寫任何東西 */
function resend(app, label, id, first, files, stored, cases) {
  for (const [name, unit, want] of cases) {
    const b4 = snap(app);
    const r = submit(app, id, BODY({ cost_unit: unit }), files);
    const good = want === 'same' ? r.ok && r.data.id === first.data.id && (r.data.cost_unit || '') === stored : r.ok === false && r.error === CODE && r.id === first.data.id;
    ok(good && snap(app) === b4, `${label}：${name} → ${want === 'same' ? '回原單' : '衝突'}`, r);
  }
}
{
  const app = make();
  const id = cid(), f = [upload(app, WHO)];
  const first = submit(app, id, BODY({ cost_unit: OWN }), f);
  move(app, 'ck', 'rdd');
  ok(first.ok && own(app) === 'ck', 'F1 前置：原單歸自己（畫面帶了自己的代碼），之後調到中央工廠', first);
  resend(app, 'F1 原單歸自己後調職', id, first, f, '', [['原封不動（帶舊單位代碼）', OWN, 'same'], ['沒帶欄位', undefined, 'same'], ['空字串', '', 'same'],
    ['帶現在的自己單位（畫面預設的「我的單位」）', 'ck', 'same'], ['真的改到別店', 'mzt-js', 'clash']]);
  ok(submit(app, id, BODY({ cost_unit: OWN, amount: 777 }), f).error === CODE, 'F1 調職後金額不同照樣衝突');
  ok(forms(app).length === 1 && formRow(app, first.data.id).unit === OWN, 'F1 原單沒被改、沒多一張');
}
{
  const app = make();
  const id = cid(), f = [upload(app, WHO)];
  const first = submit(app, id, BODY(), f);
  move(app, 'mzt-js', 'sm');
  ok(first.ok && own(app) === 'mzt-js', 'F2 前置：原單替金山代墊，之後調進金山', first);
  resend(app, 'F2 原單歸別店、調進那家店', id, first, f, 'mzt-js', [['原封不動', 'mzt-js', 'same'], ['沒帶欄位（那家店現在就是自己單位）', undefined, 'same'],
    ['改回舊單位', OWN, 'clash'], ['改到別店', 'mala-gf', 'clash']]);
}
{
  const app = make();
  const id = cid(), f = [upload(app, WHO)];
  const first = submit(app, id, BODY(), f);
  move(app, 'ck', 'rdd');
  resend(app, 'F3 原單歸別店、調到第三個單位', id, first, f, 'mzt-js', [['原封不動', 'mzt-js', 'same'], ['沒帶欄位', undefined, 'clash'], ['改到新單位', 'ck', 'clash'], ['改回舊單位', OWN, 'clash']]);
}
{
  // 舊單：沒有 cost_unit（開關關時送的，payload 沒這個鍵）
  const app = make();
  app.props.APV_ADV_COST_UNIT_ON = '';
  const id = cid(), f = [upload(app, WHO)];
  const first = submit(app, id, BODY({ cost_unit: undefined }), f);
  app.props.APV_ADV_COST_UNIT_ON = '1';
  move(app, 'ck', 'rdd');
  resend(app, 'F4 舊單（無 cost_unit）調職後', id, first, f, '', [['沒帶欄位', undefined, 'same'], ['帶舊單位代碼', OWN, 'same'], ['帶新單位代碼', 'ck', 'same'], ['改到別店', 'mzt-js', 'clash']]);
}
{
  // 退回再送會把 apv_forms.unit 換成再送當時的單位
  const app = make();
  const id = cid(), f = [upload(app, WHO)];
  const first = submit(app, id, BODY({ cost_unit: OWN }), f);
  const cand = app.sb.apvReadForms_().find((x) => x.f.id === first.data.id).f.route.steps[0].candidates;
  const who = (cand && cand[0] && (cand[0].emp || cand[0])) || 'DZY905';
  const dec = decide(app, who, first.data.id, 'reject', '重附');
  resend(app, 'F5 退回再送前（沒調職）', id, first, f, '', [['原封不動', OWN, 'same']]);
  move(app, 'ck', 'rdd');
  const again = post(app, WHO, 'apvResubmit', { id: first.data.id, rev: 1, step: null, body: BODY({ cost_unit: undefined }), files: f });
  ok(dec.ok && again.ok && formRow(app, first.data.id).unit === 'ck', 'F5 前置：退回 → 調職 → 修改再送，單上的單位換成新的', [dec, again]);
  // 已知限制：更早的送件單位沒有另外記，認不出來 → 衝突（會告訴他原單號，不會默默多開一張）
  resend(app, 'F5 再送過又調職', id, first, f, '', [['沒帶欄位', undefined, 'same'], ['帶現在的單位', 'ck', 'same'], ['帶最早的單位（已知限制）', OWN, 'clash']]);
}

// ===== G. N2：重送的歸屬單位型別要跟首次送件一樣檢查 =====
for (const orig of [OWN, 'mzt-js']) {
  const app = make();
  const id = cid(), f = [upload(app, WHO)];
  submit(app, id, BODY({ cost_unit: orig }), f);
  const fresh = submit(app, cid(), BODY({ cost_unit: [orig] }), [upload(app, WHO)]);
  ok(fresh.ok === false && fresh.error === 'bad_request' && String(fresh.message).includes('費用歸屬單位'), `G 首次送件傳陣列會擋（${orig}）`, fresh);
  for (const [name, v] of [['單元素陣列', [orig]], ['物件', { unit: orig }], ['數字', 1], ['布林', false]]) {
    const b4 = snap(app);
    const r = submit(app, id, BODY({ cost_unit: v }), f);
    ok(r.ok === false && r.error === fresh.error && r.message === fresh.message && r.id === undefined && snap(app) === b4, `G ★重送傳${name}（原單 ${orig}）→ 與首次送件同一個錯誤、不回原單`, r);
  }
  const nul = submit(app, id, BODY({ cost_unit: null }), f);
  ok(orig === OWN ? nul.ok : nul.error === CODE, `G null 照舊當作沒帶（原單 ${orig}）`, nul);
}

// ===== H. 前端：調進原單歸屬的那家店後再問，回應的單位就是自己單位，不能跳「請撤回重送」 =====
{
  const app = make();
  const es = fromDraft(draftOf([newEntry(cid(), BODY({ amount: '111' }))]));
  const files = [upload(app, WHO)];
  const send = (e) => post(app, WHO, 'apvSubmit', batch.payloadOf(e, entryBody(e, { fileCount: 1, withCost: true, own: own(app) }).body, files));
  await runBatch(es, { send: async (e) => { send(e); return { ok: false, error: '請求逾時，請稍後再試' }; }, chosenOf: () => 'mzt-js', filesOf: () => files });
  ok(es[0].status === 'unsure' && forms(app).length === 1, 'H 前置：收下了但回應遺失', es[0]);
  move(app, 'mzt-js', 'sm');
  await runBatch(es, { send: async (e) => send(e), chosenOf: () => '', echoOf: (code) => (code === 'mzt-js' ? '' : code), filesOf: () => files });
  ok(es[0].status === 'sent' && !es[0].msg && forms(app).length === 1, 'H ★調進金山後再問：已送出、沒有警示、沒多一張', es[0]);
}

done();
