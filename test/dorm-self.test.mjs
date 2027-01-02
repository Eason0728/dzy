// test/dorm-self.test.mjs —— 住宿同仁自己的宿舍合約（modules/me/dorm-self.js、me/index.js alerts，2027-01-01）
// 跑法：node test/dorm-self.test.mjs 。全部假資料、假 fetch。
import assert from 'node:assert/strict';
import { esc, date, money } from '../platform/fmt.js';
import { __setDryRun } from '../platform/dryrun.js';
import { dormAlerts, mountDormBlock, fetchMine, fetchPdf } from '../modules/me/dorm-self.js';
import * as give from '../modules/dorm/views/handover.js';
import me from '../modules/me/index.js';
import { login, __setTransport } from '../platform/auth.js';

let n = 0;
const at = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error('FAIL: ' + name + '\n  ' + e.stack); process.exitCode = 1; } };
const day = (k) => date(new Date(Date.now() + k * 86400000));
const md = (k) => { const d = day(k); return Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)); };
const C = (over) => Object.assign({ contract_id: 'D-1', room: '二樓四人房 1號床位', rent: 1500, term_start: day(-170), term_end: day(10), indefinite: false, terminated: false, confirmed_at: '', checking: false }, over);
const TEXT = '期滿後繼續承租，改以月為單位，租金與條件不變。之後要退租，請提前一個月通知。確定要續租嗎？';
const ok = (...contracts) => ({ ok: true, data: { enabled: true, contracts, confirm: { ver: 'v1', text: TEXT } } });
const DOWN = { ok: false, error: '宿舍資料暫時讀不到，請稍後再試', data: { code: 'DORM_UNAVAILABLE' } };
const MAYBE = { ok: false, error: DOWN.error, data: { code: 'DORM_UNAVAILABLE', maybe: true } };

function mk(reply, uid = 'u9' + Math.random()) {
  const log = { toasts: [], asked: [], refreshed: 0, reads: 0 };
  const replies = Array.isArray(reply) ? reply.slice() : null;
  const ctx = { user: { id: uid }, fmt: { esc, date, money }, params: {}, can: () => false, refreshBadges: () => { log.refreshed++; },
    api: { call: async (m, a) => { if (a !== 'dormMine') return { ok: true, data: { status: 'active' } }; log.reads++; return replies ? (replies.length > 1 ? replies.shift() : replies[0]) : reply; } },
    ui: { toast: (t, k) => log.toasts.push([k, t]), loading: () => {}, confirm: async (t) => { log.asked.push(t); return ctx.answer; } }, answer: true };
  return { ctx, log };
}
async function block(ctx) {
  const on = [];
  const slot = { innerHTML: '', get firstChild() { return this.innerHTML || null; }, addEventListener: (t, f) => on.push(f), scrollIntoView() { slot.scrolled = true; } };
  await mountDormBlock(slot, ctx, () => true);
  const btn = { disabled: false, getAttribute: () => 'D-1' };
  return { slot, btn, state: () => (/data-state="(\w+)"/.exec(slot.innerHTML) || [])[1] || '', click: () => on[0]({ target: { closest: (q) => (q.includes('dorm-renew') ? btn : null) } }), reload: () => on[0]({ target: { closest: (q) => (q.includes('dorm-reload') ? {} : null) } }), settle: () => new Promise((r) => setTimeout(r, 20)) };
}

await at('提醒文字與等級：到期、已過期、月租、終止；已確認與 30 天外不列', async () => {
  const text = async (c) => (await dormAlerts(mk(ok(C(c))).ctx)).map((r) => [r.level, r.text]);
  assert.deepEqual(await text({}), [['warn', `你的宿舍合約 ${md(10)} 到期，請確認是否續租`]]);
  assert.deepEqual(await text({ term_end: day(30) }), [['warn', `你的宿舍合約 ${md(30)} 到期，請確認是否續租`]]);
  assert.deepEqual(await text({ term_end: day(-1) }), [['warn', `你的宿舍合約 ${md(-1)} 已到期，請確認是否續租`]]);
  assert.deepEqual(await text({ term_end: day(31) }), []);
  assert.deepEqual(await text({ indefinite: true, term_end: day(-90) }), [['warn', '你的宿舍合約已轉為月租，請確認續租']]);
  for (const c of [{}, { indefinite: true }]) assert.deepEqual(await text({ ...c, confirmed_at: '2027-01-02 10:00:00' }), [], '已確認不列');
  for (const c of [{}, { indefinite: true }]) assert.deepEqual(await text({ ...c, checking: true }), [], '核對中不再要求確認');
  for (const c of [{}, { indefinite: true }, { confirmed_at: '2027-01-02 10:00:00' }]) assert.deepEqual(await text({ ...c, terminated: true }), [['warn', '你的宿舍合約已標記終止，搬走時請配合點交']]);
  const [r] = await dormAlerts(mk(ok(C())).ctx);
  assert.deepEqual([r.view, r.params, r.keep], ['profile', { dorm: 1 }, true]);
});

