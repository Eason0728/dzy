// node test/apv-adv-batch.test.mjs —— 個人代墊「一次送多張」的純邏輯（modules/approvals/adv-batch.js）＋畫面上的歸屬單位字樣
// 送出用真後端（.gs 進 vm＋假試算表）當假 api：「逾時但其實已收下」就是後端真的做完、回應丟掉，所以「重送不多一張」是後端實際行為，不是假設。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, eq, counter, post, rowsOf, upload, tp } from './fixtures/apv-adv-harness.mjs';
import { newEntry, entryBody, classify, runBatch, draftOf, fromDraft, patchDraft, isPending, MAX_ENTRIES, UNSURE_TEXT, warnText } from '../modules/approvals/adv-batch.js';
import { unitLabel, costText, toCsv, CSV_COLUMNS } from '../modules/approvals/lib.js';
import * as remit from '../modules/remit/lib.js';
import * as cards from '../modules/approvals/cards.js';
import * as monthly from '../modules/approvals/monthly.js';

const { ok, done } = counter();
const WHO = 'DZY905';   // 執行長：全部啟用單位都能選
const OWN = 'dzy-hq';
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = { datetime: (x) => String(x), date: () => '2026-12-15' };

function make() {
  const app = freshApp({ v2: '1', people: peopleWith({}, []) });
  app.props.APV_ADV_COST_UNIT_ON = '1';
  return app;
}
let n = 0;
const entry = (o) => newEntry(`batch-cid-${++n}`, Object.assign({ spend_date: '2026-12-10', category: 'supplies', amount: '500', desc: '測試文具' }, o));
const forms = (app) => rowsOf(app, 'apv_forms');
const LOST = { ok: false, error: '請求逾時，請稍後再試' };   // platform/api.js 逾時的回應形狀
const DROP = { ok: false, error: 'Failed to fetch' };

/** plan[i]＝第 i 次呼叫 send 的行為：'ok'｜'lost'（後端收下、回應丟掉）｜'drop'（沒送到）｜回應物件｜'throw' */
function sender(app, entries, plan = [], opts = {}) {
  const log = [];
  const files = new Map(entries.map((e) => [e.client_id, [upload(app, WHO)]]));
  const send = async (e) => {
    const step = plan[log.length] || 'ok';
    const r = entryBody(e, { fileCount: (files.get(e.client_id) || []).length, withCost: true, own: OWN });
    const payload = { client_id: e.client_id, type: 'advance', body: r.body, files: files.get(e.client_id) || [] };
    log.push({ cid: e.client_id, step: typeof step === 'string' ? step : step.error, payload });
    if (step === 'throw') throw new Error('Failed to fetch');
    if (step === 'drop') return DROP;
    if (typeof step === 'object') return step;
    const res = post(app, WHO, 'apvSubmit', payload);
    const out = res.ok ? res : { ok: false, error: res.error, data: { message: res.message } };
    return step === 'lost' ? LOST : out;
  };
  return { send, log, files, chosenOf: (e) => (e.cost_unit && e.cost_unit !== OWN ? e.cost_unit : ''), ...opts };
}
const run = (app, es, plan, extra) => { const s = sender(app, es, plan); return runBatch(es, { send: s.send, chosenOf: s.chosenOf, ...extra }).then((r) => ({ ...r, log: s.log, s })); };

// ===== 1. 一筆的 body =====
{
  const e = entry({ cost_unit: 'mzt-js', amount: '800', desc: '  文具  ' });
  ok(eq(entryBody(e, { fileCount: 1, withCost: true, own: OWN }).body, { category: 'supplies', amount: 800, desc: '文具', spend_date: '2026-12-10', cost_unit: 'mzt-js' }), '1 body 欄位與單筆相同');
  ok(entryBody(entry(), { fileCount: 1, withCost: true, own: OWN }).body.cost_unit === OWN, '1 自己單位：帶自己的代碼');
  ok(!('cost_unit' in entryBody(entry(), { fileCount: 1, withCost: false, own: '' }).body), '1 畫面沒有欄位：不帶 cost_unit 這個鍵');
  ok(/支出日/.test(entryBody(entry({ spend_date: '' }), { fileCount: 1 }).error) && /金額/.test(entryBody(entry({ amount: '1.5' }), { fileCount: 1 }).error)
    && /說明/.test(entryBody(entry({ desc: ' ' }), { fileCount: 1 }).error) && /照片/.test(entryBody(entry(), { fileCount: 0 }).error)
    && /自訂類別/.test(entryBody(entry({ category: '__new' }), { fileCount: 1 }).error), '1 沒填好的各自有原因');
  ok(entryBody(Object.assign(entry(), { status: 'unsure' }), { fileCount: 0, withCost: false }).body.amount === 500, '1 不確定的那筆不要求照片（重新整理後照片不在草稿裡）');
  const c = entryBody(entry({ category: '__new', category_note: ' 外送 費 ' }), { fileCount: 1 }).body;
  ok(c.category === 'other' && c.category_note === '外送 費', '1 自訂類別：other＋名稱');
}

