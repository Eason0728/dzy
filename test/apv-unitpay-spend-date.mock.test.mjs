// node test/apv-unitpay-spend-date.mock.test.mjs —— 單位請款「費用日期」spend_date（2027-01-01）：後端收件、舊單、重送比對、損益推送不變、匯款列
//   真的後端（.gs 載進 vm＋假試算表）。⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, counter, post, decide, upload, rowsOf, formRow } from './fixtures/apv-adv-harness.mjs';

const T = counter();
const ok = T.ok;
const ACCTS = [['DZY928', '測試尾', 'remit', 'dzy-hq', 'fin', 'hs']];
const UNIT_ACCT = { 'mzt-gf': ['DZY909'], 'mzt-hq': ['DZY909'], 'dzy-hq': ['DZY909'], 'mala-gf': ['DZY928'], 'mala-hq': ['DZY928'], ck: ['DZY928'] };
function mk(dup) {
  const app = freshApp({ people: peopleWith({ DZY912: null }, ACCTS), v2: '1', on: '1' });
  app.props.APV_UNITPAY_V2_ON = '1';
  if (dup) app.props.APV_DUP_CHECK_TYPES = dup;
  Object.keys(UNIT_ACCT).forEach((u) => {
    app.now += 1000;
    const r = post(app, 'admin', 'apvAcctSave', { unit: u, emps: UNIT_ACCT[u], expected_updated_at: 0 });
    if (!r.ok) throw new Error('設會計失敗 ' + J(r));
  });
  return app;
}
const body = (extra) => Object.assign({ pay_date: '2026-12-25', category: 'repair', amount: 8600, desc: '測試維修', vendor_name: '範例冷凍行' }, extra || {});
let cid = 0;
const newCid = () => 'spend-cid-' + (++cid) + '-x';
const submit = (app, b, o = {}) => post(app, o.who || 'DZY902', 'apvSubmit', { client_id: o.cid || newCid(), type: 'unitpay', body: b, files: o.files || [upload(app, o.who || 'DZY902')], ...(o.retry ? { retry: true } : {}) });
const bodyOf = (app, id) => JSON.parse(formRow(app, id).body_json);
const has = (o) => Object.prototype.hasOwnProperty.call(o, 'spend_date');

// ── 收件：帶／不帶／格式錯 ──
{
  const app = mk();
  const r = submit(app, body({ spend_date: '2026-12-03' }));
  ok(r.ok && bodyOf(app, r.data.id).spend_date === '2026-12-03', '帶 spend_date：收下並存起來', r);
  ok(post(app, 'DZY902', 'apvGet', { id: r.data.id }).data.form.body.spend_date === '2026-12-03', 'apvGet 帶回費用日期');
  for (const d of ['2030-01-31', '2001-05-05']) ok(submit(app, body({ spend_date: d })).ok, `過去、未來都收：${d}`);
  for (const [name, extra] of [['沒帶', {}], ['空字串', { spend_date: '' }], ['null', { spend_date: null }]]) {
    const x = submit(app, body(extra));
    ok(x.ok && !has(bodyOf(app, x.data.id)), `${name}：照收、單上沒有這項`, x);
  }
  const before = rowsOf(app, 'apv_forms').length;
  for (const d of ['2026-13-01', '2026-02-30', '2026/12/03', '12-03', 'abc', 20261203, ['2026-12-03'], {}]) {
    const x = submit(app, body({ spend_date: d }));
    ok(x.error === 'bad_request' && /spend_date/.test(x.message), `格式錯 ${J(d)} → bad_request`, x);
  }
  ok(rowsOf(app, 'apv_forms').length === before, '格式錯的都沒建單');
}

// ── 退回再送：舊單可補填；新單改日期會存下新的 ──
{
  const app = mk();
  const id = submit(app, body()).data.id;
  const back = () => ok(decide(app, 'DZY903', id, 'reject', '請改').ok, '退回');
  const again = (b) => post(app, 'DZY902', 'apvResubmit', { id, rev: Number(formRow(app, id).rev), step: null, body: b, files: [upload(app, 'DZY902')] });
  back();
  ok(again(body()).ok && !has(bodyOf(app, id)), '舊單退回、舊畫面再送（沒帶）：照收');
  back();
  ok(again(body({ spend_date: '2026-12-08' })).ok && bodyOf(app, id).spend_date === '2026-12-08', '舊單退回、補填費用日期再送');
  back();
  ok(again(body({ spend_date: 'x' })).error === 'bad_request' && bodyOf(app, id).spend_date === '2026-12-08', '再送格式錯：不寫');
}