await at('沒開、舊後端、沒有合約 → 首頁與我的資料都沒有宿舍字樣', async () => {
  for (const r of [{ ok: true, data: { enabled: false } }, { ok: false, error: '不支援的操作' }, ok(), { ok: false, error: '請求逾時，請稍後再試' }, null, DOWN]) {
    assert.deepEqual(await dormAlerts(mk(r).ctx), [], JSON.stringify(r));
    assert.equal((await block(mk(r).ctx)).slot.innerHTML, '', JSON.stringify(r));
  }
});

await at('讀取失敗不當成沒有：後端說他有，或這次開頁讀到過 → 講「暫時讀不到」；換帳號不沿用', async () => {
  assert.deepEqual((await dormAlerts(mk(MAYBE).ctx)).map((r) => r.text), ['你的宿舍合約暫時讀不到，請稍後再看']);
  assert.equal((await fetchMine(mk(DOWN).ctx)).state, 'fail', '可辨識，不是 ok 空清單');
  await dormAlerts(mk(ok(C()), 'uA').ctx);
  const b = await block(mk(DOWN, 'uA').ctx);
  assert.equal(b.state(), 'fail'); assert.ok(b.slot.innerHTML.includes('暫時讀不到'));
  assert.deepEqual(await dormAlerts(mk(DOWN, 'uB').ctx), []);
});

await at('me.alerts()：宿舍列與帳號狀態並列；系統帳號（沒有個人資料）也收得到', async () => {
  const { ctx } = mk(ok(C({ indefinite: true })));
  assert.deepEqual((await me.alerts(ctx)).map((r) => r.text), ['你的宿舍合約已轉為月租，請確認續租']);
  const base = ctx.api.call;
  ctx.api.call = async (m, a) => (a === 'myProfile' ? { ok: true, data: { none: true } } : base(m, a));
  assert.equal((await me.alerts(ctx)).length, 1);
});

await at('我的宿舍合約：內容、按鈕出現的時機', async () => {
  const b = await block(mk(ok(C())).ctx);
  for (const t of ['我的宿舍合約', '二樓四人房 1號床位', '1,500 元', day(10), '確認續租（月租）', '不續住請盡快告知人資']) assert.ok(b.slot.innerHTML.includes(t), t);
  const has = async (c) => (await block(mk(ok(C(c))).ctx)).slot.innerHTML.includes('data-role="dorm-renew"');
  assert.deepEqual([await has({ indefinite: true }), await has({ term_end: day(31) }), await has({ terminated: true }), await has({ confirmed_at: '2027-01-02 10:00:00' })], [true, false, false, false]);
  assert.ok((await block(mk(ok(C({ confirmed_at: '2027-01-02 10:00:00' }))).ctx)).slot.innerHTML.includes('已確認續租 2027-01-02'));
  const x = mk(ok(C({ room: '<img src=x>' }))); x.ctx.params.dorm = '1';
  const y = await block(x.ctx);
  assert.ok(!y.slot.innerHTML.includes('<img')); assert.equal(y.slot.scrolled, true, '從首頁提醒點進來捲到這一塊');
});