// ===== 2. 回應分類 =====
{
  const T = [
    [{ ok: true, data: { id: 'APV-1' } }, false, 'sent'], [{ ok: true, data: {} }, false, 'unsure'], [{ ok: true, dryrun: true, data: { dryRun: true } }, false, 'dryrun'],
    [{ ok: false, error: 'bad_request' }, false, 'failed'], [{ ok: false, error: 'no_files' }, true, 'failed'], [{ ok: false, error: 'file_invalid' }, false, 'failed'],
    [{ ok: false, error: 'busy' }, false, 'failed'], [{ ok: false, error: 'busy' }, true, 'unsure'], [{ ok: false, error: 'forbidden' }, true, 'unsure'],
    [{ ok: false, error: 'unauthorized' }, false, 'auth'], [{ ok: false, error: '登入已過期', status: 401 }, true, 'auth'],
    [LOST, false, 'unsure'], [DROP, false, 'unsure'], [{ ok: false, error: '伺服器回應格式錯誤' }, false, 'unsure'], [{ ok: false, error: '舊系統回應逾時', status: 504 }, false, 'unsure'], [null, false, 'unsure']
  ];
  const bad = T.filter(([r, was, want]) => classify(r, was) !== want).map((x) => [x[0], x[1], x[2], classify(x[0], x[1])]);
  ok(!bad.length, '2 成功／確定沒送出／登入過期／不確定 分得開', bad);
}

// ===== 3. 全部成功 =====
{
  const app = make();
  const es = [entry({ cost_unit: 'mzt-js' }), entry({ cost_unit: 'mala-gf', amount: '900' }), entry({ amount: '100' })];
  const seen = [];
  const r = await run(app, es, [], { onChange: (e) => seen.push([e.client_id, e.status, !!e.sending]) });
  ok(r.stop === '' && es.every((e) => e.status === 'sent' && /^APV-/.test(e.id)) && forms(app).length === 3, '3 三筆得三張、各有單號', es);
  ok(eq(forms(app).map((f) => JSON.parse(f.body_json).cost_unit || ''), ['mzt-js', 'mala-gf', '']) && forms(app).every((f) => f.unit === OWN), '3 各自的歸屬單位；送件人單位不變');
  ok(eq(seen.map((x) => x.slice(1)), [['unsure', true], ['sent', false], ['unsure', true], ['sent', false], ['unsure', true], ['sent', false]]), '3 依序送（不並行），送出前先標不確定', seen);
  const again = await run(app, es, []);
  ok(again.log.length === 0 && forms(app).length === 3, '3 成功的不重送');
}

// ===== 4. 中間一張欄位／範圍錯 =====
{
  const app = make();
  const es = [entry({ cost_unit: 'mzt-js' }), entry({ cost_unit: 'mzt-wx' }), entry({ cost_unit: 'mala-gf' })];   // mzt-wx 停用
  const r = await run(app, es, []);
  ok(r.stop === '' && eq(es.map((e) => e.status), ['sent', 'failed', 'sent']) && /負責的範圍/.test(es[1].msg) && forms(app).length === 2, '4 中間那張沒送出、寫原因；後面照送', es);
  es[1].cost_unit = 'mzt-lzl';
  const r2 = await run(app, es, []);
  ok(r2.log.length === 1 && r2.log[0].cid === es[1].client_id && es[1].status === 'sent' && forms(app).length === 3, '4 改好重送：只送那一張');
}

