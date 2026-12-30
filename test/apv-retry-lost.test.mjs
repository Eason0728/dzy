// node test/apv-retry-lost.test.mjs —— 逾時（後端其實收下了）後再送一次，不能讓同仁以為改過的東西送出去了（後端開關 APV_DUP_CHECK_TYPES 沒開＝線上現況）
// A：重附另一張照片再送 → 要講明照片沒送出、原單是舊照片。B：單位請款登出重登填另一筆 → 又逾時 → 鎖住畫面重送，不能顯示「已送出」。
// 真前端（submit.js 的 mountSubmit，跑在迷你 DOM 上）＋真後端（.gs 進 vm＋假試算表）。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import crypto from 'node:crypto';
import { freshApp, peopleWith, J, counter, post, rowsOf } from './fixtures/apv-adv-harness.mjs';
import { El, parse } from './eng-minidom.mjs';

// ── 迷你 DOM 補上送單頁用到的部分（同 apv-adv-single-unsure.test.mjs）─────
const proto = El.prototype;
const def = (k, d) => Object.defineProperty(proto, k, Object.assign({ configurable: true }, d));
const adopt = (parent, nodes, at) => { nodes.forEach((n) => { n.parent = parent; }); parent.children.splice(at === undefined ? parent.children.length : at, 0, ...nodes); };
def('innerHTML', { get() { return ''; }, set(html) { const r = parse(String(html)); this.children = []; this.text = r.text; adopt(this, r.children); } });
def('value', {
  get() {
    if (this.tag === 'select') {
      const o = this.querySelectorAll('option');
      const s = o.find((x) => x.hasAttribute('selected')) || o[0];
      return s ? s.getAttribute('value') : '';
    }
    if (this.attrs.has('value')) return this.attrs.get('value');
    return this.tag === 'textarea' ? this.text : '';
  },
  set(v) {
    if (this.tag === 'select') this.querySelectorAll('option').forEach((o) => { if (o.getAttribute('value') === String(v)) o.setAttribute('selected', ''); else o.removeAttribute('selected'); });
    else this.attrs.set('value', String(v));
  }
});
def('type', { get() { return this.getAttribute('type') || ''; } });
def('style', { get() { return this._style || (this._style = {}); } });   // 差旅表單會改顏色
def('outerHTML', { get() { return ''; }, set(html) { const r = parse(String(html)); adopt(this.parent, r.children, this.parent.children.indexOf(this)); this.remove(); } });
def('checked', { get() { return this.hasAttribute('checked'); } });
def('disabled', { get() { return this.hasAttribute('disabled'); }, set(b) { if (b) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); } });
['querySelectorAll', 'closest'].forEach((k) => { const f = proto[k]; proto[k] = function (sel) { return f.call(this, String(sel).replace(/#([\w-]+)/g, '[id="$1"]')); }; });
proto.insertAdjacentHTML = function (where, html) {
  const r = parse(String(html));
  if (where === 'beforeend') adopt(this, r.children);
  else if (where === 'beforebegin') adopt(this.parent, r.children, this.parent.children.indexOf(this));
  else throw new Error('不支援 ' + where);
};
proto.addEventListener = function (t, f) { (this.on || (this.on = {}))[t] = f; };
proto.removeEventListener = function (t) { if (this.on) delete this.on[t]; };
proto.fire = function (t) { for (let n = this; n; n = n.parent) if (n.on && n.on[t]) n.on[t]({ target: this }); };
proto.click = function () { if (!this.disabled) this.fire('click'); };

const canvas = { getContext: () => ({ drawImage() {} }), toBlob: (cb) => cb({ size: 10 }) };
globalThis.document = { createElement: (t) => (t === 'canvas' ? canvas : new El(t)), getElementById: () => ({}) };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), get length() { return mem.size; }, key: (i) => Array.from(mem.keys())[i] };
globalThis.createImageBitmap = async () => ({ width: 100, height: 100 });
globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/jpeg;base64,AAAA'; queueMicrotask(() => this.onload()); } };

const { mountSubmit } = await import('../modules/approvals/views/submit.js');
const { esc, date } = await import('../platform/fmt.js');
const { purgeLogoutDrafts } = await import('../platform/auth.js');
const fmt = { datetime: (t) => String(t), esc, date };
const { ok, done } = counter();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => sleep(25);
/** 假照片檔：上傳前會看檔頭（photo.js），要有 size 與 slice */
const fakeShot = () => ({ name: 'r.jpg', size: 3, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(3) }) });   // 立刻回應：真的 Blob 讀取慢一點就會超過每步等的時間
const TIMEOUT = { ok: false, error: '請求逾時，請稍後再試' };
const UID = 'u-lost';

/** 一個「瀏覽器」。plan 每一項對應一次 apvSubmit：'ok'｜'lost'（後端收下、回應丟掉）｜'drop'（沒到後端）｜'hold'（回應卡住，w.held.shift()() 放行）｜直接給回應物件 */
function world(opts = {}) {
  mem.clear();
  const app = freshApp({ v2: '1', travel: '1', people: peopleWith({}, []) });
  if (opts.on !== undefined) app.props.APV_DUP_CHECK_TYPES = opts.on;
  app.now = Date.now();   // 差旅表單用瀏覽器的今天，後端跟著用真的現在
  const who = opts.who || 'DZY902';
  const w = { app, who, plan: [], sent: [], got: [], toasts: [], navs: [], confirms: [], dialogs: [], answers: [], held: [], pads: 0, sameSha: null };
  w.forms = () => rowsOf(app, 'apv_forms');
  let n = 0;
  globalThis.fetch = async (url, init) => ({ json: async () => {
    if (!/apv-file-put$/.test(url)) return { ok: false };
    const kind = JSON.parse(init.body).kind;
    const sha = crypto.createHash('sha256').update(w.sameSha || `shot-${++n}`).digest('hex');
    const r = app.sb.apvFileRegister_(who, { kind, bytes: 1000, sha256: sha });
    app.sb.apvFileCommit_(r.id);
    return { ok: true, data: { id: r.id, bytes: 1 } };
  } });
  const shape = (r) => { if (r.ok) return r; const rest = Object.assign({}, r); delete rest.ok; delete rest.error; return { ok: false, error: r.error, data: rest }; };
  w.api = async (_m, action, payload) => {
    const p = JSON.parse(J(payload || {}));
    if (action !== 'apvSubmit') return shape(post(app, who, action, p));
    w.sent.push(p);
    const step = w.plan.shift() || 'ok';
    const real = () => { const r = shape(post(app, who, action, p)); w.got.push(r); return r; };
    if (typeof step === 'object') return step;
    if (step === 'drop') return TIMEOUT;
    if (step === 'hold') return new Promise((resolve) => w.held.push(() => resolve(real())));
    if (step === 'holdlost') return new Promise((resolve) => w.held.push(() => { real(); resolve(TIMEOUT); }));
    const r = real();
    return step === 'lost' ? TIMEOUT : r;
  };
  return w;
}
async function open(w, type) {
  const el = new El('div');
  const ctx = {
    fmt, user: { id: UID }, params: {}, nav: (v) => w.navs.push(v), api: { call: w.api },
    ui: {
      loading: () => {}, toast: (t) => w.toasts.push(t),
      signaturePad: () => { w.pads++; let empty = false; return { isEmpty: () => empty, toDataURL: () => 'data:image/png;base64,AAAA', clear: () => { empty = true; } }; },
      confirm: async (m) => { w.confirms.push(m); return true; },
      dialog: async (o) => {
        w.dialogs.push({ title: o.title, text: o.body.textContent, actions: (o.actions || []).map((a) => a.label), primary: (o.actions || []).filter((a) => a.variant === 'primary').map((a) => a.label) });
        return w.answers.length ? w.answers.shift() : 'ok';
      }
    }
  };
  const stop = mountSubmit(el, ctx);
  await tick();
  const q = (s) => el.querySelector(s);
  const all = (s) => el.querySelectorAll(s);
  const p = {
    el, q, all, stop,
    set(sel, v) { const x = q(sel); x.value = v; x.fire('input'); },
    async choose(sel) { const x = q(sel); x.parent.parent.querySelectorAll('input').forEach((i) => i.removeAttribute('checked')); x.attrs.set('checked', ''); x.fire('change'); await tick(); },
    async photo(sel = '[data-role="photo-file"]') { const x = q(sel); x.files = [fakeShot()]; x.value = ''; x.fire('change'); await tick(); },
    async click(sel) { q(sel).click(); await tick(); },
    async tab(t) { await p.click(`[data-type="${t}"]`); await tick(); },
    async send() { await p.click('[data-act="send"]'); await tick(); },
    text: () => el.textContent,
    note: () => q('[data-role="draft-note"]').textContent,
    msg: () => q('[data-role="send-msg"]').textContent,
    async reload(t) { await sleep(450); stop(); return open(w, t); }
  };
  if (type && type !== 'advance') {
    if (type === 'travel') await sleep(60);   // 分頁要等後端告知開關
    await p.tab(type);
  }
  return p;
}
const marker = (type) => { const v = mem.get(`dzy.u.${UID}.apv_unsure_${type}`); return v ? JSON.parse(v) : null; };
const draft = (type) => { const v = mem.get(`dzy.u.${UID}.apv_draft_${type}`); return v ? JSON.parse(v) : null; };
const lastDialog = (w) => w.dialogs[w.dialogs.length - 1];
const sentOk = (w) => w.toasts.filter((t) => /^已送出/.test(t));

async function fillUnit(p, amount = '8600') {
  p.set('#f-amount', amount); p.set('#f-pdate', '2026-12-25'); p.set('#f-vname', '範例冷凍行'); p.set('#f-desc', '測試維修'); await p.photo();
}
async function fillAdv(p, amount = '500') { p.set('#f-amount', amount); p.set('#f-date', '2026-12-10'); p.set('#f-desc', '測試清潔用品'); await p.photo(); }
function fillLeave(p, reason = '測試原因') { p.set('#f-eff', '2026-12-31'); p.set('#f-reason', reason); }
async function fillTravel(p, w, paid = '120') {
  p.set('[data-f="desc"]', '測試出差');   // 日期用表單預設的今天
  await p.click('[data-act="add-park"]');
  p.set('[data-f="paid"]', paid);
  await p.photo('[data-role="tv-item"] [data-role="photo-file"]');
  await sleep(700);   // 等試算
}

const FILL = { unitpay: (p) => fillUnit(p), personnel: (p) => fillLeave(p), travel: fillTravel };
function trips(w) {
  const iso = new Date(w.app.now - 60000).toISOString();
  w.app.sb.apvTravelSnapPut_(w.who, [date(new Date())].map((d) => ({ date: d, state: 'none', fetched_at: iso, fresh_at: iso, rows: [] })));
}
async function start(type, o = {}) {
  const w = world(o);
  trips(w);
  const p = await open(w, type);
  return { w, p };
}
async function lost(type, o = {}, plan = 'lost') {
  const { w, p } = await start(type, o);
  await FILL[type](p, w);
  await sleep(450);
  w.plan = [plan];
  await p.send();
  return { w, p };
}

const HR = 'DZY911';
const ITEM_PHOTO = '[data-role="tv-item"] [data-role="photo-file"]';
const newReceipt = async (p) => { await p.photo(ITEM_PHOTO); await sleep(700); };
const photoWarns = (w) => w.dialogs.filter((d) => d.title === '照片沒有送出');
const photoAsks = (w) => w.dialogs.filter((d) => d.title === '請確認原單的照片');
const HOW = '還沒有人簽過可以撤回重送，已經有人簽過請簽核人退回。';
const NEW_ONE = '我查過了，這是新的一筆';
const OTHER = `如果這次是另一筆，不要撤回原單，回送單頁點同一種單，按「${NEW_ONE}」再填。`;
const CLEARED = '這次填的內容會清掉，要重填。';
/** 分不出原單收到哪一次時的開頭：「可能」沒送出，不斷定、也不讓人以為送到了 */
const MAYBE = (id) => `畫面上這份可能沒有送出。系統分不出原單 ${id} 收到的是哪一次的內容。`;
/** 內容分不出來時，畫面任何一處都不可以斷定「沒有送出」（「可能沒有送出」、「上次不確定有沒有送出」不算） */
const denies = (w, p) => [p.msg(), p.q('[data-role="adv-entry"]') ? p.q('[data-role="adv-entry"]').textContent : '', ...w.toasts, ...w.dialogs.map((d) => `${d.title} ${d.text}`)].filter((t) => /(?<![有能])沒有送出|未送出|(?<![有能])沒送出/.test(t));
const storedFiles = (w, i = 0) => JSON.parse((rowsOf(w.app, 'apv_revisions')[i] || {}).files_json || '[]');
/** 照片沒送出的提醒：三件事都要講到；不能同時出現一般的「已送出」 */
function warned(w, tag) {
  const id = w.forms()[0].id;
  const d = photoWarns(w);
  ok(d.length === 1 && !photoAsks(w).length && d[0].text === `上次那筆已經收到（單號 ${id}）。這次重新附的照片沒有送出，原單上是上次的照片。${OTHER}同一筆要換照片才到那張單處理：${HOW}${CLEARED}`, `★${tag}：講明已收到、照片沒送出、原單是舊照片、怎麼換、另一筆怎麼開`, [d, w.toasts]);
  ok(!sentOk(w).length, `★${tag}：沒有一般的「已送出」`, w.toasts);
  ok(w.forms().length === 1, `${tag}：沒有多開一張`, w.forms().length);
}
/** 分不出原單上是哪一次的照片：請他確認，不斷定沒送出 */
function asked(w, tag) {
  const id = w.forms()[0].id;
  const d = photoAsks(w);
  ok(d.length === 1 && !photoWarns(w).length && d[0].text === `上次那筆已經收到（單號 ${id}）。系統分不出原單上是哪一次附的照片，請到那張單確認。${OTHER}同一筆而照片不對的話：${HOW}${CLEARED}`,`★${tag}：請他到原單確認照片、不斷定沒送出`, [w.dialogs, w.toasts]);
  ok(!sentOk(w).length && w.forms().length === 1, `${tag}：沒有一般的「已送出」、沒有多開一張`, [w.toasts, w.forms().length]);
}
async function relogin(w, p, type) { purgeLogoutDrafts(localStorage, UID); p.stop(); return open(w, type); }
/** 單位請款：逾時 → 登出重登 → 重填（amount）→ 回傳畫面 */
async function refill(amount, o = {}) {
  let { w, p } = await lost('unitpay', o);
  p = await relogin(w, p, 'unitpay');
  await fillUnit(p, amount);
  await sleep(450);
  return { w, p };
}

/** 每一段各自跑：中途丟例外（例如舊程式沒有那顆按鈕）記一條失敗、繼續跑後面的 */
async function scenario(fn) {
  try { await fn(); } catch (e) { ok(false, '這一段中途丟例外，後面的檢查沒跑', String((e && e.stack) || e).slice(0, 300)); }
}

// ===== A：重附照片再送 =====
await scenario(async () => {
  let { w, p } = await lost('travel');
  const first = w.sent[0].body.items[0].file;
  p = await p.reload('travel');
  await newReceipt(p);
  await p.send();
  ok(w.sent[1].body.items[0].file !== first && J(storedFiles(w)) === J([first]), 'A・差旅：原單收的是第一張收據', [storedFiles(w), first]);
  warned(w, 'A・差旅重新整理換收據');
  ok(w.navs[w.navs.length - 1] === 'mine' && draft('travel') === null && marker('travel') && marker('travel').cid === w.sent[0].client_id, 'A・差旅：看過提醒後回我的單、清草稿，記號留著', [w.navs, marker('travel'), draft('travel')]);
  p = await p.reload('travel');
  await fillTravel(p, w);
  w.answers = ['ok', null];
  await p.send();
  ok(w.forms().length === 1 && !sentOk(w).length, '★A・差旅：看過照片提醒後同一份再填一次，回去問原單、不默默開第二張', [w.forms().length, w.toasts, w.dialogs.map((d) => d.title), p.msg()]);
  p = await p.reload('travel');
  await fillTravel(p, w);
  await p.click('[data-act="forget-unsure"]');
  await p.send();
  ok(w.forms().length === 2 && sentOk(w).length === 1, 'A・差旅：按「我查過了，這是新的一筆」才開新的', [w.forms().length, w.toasts, p.msg()]);
});
await scenario(async () => {
  // 回應回來前切到別的單種
  let { w, p } = await lost('travel');
  p = await p.reload('travel');
  await newReceipt(p);
  w.plan = ['hold'];
  await p.send();
  await p.tab('unitpay');
  w.held.shift()(); await sleep(60);
  warned(w, 'A・差旅送出中切走');
});
await scenario(async () => {
  let { w, p } = await refill('8600');
  await p.send();
  warned(w, 'A・單位請款重登、同內容換單據');
});
await scenario(async () => {
  let { w, p } = await refill('8600');
  w.plan = ['hold'];
  await p.send();
  await p.tab('advance');
  w.held.shift()(); await sleep(60);
  warned(w, 'A・單位請款送出中切走');
});
await scenario(async () => {
  // 第二次又逾時 → 鎖住畫面重送
  let { w, p } = await refill('8600');
  w.plan = ['lost'];
  await p.send();
  await p.send();
  await sleep(100);
  asked(w, 'A・單位請款鎖住畫面重送');   // 送過兩組照片：第一次有沒有到，畫面分不出來
  ok(w.navs[w.navs.length - 1] === 'mine' && draft('unitpay') === null && marker('unitpay') && marker('unitpay').cid === w.sent[0].client_id, 'A・鎖住畫面：回我的單、清草稿，記號留著', [w.navs, draft('unitpay'), marker('unitpay')]);
});
await scenario(async () => {
  // 鎖住後又重新整理（照片不在草稿裡，只剩那次送的檔號）
  let { w, p } = await refill('8600');
  w.plan = ['lost'];
  await p.send();
  p = await p.reload('unitpay');
  await p.send();
  await sleep(100);
  asked(w, 'A・單位請款鎖住後重新整理再重送');
});
await scenario(async () => {
  // 人事異動的紙本簽名照
  const paper = async (p) => {
    await p.choose('#f-mode-other'); await p.choose('#f-sm-paper');
    p.set('#f-subject', 'DZY927'); fillLeave(p); await p.photo();
  };
  let { w, p } = await start('personnel', { who: HR });
  await paper(p); await sleep(450);
  w.plan = ['lost'];
  await p.send();
  ok(w.forms().length === 1 && storedFiles(w).length === 1, 'A・人事紙本：第一次後端已收下', [p.msg(), storedFiles(w)]);
  p = await p.reload('personnel');
  await paper(p);
  await p.send();
  warned(w, 'A・人事紙本簽名照重附');
});

// ===== 照片提醒後照著提醒做：開得了第二張、第一張還在 =====
for (const type of ['travel', 'personnel']) await scenario(async () => {
  // 第一次後端已收、回應丟掉 → 重開 → 同內容換一張照片 → 送出 → 照片提醒 → 回送單頁按那顆鈕 → 第二張
  const fill = async (p, w) => {
    if (type === 'travel') return p.q('[data-role="tv-item"]') ? newReceipt(p) : fillTravel(p, w);   // 草稿帶回來的只要重附收據
    await p.choose('#f-mode-other'); await p.choose('#f-sm-paper'); p.set('#f-subject', 'DZY927'); fillLeave(p); await p.photo();
  };
  let { w, p } = await start(type, type === 'personnel' ? { who: HR } : {});
  await fill(p, w); await sleep(450);
  w.plan = ['lost'];
  await p.send();
  ok(p.note().includes('不確定有沒有成功') === false, `${type}：送出當下的畫面沒有那行提示`, p.note());
  p = await p.reload(type);
  ok(p.note().includes('上次有一筆送出後不確定有沒有成功'), `${type}・真的不確定時：照舊寫不確定`, p.note());
  await fill(p, w); await sleep(450);
  await p.send();
  const first = w.forms()[0];
  warned(w, `${type}・照片提醒`);
  p = await p.reload(type);
  const btn = p.q('[data-act="forget-unsure"]');
  ok(p.note().includes(`上次那筆已收到（單號 ${first.id}）。要送的是另一筆，請先按`) && !p.note().includes('不確定'), `★${type}・提醒後回送單頁：寫「已收到」與單號`, p.note());
  ok(btn && btn.textContent.trim() === NEW_ONE && photoWarns(w)[0].text.includes(`「${btn.textContent.trim()}」`), `★${type}・提醒裡的鈕名跟畫面上逐字相同`, [btn && btn.textContent, photoWarns(w)[0].text]);
  await p.click('[data-act="forget-unsure"]');
  await fill(p, w); await sleep(450);
  await p.send();
  ok(w.forms().length === 2 && w.forms()[0].id === first.id && w.forms()[0].status === first.status && sentOk(w).length === 1 && sentOk(w)[0].includes(w.forms()[1].id),
    `★${type}・按了之後開得了第 2 張、第 1 張還在`, [w.forms().map((f) => [f.id, f.status]), w.toasts, p.msg()]);
});

// ===== B：單位請款填的是另一筆，又逾時，鎖住畫面重送 =====
for (const second of ['lost', 'drop']) await scenario(async () => {
  const tag = `B・第二次${second === 'lost' ? '回應遺失' : '沒送到'}`;
  let { w, p } = await refill('1234');
  w.plan = [second];
  await p.send();
  ok(!!p.q('[data-role="adv-entry"]'), `${tag}：鎖住畫面`, p.text().slice(0, 200));
  await p.send();
  await sleep(100);
  ok(w.sent[w.sent.length - 1].retry === true, `${tag}：重送帶 retry`, w.sent.map((s) => s.retry));
  ok(!w.toasts.some((t) => /^已送出/.test(t)) && !w.navs.includes('mine'), `★${tag}：不顯示已送出、不跳到我的單`, [w.toasts, w.navs]);
  const card = p.q('[data-role="adv-entry"]').textContent;
  ok(card.includes(MAYBE(w.forms()[0].id)) && card.includes('比對金額、廠商、付款日與說明') && card.includes('確定不是才另送一張') && card.includes('兩張都會付款') && card.includes('請先比對原單') && !card.includes('之前送過') && !denies(w, p).length,
    `★${tag}：請他先比對原單、不斷定沒送出`, [p.msg(), card, denies(w, p)]);
  ok(p.msg() === '這一筆可能沒有送出，請先看上面的說明比對原單' && p.q('[data-act="send"]').textContent.trim() === '請先比對原單', `★${tag}：訊息列與送出鈕同步`, [p.msg(), p.q('[data-act="send"]').textContent]);
  const btns = p.all('[data-role="conflict-actions"] button').map((b) => [b.textContent.trim(), b.getAttribute('class')]);
  ok(J(btns.map((b) => b[0])) === J(['去看原單', '這是另一筆，另送一張', '放棄這筆']) && /btn-primary/.test(btns[0][1]) && !!p.q('[data-act="renew-entry"]'), `★${tag}：主按鈕「去看原單」`, btns);
  const d = draft('unitpay');
  ok(d && d.batch[0].status === 'conflict' && String(d.batch[0].amount) === '1234', `★${tag}：草稿還在`, d);
  ok(w.forms().length === 1 && w.forms()[0].amount === 8600, `${tag}：後端只有原本那張`, w.forms().map((f) => f.amount));
  if (p.q('[data-act="renew-entry"]')) {
    await p.click('[data-act="renew-entry"]');
    await p.photo();
    await p.send();
    await sleep(100);
  }
  ok(J(w.forms().map((f) => f.amount)) === J([8600, 1234]), `★${tag}：「另送一張」後第二筆真的建單`, [w.forms().map((f) => f.amount)]);
});
await scenario(async () => {
  // 第二次回應回來前切走
  let { w, p } = await refill('1234');
  w.plan = ['hold'];
  await p.send();
  await p.tab('advance');
  w.held.shift()(); await sleep(60);
  const d = draft('unitpay');
  ok(!sentOk(w).length && d && d.batch[0].status === 'conflict' && w.toasts.some((t) => t.includes('未送出')), '★B・送出中切走：不顯示已送出、草稿留著', [w.toasts, d]);
});
await scenario(async () => {
  // 鎖住的草稿放超過一天：記號不能丟
  let { w, p } = await refill('1234');
  w.plan = ['lost'];
  await p.send();
  const m = marker('unitpay'); m.at -= 25 * 3600 * 1000; mem.set(`dzy.u.${UID}.apv_unsure_unitpay`, J(m));
  p = await p.reload('unitpay');
  await p.send();
  await sleep(100);
  ok(!w.toasts.some((t) => /^已送出/.test(t)) && draft('unitpay') && draft('unitpay').batch[0].status === 'conflict', '★B・超過 24 小時才重送：仍不當成已送出', [w.toasts, draft('unitpay')]);
});

// ===== 分不出來就不可以斷定「沒有送出」：第一次其實沒送到，後端那張就是後來這次的 =====
await scenario(async () => {
  // 單位請款：沒送到 → 登出重登改金額 → 收下但逾時 → 重送
  let { w, p } = await lost('unitpay', {}, 'drop');
  p = await relogin(w, p, 'unitpay');
  await fillUnit(p, '1234'); await sleep(450);
  w.plan = ['lost'];
  await p.send();
  await p.send();
  await sleep(100);
  ok(J(w.forms().map((f) => f.amount)) === J([1234]) && !sentOk(w).length, 'V1：後端那張就是這次的內容、只有一張', [w.forms().map((f) => f.amount), w.toasts]);
  ok(!denies(w, p).length && p.text().includes('原單就是這一筆就不用再送') && p.q('[data-act="see-entry"]').getAttribute('class').includes('btn-primary'), '★V1：不斷定沒送出、主按鈕去看原單', [denies(w, p), p.text().slice(-400)]);
  p = await p.reload('unitpay');
  ok(!denies(w, p).length && p.text().includes(MAYBE(w.forms()[0].id)) && p.q('[data-act="send"]').textContent.trim() === '請先比對原單', '★V1：重新整理後仍是「請比對」', [denies(w, p), p.text().slice(-400)]);
  await p.click('[data-act="drop-entry"]');
  ok(w.confirms[w.confirms.length - 1] === `放棄這筆？畫面上這份不會再送，原單 ${w.forms()[0].id} 不受影響。原單內容跟這份一樣才放棄；不一樣請按取消，改按「另送一張」。`, '★V1：放棄確認框提醒一樣才放棄', w.confirms);
});
await scenario(async () => {
  // 單位請款照片：沒送到 → 登出重登（同內容、重附）→ 收下但逾時 → 重送
  let { w, p } = await lost('unitpay', {}, 'drop');
  p = await relogin(w, p, 'unitpay');
  await fillUnit(p); await sleep(450);
  w.plan = ['lost'];
  await p.send();
  await p.send();
  await sleep(100);
  ok(J(storedFiles(w)) === J(w.sent[1].files), 'V2・單位請款：原單存的其實就是這次的照片', [storedFiles(w), w.sent[1].files]);
  asked(w, 'V2・單位請款沒送到後重附');
});
await scenario(async () => {
  // 差旅照片：沒送到 → 重新整理重附 → 收下但逾時 → 同畫面重送
  let { w, p } = await lost('travel', {}, 'drop');
  p = await p.reload('travel');
  await newReceipt(p);
  w.plan = ['lost'];
  await p.send();
  await p.send();
  ok(J(storedFiles(w)) === J([w.sent[1].body.items[0].file]), 'V2・差旅：原單存的其實就是這次的收據', storedFiles(w));
  asked(w, 'V2・差旅沒送到後重附');
});
for (const type of ['personnel', 'travel']) await scenario(async () => {
  // 沒送到 → 同畫面改內容 → 收下但逾時 → 重送
  let { w, p } = await lost(type, {}, 'drop');
  if (type === 'travel') { p.set('[data-f="desc"]', '改過的事由'); await sleep(700); } else p.set('#f-reason', '改過的原因');
  await sleep(450);
  w.plan = ['lost'];
  await p.send();
  w.answers = ['ok', null];
  await p.send();
  const d = lastDialog(w);
  const fields = type === 'travel' ? '比對出差期間、事由、明細與金額；' : '比對種類、最後上班日、原本的單位職稱與原因；';
  ok(w.forms().length === 1 && !sentOk(w).length && d.title === '請先比對原單' && d.text.startsWith(MAYBE(w.forms()[0].id)) && d.text.includes(fields) && d.text.includes(HOW) && J(d.actions) === J(['留在這裡', '去看原單']) && J(d.primary) === J(['去看原單']),
    `★V3・${type}：請他比對原單`, [w.toasts, d]);
  ok(p.msg() === `${MAYBE(w.forms()[0].id)}請到那張單比對。` && !denies(w, p).length, `★V3・${type}：訊息列同步、不斷定沒送出`, [p.msg(), denies(w, p)]);
});

// ===== 兩個請求同時在路上：後回來的那個不能把對方的指紋撤掉 =====
for (const amounts of [['1234', '555'], ['1234', '1234']]) await scenario(async () => {
  // 第一次沒送到 → 重登填 1234（請求卡住）→ 切走再回來（舊請求還在路上）再送一次（收下但逾時）→ 卡住的那個才回來
  const tag = `並行・後送${amounts[1]}`;
  let { w, p } = await lost('unitpay', {}, 'drop');
  p = await relogin(w, p, 'unitpay');
  await fillUnit(p, amounts[0]); await sleep(450);
  w.plan = ['hold'];
  await p.send();
  p = await relogin(w, p, 'unitpay');
  await fillUnit(p, amounts[1]); await sleep(450);
  w.plan = ['lost'];
  await p.send();
  ok(w.held.length === 1 && w.forms().length === 1, `${tag}：後送的先到後端、先送的還卡著`, [w.held.length, w.forms().map((f) => f.amount)]);
  w.held.shift()(); await sleep(100);
  w.toasts.length = 0;   // 上面是先送那一次自己的結果；下面只看後送這一次
  await p.send();
  await sleep(100);
  ok(J(w.forms().map((f) => f.amount)) === J([Number(amounts[1])]), `${tag}：原單就是後送的那一份`, w.forms().map((f) => f.amount));
  if (amounts[0] !== amounts[1]) ok(!denies(w, p).length && p.text().includes(MAYBE(w.forms()[0].id)), `★${tag}：不可斷定沒送出`, [denies(w, p), p.text().slice(-400)]);
  else ok(!denies(w, p).length, `★${tag}：不可斷定沒送出`, [denies(w, p), w.toasts]);
});

// ===== 確定的情況仍講斷定的句子 =====
await scenario(async () => {
  // 這次的內容以前從沒送過（回應直接回來）
  let { w, p } = await refill('1234');
  w.answers = ['ok', null];
  await p.send();
  ok(lastDialog(w).title === '上次那筆已經收到' && lastDialog(w).text.includes('沒有送出'), '★確定沒送到・單位請款改金額：照舊斷定', lastDialog(w));
  w.answers = ['ok', null];
  await p.send();
  ok(lastDialog(w).title === '上次那筆已經收到' && lastDialog(w).text.includes('沒有送出'), '★確定沒送到：留在這裡再按一次，仍判得出來', lastDialog(w));
});
await scenario(async () => {
  // 同畫面移除收據、換一張
  let { w, p } = await lost('travel');
  await p.click('[data-role="tv-item"] [data-remove="0"]');
  await newReceipt(p);
  await p.send();
  warned(w, '確定沒送到・差旅同畫面換收據');
});
await scenario(async () => {
  // 照片提醒回來時人已經離開：回來重送仍判得出「沒送出」
  let { w, p } = await refill('8600');
  w.plan = ['hold'];
  await p.send();
  p.stop();
  w.held.shift()(); await sleep(100);
  ok(!photoWarns(w).length && !photoAsks(w).length, '離開頁面：當下不跳提醒', w.dialogs.map((d) => d.title));
  p = await open(w, 'unitpay');
  await p.send();
  await sleep(100);
  warned(w, '確定沒送到・離開頁面後回來重送');
});

// ===== 正常的重送不能變差 =====
await scenario(async () => {
  let { w, p } = await lost('travel');
  await p.send();
  ok(w.sent[1].retry === true && w.forms().length === 1 && sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了') && !photoWarns(w).length, '正常・差旅同畫面原樣再送：上次就收到了、不提照片', [w.toasts, w.dialogs.map((d) => d.title), p.msg()]);
});
for (const [how, away] of [['同畫面', async (p) => p], ['重新整理', async (p) => p.reload('unitpay')]]) await scenario(async () => {
  let { w, p } = await lost('unitpay');
  p = await away(p);
  await p.send();
  await sleep(100);
  ok(w.forms().length === 1 && J(sentOk(w)) === J(['已送出 1 張單']) && !photoWarns(w).length && draft('unitpay') === null && marker('unitpay') === null,
    `正常・單位請款鎖住畫面${how}重送：已送出、不多一張`, [w.toasts, w.forms().length, p.msg()]);
  ok(w.sent[w.sent.length - 1].retry === true, `單位請款鎖住畫面${how}重送：帶 retry`, w.sent.map((x) => x.retry));
});
await scenario(async () => {
  let { w, p } = await lost('unitpay', {}, 'drop');
  await p.send();
  await sleep(100);
  ok(w.forms().length === 1 && J(sentOk(w)) === J(['已送出 1 張單']) && !photoWarns(w).length, '正常・第一次沒送到：重送建一張', [w.toasts, p.msg()]);
});
await scenario(async () => {
  // 上線前留下的記號（沒有附件指紋）：鎖住後重新整理再送，沒重附照片就不要講照片
  let { w, p } = await lost('unitpay');
  const m = marker('unitpay'); delete m.att; mem.set(`dzy.u.${UID}.apv_unsure_unitpay`, J(m));
  p = await p.reload('unitpay');
  await p.send();
  await sleep(100);
  ok(J(sentOk(w)) === J(['已送出 1 張單']) && !photoWarns(w).length, '正常・舊版記號：照常已送出', [w.toasts, w.dialogs.map((d) => d.title)]);
});

// ===== 照片認內容，不認檔號：重附同一張＝回原單 =====
const { attachKey = () => '', pickAndUpload, __clearOriginals = () => {} } = await import('../modules/approvals/photo.js');
const { filePrint } = await import('../modules/approvals/lib.js');
const shot = async (p, tag, sel = '[data-role="photo-file"]') => {
  const x = p.q(sel);
  x.files = [{ ...fakeShot(), arrayBuffer: async () => new TextEncoder().encode(`original:${tag}`).buffer }];
  x.value = ''; x.fire('change'); await tick();
};
const SHOOT = {
  async unitpay(p, tag) { p.set('#f-amount', '8600'); p.set('#f-pdate', '2026-12-25'); p.set('#f-vname', '範例冷凍行'); p.set('#f-desc', '測試維修'); await shot(p, tag); },
  async personnel(p, tag) { await p.choose('#f-mode-other'); await p.choose('#f-sm-paper'); p.set('#f-subject', 'DZY927'); fillLeave(p); await shot(p, tag); }
};
async function shootLost(type, plan = 'lost') {
  const { w, p } = await start(type, type === 'personnel' ? { who: HR } : {});
  await SHOOT[type](p, 'A');
  await sleep(450);
  w.plan = [plan];
  await p.send();
  return { w, p };
}
for (const type of ['unitpay', 'personnel']) await scenario(async () => {
  for (const tag of ['A', 'B']) {
    let { w, p } = await shootLost(type);
    __clearOriginals();   // 重開頁面：上次的照片識別只剩記號裡那份
    if (type === 'unitpay') p = await relogin(w, p, type); else p = await p.reload(type);
    await SHOOT[type](p, tag);
    await sleep(450);
    await p.send();
    await sleep(100);
    if (tag === 'A') ok(w.forms().length === 1 && sentOk(w).length === 1 && !photoWarns(w).length && !photoAsks(w).length && marker(type) === null, `★${type}・重附同一張：回原單、不提照片`, [w.toasts, w.dialogs.map((d) => d.title), p.msg()]);
    else warned(w, `${type}・重附另一張`);
  }
});
await scenario(async () => {
  // 鎖住那一筆沒帶照片可比：沿用那次記的照片識別（重開頁面後也一樣）
  let { w, p } = await shootLost('unitpay');
  __clearOriginals();
  p = await p.reload('unitpay');
  await p.send();
  await sleep(100);
  ok(w.sent[w.sent.length - 1].files.length === 0 && J(sentOk(w)) === J(['已送出 1 張單']) && !photoWarns(w).length && !photoAsks(w).length, '★重開頁面後鎖住那筆重問：不提照片', [w.sent.map((x) => x.files), w.toasts, w.dialogs.map((d) => d.title)]);
});
await scenario(async () => {
  // PDF 一個檔多頁：每一頁要分得出來，刪不同頁不能算成一樣
  let n = 0;
  const canvasOf = (width, height) => ({ width, height, getContext: () => ({ drawImage() {} }), toBlob: (cb) => cb({ size: 10 }) });
  const openPdf = async () => ({ destroy: async () => {}, promise: Promise.resolve({ numPages: 3, getPage: async () => ({ getViewport: () => ({ width: 100, height: 140 }), render: () => ({ promise: Promise.resolve() }), cleanup() {} }) }) });
  const fetchFn = async () => ({ json: async () => ({ ok: true, data: { id: `P${++n}`, bytes: 1 } }) });
  const pdf = { name: 'bill.pdf', type: 'application/pdf', slice: () => ({ text: async () => '%PDF-' }), arrayBuffer: async () => new TextEncoder().encode('pdf-bytes').buffer };
  const up = () => pickAndUpload(pdf, { openPdf, createCanvas: canvasOf, fetchFn, room: 5 });
  const a = (await up()).items.map((x) => x.id), b = (await up()).items.map((x) => x.id);
  ok(a.length === 3 && new Set(a.map(attachKey)).size === 3 && a.every((id, i) => attachKey(id) && attachKey(id) === attachKey(b[i])), 'PDF：三頁各有各的識別；重傳同一檔，同一頁識別相同', [a.map(attachKey), b.map(attachKey)]);
  const print = (ids) => filePrint(ids, attachKey);
  ok(print([b[0], b[1]]) !== print([a[0], a[2]]) && print([b[1], b[0]]) === print([a[0], a[1]]), '★PDF：刪第二頁跟刪第三頁算不一樣；同樣兩頁換順序算一樣', [print([b[0], b[1]]), print([a[0], a[2]])]);
});

// ===== 兩個分頁：記號被另一個分頁蓋掉，改過內容再送不能顯示「已送出」 =====
const fillRaise = async (p, pay = '32000') => {
  const k = p.q('#f-kind'); if (k.value !== 'raise') { k.value = 'raise'; k.fire('change'); await tick(); }
  p.set('#f-subject', 'DZY901'); p.set('#f-eff', '2026-12-31'); p.set('#f-tp', pay); p.set('#f-reason', '調薪原因');
};
const TABS = {
  leave: { o: {}, fill: async (p, v) => fillLeave(p, v), reason: '第一版原因', changed: '改過的原因', other: '另一分頁' },
  raise: { o: { who: HR }, fill: fillRaise, reason: '32000', changed: '33000', other: '34000' },
  paper: { o: { who: HR }, fill: async (p, v) => { await p.choose('#f-mode-other'); await p.choose('#f-sm-paper'); p.set('#f-subject', 'DZY927'); fillLeave(p, v); if (!p.all('[data-role="photo-list"] img').length) await shot(p, 'A'); }, reason: '第一版原因', changed: '改過的原因', other: '另一分頁' }
};
for (const [name, T] of Object.entries(TABS)) await scenario(async () => {
  for (const b of ['ok', 'lost']) for (const how of ['changed', 'same']) {
    const w = world(T.o);
    const a = await open(w, 'personnel');
    const other = await open(w, 'personnel');   // 另一個分頁先開著
    await T.fill(a, T.reason); await sleep(450);
    w.plan = ['lost'];
    await a.send();
    await T.fill(other, T.other); await sleep(450);
    w.plan = [b];
    await other.send();
    if (how === 'changed') { await T.fill(a, T.changed); await sleep(450); }
    w.toasts.length = 0; w.dialogs.length = 0;
    w.answers = ['ok', null];
    await a.send();
    const d = lastDialog(w);
    ok(!sentOk(w).length && d.title === '請先比對原單' && a.msg().startsWith('畫面上這份可能沒有送出。') && w.sent[w.sent.length - 1].retry === true,
      `★兩分頁・${name}・B 送${b}・A ${how === 'changed' ? '改過' : '原樣'}重送：請他比對原單`, [w.toasts, d, a.msg()]);
  }
});
await scenario(async () => {
  // 後端確定沒收到之後同畫面再送：不算「記號不見了」，照常已送出
  const w = world({});
  const p = await open(w, 'personnel');
  fillLeave(p); await sleep(450);
  w.plan = [{ ok: false, error: 'bad_request' }];
  await p.send();
  await p.send();
  ok(w.forms().length === 1 && sentOk(w).length === 1 && w.sent[1].retry === undefined, '正常・確定沒收到後再送：照常已送出', [w.toasts, w.sent.map((x) => x.retry), p.msg()]);
});

// ===== 送出中切走再切回、改內容再按 =====
const WAIT = '上一次送出還在等回應，請等結果出來再按；這次按的沒有送出任何東西。';
const EDITED = (id) => `上一次送出的已經收到（單號 ${id}）。已送出的是修改前的內容，畫面上改過的還沒送出；原單要改的話：${HOW}`;
const INFLIGHT = {
  personnel: { fill: async (p) => fillLeave(p), edit: async (p) => { fillLeave(p, '改過的原因'); }, read: (p) => p.q('#f-reason').value, edited: '改過的原因' },
  travel: { fill: fillTravel, edit: async (p) => {
    p.set('[data-f="desc"]', '改過的事由');
    if (!p.all('[data-role="tv-item"] [data-role="photo-list"] img').length) await p.photo(ITEM_PHOTO);   // 草稿帶回來的照片要重附
    await sleep(700);
  }, read: (p) => p.q('[data-f="desc"]').value, edited: '改過的事由' }
};
async function inflight(type, step = 'hold') {
  const { w, p } = await start(type);
  await INFLIGHT[type].fill(p, w); await sleep(450);
  w.plan = [step];
  await p.send();
  await p.tab('advance');
  await p.tab(type);
  if (type === 'travel') await sleep(700);
  return { w, p };
}
for (const type of ['personnel', 'travel']) await scenario(async () => {
  const T = INFLIGHT[type];
  {
    const { w, p } = await inflight(type);
    await T.edit(p); await sleep(450);
    await p.send();
    ok(w.sent.length === 1 && p.msg() === WAIT && w.toasts.includes(WAIT), `★送出中再按・${type}：有提示、沒有送第二個請求`, [w.sent.length, p.msg(), w.toasts]);
    w.toasts.length = 0;
    w.held.shift()(); await sleep(100);
    const id = w.forms()[0].id;
    ok(T.read(p) === T.edited && p.msg() === EDITED(id) && J(w.toasts) === J([EDITED(id)]) && !sentOk(w).length, `★舊回應回來・${type}：改過的畫面還在、講明送出的是修改前的`, [T.read(p), p.msg(), w.toasts]);
    ok(!p.q('[data-role="unsure-note"]'), `舊回應回來・${type}：拿掉「不確定有沒有成功」`, p.note());
    w.answers = ['ok', null];
    await p.send();
    ok(w.sent[1].client_id === w.sent[0].client_id && w.sent[1].retry === true && lastDialog(w).title === '上次那筆已經收到' && lastDialog(w).text.includes('沒有送出') && w.forms().length === 1 && !sentOk(w).length,
      `★之後再按送出・${type}：不當成功、講明這份沒送出`, [w.sent.map((x) => x.retry), lastDialog(w), w.toasts]);
  }
  {
    // 回應遺失：畫面不動，「還在等」的字要收掉
    const { w, p } = await inflight(type, 'holdlost');
    await T.edit(p); await sleep(450);
    await p.send();
    w.held.shift()(); await sleep(100);
    ok(T.read(p) === T.edited && p.msg() !== WAIT && !sentOk(w).length, `舊回應遺失・${type}：畫面還在、「還在等回應」收掉`, [T.read(p), p.msg(), w.toasts]);
  }
  {
    // 改過之後又切走：舊回應回來不能把改過的草稿清掉
    const { w, p } = await inflight(type);
    await T.edit(p); await sleep(450);
    await p.tab('advance');
    w.held.shift()(); await sleep(100);
    ok(!sentOk(w).length && w.toasts.some((t) => t.includes('修改前的內容')) && (type !== 'travel' || (draft('travel') && J(draft('travel')).includes(T.edited))), `★改過又切走・${type}：草稿不清、講明是修改前的`, [w.toasts, draft(type)]);
  }
  {
    // 切回來沒動過：照舊已送出
    const { w } = await inflight(type);
    w.held.shift()(); await sleep(100);
    ok(sentOk(w).length === 1 && !w.toasts.some((t) => t.includes('修改前')), `正常・切回來沒改・${type}：照舊已送出`, w.toasts);
  }
});
await scenario(async () => {
  // 切回來重填一模一樣的：照舊已送出
  const { w, p } = await inflight('personnel');
  await INFLIGHT.personnel.fill(p); await sleep(450);
  w.held.shift()(); await sleep(100);
  ok(sentOk(w).length === 1 && !w.toasts.some((t) => t.includes('修改前')), '正常・切回來重填一樣的：照舊已送出', w.toasts);
});

// ===== 上次帶過照片、這次一張都沒帶：不可以說成同一張（2026-12-31） =====
const SIGN_MORE = '這次改成線上簽名沒有生效，原單上仍是上次的紙本簽名照片。';
const ONLY_OTHER = `只有這次是另一筆時，才回送單頁點同一種單，按「${NEW_ONE}」再填；不要撤回原單。這一頁填的內容會清掉。`;
const KEPT_OTHER = '如果這次是另一筆，不要撤回原單（畫面上的內容還在）。';
const NO_PHOTO_NOW = (id, more = '', tail = ONLY_OTHER) => `上次那筆已經收到（單號 ${id}），同一筆不用再送。這次沒有附照片，但原單上還掛著上次附的照片。${more}同一筆而不該有那些照片的話，到那張單處理：${HOW}${tail}`;
const stillOn = (w) => w.dialogs.filter((d) => d.title === '原單上還有照片');
function leftover(w, tag, more, tail) {
  const id = w.forms()[0] && w.forms()[0].id;
  const d = stillOn(w);
  ok(d.length === 1 && d[0].text === NO_PHOTO_NOW(id, more, tail) && J(d[0].actions) === J(['知道了']) && !photoWarns(w).length && !photoAsks(w).length, `★${tag}：先講不用再送、原單上還掛著照片、怎麼處理`, [w.dialogs, w.toasts]);
  ok(!sentOk(w).length && w.forms().length === 1, `★${tag}：沒有「已送出」、沒有多開一張`, [w.toasts, w.forms().length]);
}
const itemSel = (p, i) => `[data-role="tv-item"][data-uid="${p.all('[data-role="tv-item"]')[i].getAttribute('data-uid')}"]`;
/** 開車明細要查距離：補上假的地圖服務 */
async function startDrive() {
  const { w, p } = await start('travel');
  const base = globalThis.fetch;
  globalThis.fetch = async (url, init) => (/apv-geo$/.test(url) ? { json: async () => {
    const b = JSON.parse(init.body);
    const key = (t) => w.app.sb.apvTravelPlaceKey_({ text: t });
    const r = w.app.sb.apvTravelGeoPut_(w.who, { status: 'ok', meters: 12000, from_text: b.from.text, to_text: b.to.text, from_key: key(b.from.text), to_key: key(b.to.text), from_label: b.from.text, to_label: b.to.text }, []);
    return { ok: true, data: { geo_id: (r.data && (r.data.geo_id || r.data.id)) || r.geo_id || r.id, status: 'ok', km10: 120, from_label: b.from.text, to_label: b.to.text } };
  } } : base(url, init));
  p.set('[data-f="desc"]', '測試出差');
  await p.click('[data-act="add-transit"]');
  p.set(`${itemSel(p, 0)} [data-f="from_text"]`, '甲地');
  p.set(`${itemSel(p, 0)} [data-f="to_text"]`, '乙地');
  await p.click(`${itemSel(p, 0)} [data-act="geo"]`);
  await sleep(700);   // 等試算
  return { w, p };
}
const attach = async (p, i) => { await p.photo(`${itemSel(p, i)} [data-role="photo-file"]`); await sleep(700); };
const detach = async (p, i) => { await p.click(`${itemSel(p, i)} [data-remove="0"]`); await sleep(700); };
/** 重新整理後草稿只帶回欄位：距離要重查 */
const requery = async (p) => { if (p.q(`${itemSel(p, 0)} [data-act="geo"]`)) await p.click(`${itemSel(p, 0)} [data-act="geo"]`); await sleep(700); };

/**
 * 差旅要驗的是「首送還在路上」：前端先逾時（'drop'），重送發出後、後端處理前，第一次的請求才到。
 * （首單早就落地的話，試算會以「同一天同一段路已經報過」擋住送出鈕，走不到這裡。）
 */
async function resendBeforeFirstArrives(w, p) {
  w.plan = ['hold'];
  await p.send();
  ok(w.sent.length === 2 && w.held.length === 1 && w.forms().length === 0, '重送發出時第一次還沒到後端', [w.sent.length, w.held.length, w.forms().length, p.msg()]);
  post(w.app, w.who, 'apvSubmit', JSON.parse(J(w.sent[0])));
  w.held.shift()();
  await sleep(100);
}
for (const how of ['同畫面拿掉', '重新整理沒重附']) await scenario(async () => {
  let { w, p } = await startDrive();
  await attach(p, 0);
  w.plan = ['drop'];
  await p.send();
  if (how === '同畫面拿掉') await detach(p, 0);
  else p = await p.reload('travel');
  await requery(p);
  w.answers = ['ok', null];
  await resendBeforeFirstArrives(w, p);
  ok(w.sent[1].files.length === 0 && storedFiles(w).length === 1, `${how}：原單掛著 1 張收據、重送沒帶照片`, [w.sent.map((x) => x.files), storedFiles(w)]);
  leftover(w, `開車收據拿掉・${how}`);
  ok(marker('travel') && marker('travel').cid === w.sent[0].client_id && draft('travel') === null, `${how}：看過提醒後清草稿、記號留著`, [marker('travel'), draft('travel')]);
});
for (const how of ['同畫面', '重新整理']) await scenario(async () => {
  let { w, p } = await startDrive();
  w.plan = ['drop'];
  await p.send();
  if (how === '重新整理') { p = await p.reload('travel'); await requery(p); }
  await resendBeforeFirstArrives(w, p);
  ok(w.sent.length === 2 && w.forms().length === 1 && sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了') && !stillOn(w).length && !photoWarns(w).length && !photoAsks(w).length && marker('travel') === null,
    `正常・本來就沒照片、重送也沒照片（${how}）：照舊視為同一張`, [w.toasts, w.dialogs.map((d) => d.title), p.msg()]);
});
await scenario(async () => {
  const { w, p } = await startDrive();
  await attach(p, 0);
  await p.click('[data-act="add-park"]');
  p.set(`${itemSel(p, 1)} [data-f="paid"]`, '60');
  await attach(p, 1);
  w.plan = ['drop'];
  await p.send();
  await detach(p, 0);
  await requery(p);
  w.answers = ['ok', null];
  await resendBeforeFirstArrives(w, p);
  ok(w.sent[0].files.length === 2 && w.sent[1].files.length === 1, '2 張剩 1 張：送出的照片數', w.sent.map((x) => x.files));
  warned(w, '差旅先 2 張、重送剩 1 張');
});
for (const step of ['lost', '首送晚到']) await scenario(async () => {
  // 非差旅的同型：幫別人送離職，紙本簽名照改成線上簽＝照片整個拿掉，填的內容一樣
  let { w, p } = await start('personnel', { who: HR });
  await p.choose('#f-mode-other'); await p.choose('#f-sm-paper');
  p.set('#f-subject', 'DZY927'); fillLeave(p); await p.photo(); await sleep(450);
  w.plan = [step === 'lost' ? 'lost' : 'hold'];
  await p.send();
  if (step !== 'lost') { await p.tab('advance'); await p.tab('personnel'); }
  await p.choose('#f-mode-other'); await p.choose('#f-sm-online');
  p.set('#f-subject', 'DZY927'); fillLeave(p); await sleep(450);
  if (step !== 'lost') { w.held.shift()(); await sleep(100); w.toasts.length = 0; w.dialogs.length = 0; }
  w.answers = ['ok', null];
  await p.send();
  await sleep(100);
  ok(w.sent.length === 2 && w.sent[1].files.length === 0 && storedFiles(w).length === 1, `人事紙本改線上・${step}：原單掛著簽名照、重送沒帶`, [w.sent.map((x) => x.files), storedFiles(w), p.msg(), w.toasts]);
  leftover(w, `人事紙本改線上簽・${step}`, SIGN_MORE);
});
await scenario(async () => {
  // 改線上簽那次還在路上時切走再切回、又改了畫面：回應回來畫面不清，提醒不能寫「內容會清掉」
  let { w, p } = await start('personnel', { who: HR });
  const online = async (reason) => { await p.choose('#f-mode-other'); await p.choose('#f-sm-online'); p.set('#f-subject', 'DZY927'); fillLeave(p, reason); await sleep(450); };
  await p.choose('#f-mode-other'); await p.choose('#f-sm-paper');
  p.set('#f-subject', 'DZY927'); fillLeave(p); await p.photo(); await sleep(450);
  w.plan = ['drop'];
  await p.send();
  await online();
  w.plan = ['hold'];
  w.answers = ['ok', null];
  await p.send();
  await p.tab('advance'); await p.tab('personnel');
  await online('改過的原因');
  post(w.app, w.who, 'apvSubmit', JSON.parse(J(w.sent[0])));
  w.dialogs.length = 0;
  w.held.shift()(); await sleep(100);
  leftover(w, '人事紙本改線上簽・送出中切回來改過', SIGN_MORE, KEPT_OTHER);
  ok(p.q('#f-reason').value === '改過的原因', '改過的畫面還在', p.q('#f-reason').value);
});
done();
process.exit(0);