await at('宿舍慢、不回應、丟錯：「我的資料」原有提醒照時出現，宿舍那列不列', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rejected = { ok: true, data: { status: 'rejected', reject_reason: '電話' } };
  const pend = { ok: true, data: { people: [1, 2], applies: [1] } };
  for (const [name, dormMine] of [['慢 5.3 秒', async () => { await wait(5300); return ok(C()); }], ['永不回應', () => new Promise(() => {})], ['丟錯', async () => { throw new Error('boom'); }], ['同步丟錯', () => { throw new Error('boom'); }]]) {
    const { ctx, log } = mk(null, 'slow-' + name);
    ctx.can = (p) => p === 'platform.review';
    ctx.api.call = (m, a) => (a === 'dormMine' ? dormMine() : wait(300).then(() => (a === 'myProfile' ? rejected : a === 'unitPending' ? pend : { ok: false })));
    const t0 = Date.now();
    const rows = (await me.alerts(ctx)).map((r) => r.text);
    const ms = Date.now() - t0;
    assert.deepEqual(rows, ['有 2 位同仁等你審核', '有 1 位新進同仁申請等你審核', '資料被退回：電話'], name);
    assert.ok(ms < 900, `${name}：花了 ${ms} 毫秒（原有讀取本身 600）`);
    if (name.startsWith('慢')) { await wait(5300); assert.equal(log.refreshed, 0, '超過 4 秒才回來：這次不列、不重畫'); }
  }
});

await at('宿舍只晚一點：先出原有提醒，回來後請殼重畫一次、直接用那份結果；沒有合約的人不重畫', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const [reply, want] of [[ok(C({ indefinite: true })), 1], [ok(), 0], [{ ok: true, data: { enabled: false } }, 0]]) {
    const { ctx, log } = mk(null, 'late-' + want + Math.random());
    ctx.api.call = async (m, a) => { if (a !== 'dormMine') return { ok: true, data: { status: 'active' } }; log.reads++; await wait(80); return reply; };
    assert.deepEqual(await me.alerts(ctx), []);
    await wait(150);
    assert.equal(log.refreshed, want);
    if (want) assert.deepEqual((await me.alerts(ctx)).map((r) => r.text), ['你的宿舍合約已轉為月租，請確認續租']);
    assert.equal(log.reads, 1, '重畫那次不再讀一次');
  }
});

await at('同一批回應（併批）：宿舍列跟其他提醒一起出現，不用重畫', async () => {
  const { ctx, log } = mk(null);
  let go; const gate = new Promise((r) => { go = r; });
  ctx.api.call = async (m, a) => { await gate; return a === 'dormMine' ? ok(C({ indefinite: true })) : { ok: true, data: { status: 'pending' } }; };
  const p = me.alerts(ctx); setTimeout(go, 20);
  assert.deepEqual((await p).map((r) => r.text), ['你的宿舍合約已轉為月租，請確認續租', '資料已送出，等後台確認']);
  assert.equal(log.refreshed, 0);
});

const sent = [];
let answer;
globalThis.fetch = async (url, o) => { sent.push([url, JSON.parse(o.body)]); return answer(); };
const json0 = (j) => async () => ({ status: 200, json: async () => j });
await at('(e) 首頁較早開始的讀取晚到：不蓋較新的結果（有更新的讀取、送出了確認、換帳號）', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const slow = (reply, ms) => { const x = mk(null, 'race'); const base = x.ctx.api.call; x.ctx.api.call = async (m, a) => (a === 'dormMine' ? (x.log.reads++, await wait(ms), reply) : base(m, a)); return x; };
  const due = ok(C({ indefinite: true })), none = ok(C({ checking: true }));
  // 一、較新的讀取（已送出，沒有提醒）先回來
  let old = slow(due, 120), fresh = slow(none, 10);
  assert.deepEqual(await me.alerts(old.ctx), []);
  await me.alerts(fresh.ctx);
  await wait(200);
  assert.deepEqual([old.log.refreshed, fresh.log.refreshed], [0, 0], '舊的晚到不重畫');
  const next = mk(none, 'race');
  assert.deepEqual([await me.alerts(next.ctx), next.log.reads], [[], 1], '之後的讀取也不會拿到舊的那份');
  // 二、舊讀取還沒回來時送出確認
  old = slow(due, 150);
  await me.alerts(old.ctx);
  const b = await block(mk([ok(C()), ok(C({ checking: true }))]).ctx);
  answer = json0({ ok: false, code: 'UNKNOWN', error: '核對中' });
  b.click(); await wait(250);
  assert.equal(old.log.refreshed, 0, '送出確認之後，先前的讀取作廢');
  // 三、換帳號
  old = slow(due, 80);
  await me.alerts(old.ctx);
  __setTransport(async () => ({ ok: true, data: { token: 'tok-b', user: { id: 'u900', name: '乙', role: 'staff', node: '' }, perms: [] } }));
  await login('b', 'x');
  await wait(150);
  assert.equal(old.log.refreshed, 0, '換帳號後，前一位的結果作廢');
  // 四、兩輪重疊、較新的先回來：較早那輪結束時給的是較新的內容，不會把提醒弄丟
  const gate = slow(none, 5); const base = gate.ctx.api.call;
  gate.ctx.api.call = async (m, a) => { if (a === 'myProfile') await wait(100); return base(m, a); };
  const p1 = me.alerts(gate.ctx);
  assert.equal((await me.alerts(slow(due, 0).ctx)).length, 1);
  assert.equal((await p1).length, 1);
  sent.length = 0;
});