// ===== 5. 逾時但其實已收下 =====
{
  const app = make();
  const es = [entry({ cost_unit: 'mzt-js' }), entry()];
  const r = await run(app, es, ['lost']);
  ok(r.stop === '' && es[0].status === 'sent' && r.log.length === 3 && r.log[0].cid === r.log[1].cid && forms(app).length === 2 && es[0].id === forms(app)[0].id, '5 自動用同一個 client_id 再問一次：回同一張單號、不多一張', [r.log.map((x) => x.cid), es]);
}

// ===== 6. 逾時且沒收下 =====
{
  const app = make();
  const es = [entry(), entry()];
  const r = await run(app, es, ['drop']);
  ok(r.stop === '' && es.every((e) => e.status === 'sent') && forms(app).length === 2 && r.log.length === 3, '6 再送一次就成功：一筆一張', r.log);
}

// ===== 7. 斷線停在第 3 張 =====
{
  const app = make();
  const es = [entry(), entry(), entry(), entry()];
  const r = await run(app, es, ['ok', 'ok', 'throw', 'drop']);
  ok(r.stop === 'unsure' && eq(es.map((e) => e.status), ['sent', 'sent', 'unsure', 'new']) && es[2].msg === UNSURE_TEXT && forms(app).length === 2 && r.log.length === 4, '7 兩次都不通：停在第 3 張，第 4 張沒送', es);
  const cid3 = es[2].client_id;
  const r2 = await run(app, es, []);
  ok(r2.stop === '' && r2.log[0].cid === cid3 && es.every((e) => e.status === 'sent') && forms(app).length === 4, '7 網路回來後重送：第 3 張用原本的 client_id', r2.log);
}

// ===== 8. 登入過期、系統忙碌 =====
{
  const app = make();
  const es = [entry(), entry(), entry()];
  const r = await run(app, es, ['ok', { ok: false, error: 'unauthorized' }]);
  ok(r.stop === 'auth' && eq(es.map((e) => e.status), ['sent', 'failed', 'new']) && /登入/.test(es[1].msg), '8 登入過期：那張沒送出、停止後面的', es);
  const b = [entry(), entry()];
  const r2 = await run(app, b, [{ ok: false, error: 'busy' }]);
  ok(r2.stop === '' && eq(b.map((e) => e.status), ['failed', 'sent']) && /忙碌/.test(b[0].msg), '8 系統忙碌：沒送出可重試、下一張照送', b);
}

// ===== 9. 沒記到歸屬單位（舊後端） =====
{
  const app = make();
  const es = [entry({ cost_unit: 'mzt-js' }), entry()];
  const r = await run(app, es, [{ ok: true, data: { id: 'APV-OLD-001' } }]);
  ok(r.stop === 'warn' && es[0].status === 'warn' && es[0].msg === warnText('APV-OLD-001') && es[1].status === 'new' && !isPending(es[0]), '9 回應沒有 cost_unit：警示、停止後面的、那張不重送', es);
}

// ===== 10. 試跑 =====
{
  const app = make();
  const es = [entry(), entry()];
  const r = await run(app, es, [{ ok: true, dryrun: true, data: { dryRun: true } }]);
  ok(r.stop === 'dryrun' && es.every((e) => e.status === 'new') && forms(app).length === 0, '10 試跑：什麼都沒標記');
}