// ── 重送比對（開關開）：兩邊都有日期才比 ──
{
  const app = mk('unitpay');
  const first = (extra) => { const p = { cid: newCid(), files: [upload(app, 'DZY902')], extra }; p.id = submit(app, body(extra), p).data.id; return p; };
  const resend = (p, extra) => submit(app, body(extra), { cid: p.cid, files: p.files, retry: true });
  const same = (r, p, label) => ok(r.ok && r.data.id === p.id && r.data.compared === true, label, r);
  const a = first({ spend_date: '2026-12-03' });
  same(resend(a, { spend_date: '2026-12-03' }), a, '日期相同 → 回原單');
  const d = resend(a, { spend_date: '2026-12-04' });
  ok(d.error === 'duplicate_mismatch' && d.id === a.id, '只改費用日期 → 擋下（不靜默忽略）', d);
  same(resend(a, {}), a, '原單有日期、舊畫面重送沒帶 → 比對結果與改版前相同（回原單）');
  const b = first({});
  same(resend(b, {}), b, '舊單、沒帶 → 回原單');
  same(resend(b, { spend_date: '2026-12-04' }), b, '舊單、這次帶了日期 → 比對結果與改版前相同（回原單）');
  ok(resend(b, { amount: 1 }).error === 'duplicate_mismatch', '舊單：其他欄位照舊會比');
  ok(rowsOf(app, 'apv_forms').length === 2 && bodyOf(app, a.id).spend_date === '2026-12-03', '沒有多開單、原單沒被改');
  const two = submit(app, body({ spend_date: '2026-12-09' }));
  ok(two.ok && two.data.id !== a.id, '不同 client_id、只有費用日期不同 → 兩張各自成立（同個人代墊）');
}

// ── 損益推送：帶不帶費用日期完全相同（月份照 pay_date） ──
{
  const run = (extra) => {
    const app = mk();
    const id = submit(app, body(extra)).data.id;
    for (let i = 0; i < 3; i++) {
      const f = post(app, 'admin', 'apvGet', { id }).data.form;
      if (f.status !== 'signing') break;
      const who = f.route.steps[f.step].candidates[0].emp;
      decide(app, who, id, 'approve');
    }
    const pending = post(app, 'DZY909', 'apvRemitList', { state: 'pending' }).data.rows.find((x) => x.id === id);
    const m = post(app, 'DZY909', 'apvRemitMark', { id, rev: 1, paid_date: app.sb.apvTodayYmd_(app.now) });
    const claim = app.sb.apvPnlClaim_(Date.now(), 20);
    return { app, id, pending, m, claim };
  };
  const a = run({ spend_date: '2026-10-07' });   // 費用日期故意跟付款日不同月
  const b = run({});
  ok(a.m.ok && b.m.ok && a.claim.length === 1 && b.claim.length === 1, '兩張都簽完、標記、各推一筆', [a.m, b.m, a.claim, b.claim]);
  const strip = (c) => J(c.map((x) => Object.assign({}, x, { form_id: '' })));
  ok(strip(a.claim) === strip(b.claim) && a.claim[0].spend_month === '2026-12', '推送內容完全相同，月份＝希望付款日的月份', [a.claim, b.claim]);
  // ── 匯款列 ──
  ok(a.pending.spend_date === '2026-10-07' && a.pending.date === '2026-12-25' && a.pending.date_label === '希望付款日', '匯款列多回 spend_date，date／date_label 不變', a.pending);
  ok(!has(b.pending) && b.pending.date === '2026-12-25', '舊單的匯款列沒有這個鍵');
  const paid = post(a.app, 'DZY909', 'apvRemitList', { state: 'paid' }).data.rows.find((x) => x.id === a.id);
  ok(paid && paid.spend_date === '2026-10-07', '已匯款列也帶', paid);
}

T.done();