const json = (j) => async () => ({ status: 200, json: async () => j });
const done = C({ confirmed_at: '2027-01-02 10:00:00' });

await at('確認：問的是後端給的全文；取消不送；成功顯示日期、重算提醒；連點只送一次', async () => {
  const { ctx, log } = mk(ok(C()));
  ctx.answer = false;
  const b = await block(ctx);
  b.click(); await b.settle();
  assert.deepEqual([log.asked, sent.length, b.btn.disabled], [[TEXT], 0, false]);
  ctx.answer = true;
  answer = async () => { await new Promise((r) => setTimeout(r, 10)); return json({ ok: true, data: { contract: done } })(); };
  b.click(); b.click(); assert.equal(b.btn.disabled, true, '送出中鎖住');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(sent.length, 1);
  assert.ok(/\/platform\/svc\/dorm-renew$/.test(sent[0][0]));
  assert.deepEqual([sent[0][1].contract_id, sent[0][1].text_ver, Object.keys(sent[0][1]).sort()], ['D-1', 'v1', ['contract_id', 'text_ver', 'token']]);
  assert.ok(b.slot.innerHTML.includes('已確認續租 2027-01-02') && !b.slot.innerHTML.includes('data-role="dorm-renew"'));
  assert.deepEqual([log.toasts, log.refreshed, log.reads], [[['ok', '已確認續租']], 1, 1]);
});

await at('結果不明（斷線、非 JSON、沒有代號的錯）：只送一次、重讀狀態', async () => {
  for (const a of [async () => { throw new TypeError('x'); }, async () => ({ status: 502, json: async () => { throw new Error('html'); } }), json({ ok: false, error: 'INTERNAL' }), json({ ok: false, code: 'UNKNOWN', error: '已收到' })]) {
    sent.length = 0; answer = a;
    const w = mk([ok(C()), ok(C({ checking: true }))]); let b = await block(w.ctx); b.click(); await b.settle();
    assert.deepEqual([sent.length, w.log.reads, w.log.toasts, b.state(), w.log.refreshed], [1, 2, [], 'checking', 1], '已送出、核對中：不跳成功');
    assert.ok(b.slot.innerHTML.includes('已送出，系統核對中') && !/已確認續租|data-role="dorm-renew"/.test(b.slot.innerHTML), '不寫已確認、按鈕收起');
    const v0 = mk([ok(C({ checking: true })), ok(done)]); b = await block(v0.ctx); assert.ok(b.slot.innerHTML.includes('data-role="dorm-reload"')); b.reload(); await b.settle();
    assert.deepEqual([b.state(), v0.log.reads], ['confirmed', 2], '按重新整理：核對完就顯示已確認');
    const k = mk([ok(C()), ok(done)]); b = await block(k.ctx); sent.length = 0; b.click(); await b.settle();
    assert.deepEqual([k.log.toasts, b.state()], [[['ok', '已確認續租']], 'confirmed'], '重讀時已核對完');
    const v = mk([ok(C()), ok(C())]); b = await block(v.ctx); b.click(); await b.settle();
    assert.deepEqual([sent.length, v.log.toasts[0][0], b.state()], [2, 'warn', 'due'], '其實沒寫入：請他再按，不自動重送');
    const z = mk([ok(C()), DOWN]); b = await block(z.ctx); b.click(); await b.settle();
    assert.ok(b.slot.innerHTML.includes('不確定剛才有沒有送出') && !b.slot.innerHTML.includes('data-role="dorm-renew"'), '重讀也失敗：不給再按');
  }
});