// ===== 11. 重新整理後續送 =====
{
  // 11a：最後一張送出中就重新整理（後端已收下）→ 草稿是「不確定」→ 不帶照片再問也回原單
  const app = make();
  const es = [entry({ cost_unit: 'mzt-js' }), entry({ cost_unit: 'mala-gf' })];
  let saved = null;
  const s = sender(app, es, ['ok', 'lost']);
  let alive = true;
  await runBatch(es, { send: s.send, chosenOf: s.chosenOf, isAlive: () => alive, onChange: (e) => { if (es[1].sending) { saved = JSON.parse(J(draftOf(es))); alive = false; } } });
  const back = fromDraft(saved);
  ok(back.length === 2 && back[0].status === 'sent' && back[1].status === 'unsure' && back[1].client_id === es[1].client_id && !('files' in back[1]) && !/F[0-9A-Z]{8}/.test(J(saved)), '11a 草稿記 client_id 與狀態、不存照片', saved);
  const s2 = sender(app, back, []);
  s2.files.clear();   // 重新整理後沒有照片
  const n0 = forms(app).length;
  await runBatch(back, { send: s2.send, chosenOf: s2.chosenOf });
  ok(back[1].status === 'sent' && forms(app).length === n0 && back[1].id === forms(app)[1].id && s2.log[0].payload.files.length === 0, '11a 重新整理後再問：回原單、不多一張', back);
}
{
  // 11b：後端沒收下 → 回缺收據 → 確定沒送出，請他補照片
  const app = make();
  const es = [Object.assign(entry(), { status: 'unsure' })];
  const back = fromDraft(JSON.parse(J(draftOf(es))));
  const s = sender(app, back, []);
  s.files.clear();
  await runBatch(back, { send: s.send, chosenOf: s.chosenOf });
  ok(back[0].status === 'failed' && /收據/.test(back[0].msg) && forms(app).length === 0, '11b 沒收下：改判沒送出、請補照片', back);
}
{
  ok(fromDraft({ amount: '5' }) === null && fromDraft(null) === null && fromDraft({ batch: [] }) === null, '11c 單筆的草稿不會被當成多張');
  ok(fromDraft({ batch: [{ client_id: 'x-1', status: 'sending' }] })[0].status === 'unsure' && fromDraft({ batch: Array.from({ length: 15 }, (_, i) => ({ client_id: 'x-' + i, status: 'new' })) }).length === MAX_ENTRIES, '11c 不認得的狀態當成不確定；最多 10 筆');
}

// ===== 12. 離開畫面時還在送 =====
{
  const app = make();
  const es = [entry(), entry(), entry()];
  let alive = true, stored = draftOf(es);
  const s = sender(app, es, []);
  const r = await runBatch(es, {
    send: async (e) => { const res = await s.send(e); alive = false; return res; }, chosenOf: s.chosenOf, isAlive: () => alive,
    onChange: (e) => { if (!alive) stored = patchDraft(stored, e); else stored = draftOf(es); }
  });
  ok(r.stop === 'left' && s.log.length === 1 && forms(app).length === 1 && es[1].status === 'new', '12 離開後只送完手上那張，不再往下送', r);
  ok(stored.batch[0].status === 'sent' && stored.batch[0].id === es[0].id && stored.batch[1].status === 'new', '12 結果只改草稿裡那一筆', stored);
  ok(patchDraft(draftOf([entry()]), Object.assign(entry(), { status: 'sent' })).batch.length === 1, '12 client_id 對不到的不動別筆');
  const one = entry();
  ok(patchDraft(draftOf([one]), Object.assign({}, one, { status: 'sent', id: 'APV-9' })) === null, '12 全部送完：草稿可以清掉');
}
{
  // 離開後的「逾時」不自動再送
  const app = make();
  const es = [entry()];
  let alive = true;
  const s = sender(app, es, ['drop']);
  await runBatch(es, { send: async (e) => { const res = await s.send(e); alive = false; return res; }, isAlive: () => alive });
  ok(s.log.length === 1 && es[0].status === 'unsure', '12 離開後逾時：不再自動重送，留「不確定」', s.log);
}

// ===== 13. 畫面字樣：有歸屬單位才多、沒有就逐字不變 =====
{
  const cu = { unit: 'mzt-js', unit_name: '新竹金山', brand_name: '墨竹亭' };
  ok(unitLabel(cu) === '墨竹亭・新竹金山' && costText(cu) === '替 墨竹亭・新竹金山 代墊' && costText(undefined) === '', '13 品牌・單位');
  const base = { id: 'APV-1', type: 'advance', status: 'signing', step: 0, amount: 500, sender: { name: '甲', unit_name: '墨竹亭品牌辦公室' }, body: { spend_date: '2026-12-10', category: 'misc', amount: 500, desc: 'x' }, route: { steps: [] }, can: {}, created_at: 1 };
  const withCu = Object.assign({}, base, { cost_unit: cu });
  const renders = {
    cardHtml: (f) => cards.cardHtml(f, 'mine', esc, fmt), detailHtml: (f) => cards.detailHtml({ form: f, events: [] }, esc, fmt), rowHtml: (f) => cards.rowHtml(f, 'sign', esc, fmt, {}),
    tableRowHtml: (f) => cards.tableRowHtml(f, esc, fmt, {}), panelHtml: (f) => cards.panelHtml(f, { form: f, events: [] }, 'sign', esc, fmt, {})
  };
  for (const [name, fn] of Object.entries(renders)) {
    const a = fn(base), b = fn(withCu);
    ok(b.includes('替 墨竹亭・新竹金山 代墊') && !a.includes('代墊 ') && !a.includes('data-role="cost-unit"') && !a.includes('替 '), `13 ${name}：有歸屬單位才顯示`, a);
  }
  ok(renders.detailHtml(withCu).includes('送件人單位：墨竹亭品牌辦公室') && renders.panelHtml(withCu).includes('墨竹亭品牌辦公室'), '13 送件人單位與歸屬單位都看得到');
  const l = { id: 'ADM-1', month: '2026-12', status: 'signing', step: 0, rev: 1, count: 1, total: 500, total_valid: 500, steps: [], events: [], items: [{ form_id: 'APV-1', date: '2026-12-10', desc: 'x', amount: 500, status: 'signing', need: [], valid: true }] };
  const plain = monthly.monthlyDetailHtml({ list: l }, esc, fmt);
  const mixed = monthly.monthlyDetailHtml({ list: Object.assign({}, l, { items: [Object.assign({ cost_unit: cu }, l.items[0])], by_unit: [Object.assign({ count: 1, total: 500 }, cu)] }) }, esc, fmt);
  ok(!plain.includes('代墊 代墊') && !plain.includes('monthly-by-unit') && !plain.includes('替 '), '13 月底清單：沒人替別單位代墊就不多字');
  ok(mixed.includes('替 墨竹亭・新竹金山 代墊') && mixed.includes('墨竹亭・新竹金山：1 筆，NT$ 500'), '13 月底清單：逐筆標示＋依歸屬單位小計', mixed);
}

// ===== 14. 匯出 CSV：簽核匯出最後一欄固定是費用歸屬單位；匯款清單只有真的有替別單位代墊的列時才多一欄 =====
{
  const row = { id: 'APV-1', rev: 1, type: 'advance', unit_name: '墨竹亭品牌辦公室', amount: 5, category: 'misc' };
  const a = toCsv([Object.assign({ cost_unit_name: '墨竹亭・墨竹亭品牌辦公室' }, row)]).split('\r\n'), b = toCsv([Object.assign({ cost_unit_name: '=墨竹亭・新竹金山' }, row)]).split('\r\n');
  ok(a[0].split(',').length === CSV_COLUMNS.length + 1 && a[0].endsWith(',費用歸屬單位') && a[1].endsWith(',墨竹亭・墨竹亭品牌辦公室'), '14 簽核匯出：費用歸屬單位固定是最後一欄、每列有值', a);
  ok(b[0] === a[0] && b[1].endsWith(",'=墨竹亭・新竹金山"), '14 簽核匯出：歸屬欄照樣做公式字元處理', b);
  const r = { id: 'X', date: 'd', type_name: '個人代墊', unit_name: '新竹金山', unit: 'mzt-js', amount: 5, state: 'pending', self_pay: true };
  const s = Object.assign({ sender_unit: { unit: 'mzt-hq', unit_name: '墨竹亭品牌辦公室', brand_name: '墨竹亭' }, cost_brand_name: '墨竹亭' }, r);
  const c = remit.toCsv([r]).split('\r\n'), d = remit.toCsv([r, s]).split('\r\n');
  ok(c[0].split(',').length === remit.CSV_COLUMNS.length && d[0] === `${c[0]},送件人單位` && d[1] === `${c[1]},` && d[2].endsWith(',墨竹亭・墨竹亭品牌辦公室'), '14 匯款清單匯出：同上', d);
  ok(remit.senderUnitText(s) === '送件人單位：墨竹亭・墨竹亭品牌辦公室（替 墨竹亭・新竹金山 代墊）' && remit.senderUnitText(r) === '', '14 匯款列的字樣');
}

done();