await at('後端明確拒絕：顯示原因、重讀、不重送；試跑模式不送', async () => {
  sent.length = 0; answer = json({ ok: false, code: 'IN_PROGRESS', error: '處理中，請稍候幾秒再看' });
  const q = mk([ok(C()), ok(C({ checking: true }))]); const qb = await block(q.ctx); qb.click(); await qb.settle();
  assert.deepEqual([sent.length, q.log.toasts, qb.state()], [1, [], 'checking'], '另一個分頁正在處理：看到核對中');
  sent.length = 0; answer = json({ ok: false, code: 'TERMINATED', error: '這份合約已標記終止' });
  const w = mk([ok(C()), ok(C({ terminated: true }))]); let b = await block(w.ctx); b.click(); await b.settle();
  assert.deepEqual([sent.length, w.log.toasts, b.state()], [1, [['danger', '這份合約已標記終止']], 'terminated']);
  __setDryRun(true);
  const v = mk(ok(C())); b = await block(v.ctx); b.click(); await b.settle();
  assert.equal(sent.length, 1, '試跑不送'); assert.equal(b.btn.disabled, false);
  __setDryRun(null);
});

await at('看合約全文：每種狀態的卡片都有按鈕；成功拿到同樣的位元組，只送 token 與合約編號', async () => {
  for (const c of [{}, { term_end: day(99) }, { indefinite: true }, { terminated: true }, { checking: true }, { confirmed_at: '2027-01-02 10:00:00' }]) {
    const h = (await block(mk(ok(C(c))).ctx)).slot.innerHTML;
    assert.ok(/data-role="dorm-pdf" data-id="D-1">看合約全文</.test(h), JSON.stringify(c));
  }
  const pdf = Buffer.from('%PDF-1.4\nfake');
  let req;
  const r = await fetchPdf('D-1', give, async (url, o) => { req = [url, o]; return { json: async () => ({ ok: true, data: { name: '宿舍合約_D-1.pdf', pdf_b64: pdf.toString('base64') } }) }; });
  assert.ok(Buffer.from(await r.blob.arrayBuffer()).equals(pdf));
  assert.deepEqual([r.ok, r.name, r.blob.type], [true, '宿舍合約_D-1.pdf', 'application/pdf']);
  assert.match(req[0], /\/platform\/svc\/dorm-pdf$/);
  assert.deepEqual([Object.keys(JSON.parse(req[1].body)).sort(), req[1].cache], [['contract_id', 'token'], 'no-store']);
});

await at('看合約全文失敗：有代碼的照後端說明；舊後端、斷線、不是 JSON、不是 PDF 都講暫時讀不到，不說沒有合約', async () => {
  const get = async (j) => { const r = await fetchPdf('D-1', give, async () => ({ json: async () => { if (j instanceof Error) throw j; return j; } })); assert.equal(r.ok, false); assert.ok(!r.blob && !/沒有合約/.test(r.error)); return r.error; };
  assert.equal(await get({ ok: false, code: 'NOT_YET', error: '這份合約剛簽好，檔案還在整理，明天早上之後可以看' }), '這份合約剛簽好，檔案還在整理，明天早上之後可以看');
  const down = '合約全文暫時讀不到，請稍後再試。';
  for (const j of [{ ok: false, error: 'NOT_FOUND' }, { ok: false, error: 'RATE_LIMIT' }, { ok: false, code: 'BUSY' }, new Error('html'), null, { ok: true }, { ok: true, data: { pdf_b64: '' } }, { ok: true, data: { pdf_b64: Buffer.from('<html>').toString('base64') } }, { ok: true, data: { pdf_b64: '*' } }]) assert.equal(await get(j), down, String(JSON.stringify(j)));
  const r = await fetchPdf('D-1', give, async () => { throw new TypeError('Load failed'); });
  assert.deepEqual(r, { ok: false, error: down });
});

if (!process.exitCode) console.log('全部通過，共 ' + n + ' 項');
