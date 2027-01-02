// node test/apv-dup-types-front.test.mjs —— 逾時後不換 client_id、衝突對話框分單種、原單撤回不再顯示已送出、#338 觀察項 A／B／C
// 真前端（submit.js 的 mountSubmit，跑在迷你 DOM 上）＋真後端（.gs 進 vm＋假試算表）。「逾時但其實已收下」＝後端真的做完、回應丟掉。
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
const TIMEOUT = { ok: false, error: '請求逾時，請稍後再試' };
const UID = 'u-dup';
const ALL = 'unitpay,personnel,travel';
/** 記號帶出來的衝突（三種單）的按鈕 */
const CARRIED = ['留在這裡', '這是另一筆，另送一張', '去看原單'];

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
    const r = real();
    return step === 'lost' ? TIMEOUT : r;
  };
  return w;
}
async function open(w, type, params = {}) {
  const el = new El('div');
  const ctx = {
    fmt, user: { id: UID }, params, nav: (v) => w.navs.push(v), api: { call: w.api },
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
    async photo(sel = '[data-role="photo-file"]') { const x = q(sel); x.files = [{ name: 'r.jpg', size: 3, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(3) }) }]; x.value = ''; x.fire('change'); await tick(); },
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
// 單位請款：後端有能力旗標時草稿與記號在 _v2 那組（lib.js UNITPAY_V2）
const keyOf = (kind, type) => { const k = `dzy.u.${UID}.apv_${kind}_${type}`; return type === 'unitpay' && mem.has(`${k}_v2`) ? `${k}_v2` : k; };
const marker = (type) => { const v = mem.get(keyOf('unsure', type)); return v ? JSON.parse(v) : null; };
const draft = (type) => { const v = mem.get(keyOf('draft', type)); return v ? JSON.parse(v) : null; };
const lastDialog = (w) => w.dialogs[w.dialogs.length - 1];
const sentOk = (w) => w.toasts.filter((t) => /^已送出/.test(t));

async function fillUnit(p, amount = '8600') {
  p.set('#f-amount', amount); p.set('#f-date', '2026-12-20'); p.set('#f-pdate', '2026-12-25'); p.set('#f-vname', '範例冷凍行'); p.set('#f-desc', '測試維修'); await p.photo();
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

// ===== 1. 差旅、人事異動：逾時後換單種／重新整理／離開回來，client_id 不換 =====
const AWAY = {
  同一畫面: async (p) => p,
  切單種再切回: async (p, type) => { await p.tab('unitpay'); await p.tab(type); return p; },
  重新整理: async (p, type) => p.reload(type)
};
for (const on of [undefined, ALL]) {
  for (const [how, away] of Object.entries(AWAY)) {
    let { w, p } = await lost('personnel', { on });
    const tag = `人事・${how}・開關${on ? '開' : '關'}`;
    ok(w.forms().length === 1 && p.msg() === TIMEOUT.error, `${tag}：第一次後端已收下、畫面逾時`, [w.forms().length, p.msg()]);
    const m = marker('personnel');
    ok(m && m.cid === w.sent[0].client_id && !J(m).includes('測試原因') && !J(m).includes('2026-12-31') && draft('personnel') === null, `${tag}：只記 client_id 與指紋，沒有表單內容`, m);
    p = await away(p, 'personnel');
    if (how !== '同一畫面') {
      ok(p.note().includes('不確定有沒有成功') && !!p.q('[data-act="forget-unsure"]'), `${tag}：回來提醒先到「我的單」確認`, p.note());
      fillLeave(p);
    }
    await p.send();
    ok(w.sent[1].client_id === w.sent[0].client_id && w.sent[1].retry === true && w.sent[0].retry === undefined, `★${tag}：再送用同一個 client_id`, w.sent.map((s) => [s.client_id, s.retry]));
    ok(w.forms().length === 1 && sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了') && marker('personnel') === null && w.navs.includes('mine'),
      `★${tag}：內容相同（簽名重簽）→ 回原單、不多一張`, [w.forms().length, w.toasts, marker('personnel')]);
  }
}
// 差旅
for (const on of [undefined, ALL]) {
  let { w, p } = await lost('travel', { on });
  const tag = `差旅・開關${on ? '開' : '關'}`;
  ok(w.forms().length === 1 && marker('travel').cid === w.sent[0].client_id, `${tag}：第一次後端已收下、記下 client_id`, [w.forms().length, p.msg(), p.text().slice(-300)]);
  await p.tab('unitpay');
  await p.tab('travel');
  ok(p.note().includes('不確定有沒有成功'), `${tag}：切回來提醒`, p.note());
  await p.photo('[data-role="tv-item"] [data-role="photo-file"]');   // 草稿不存照片：重附（另一張照片檔）
  await sleep(700);
  w.answers = ['ok', null];
  await p.send();
  ok(w.sent.length === 2 && w.sent[1].client_id === w.sent[0].client_id && w.sent[1].retry === true && w.forms().length === 1, `★${tag}：切單種再切回重送 → 同一個 client_id、不多一張`, [w.sent.map((s) => s.client_id), p.msg(), w.toasts]);
  if (on) ok(!sentOk(w).length && lastDialog(w).title === '上次那筆已經收到' && J(lastDialog(w).actions) === J(CARRIED), `${tag}：收據換了一張 → 衝突（切回來＝記號帶出來的）`, [w.toasts, lastDialog(w)]);
  else ok(sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了'), `${tag}：內容沒改 → 回原單`, w.toasts);
}

// ===== 2. 改過內容再送：不管開關，絕不顯示「已送出」。人事＝同一畫面（只給「去看原單」）；差旅＝切走再切回（記號帶出來的） =====
for (const on of [undefined, ALL]) {
  for (const type of ['personnel', 'travel']) {
    let { w, p } = await lost(type, { on });
    const tag = `${type}・開關${on ? '開' : '關'}`;
    if (type === 'personnel') p.set('#f-reason', '改過的原因');
    else {   // 收據沒換會被試算擋（跟原單重複）；切走再切回、重附另一張收據、改事由＝試算放行的那條路
      await p.tab('unitpay'); await p.tab('travel');
      p.set('[data-f="desc"]', '改過的事由');
      await p.photo('[data-role="tv-item"] [data-role="photo-file"]');
      await sleep(700);
    }
    w.answers = ['ok', null];
    await p.send();
    const d = lastDialog(w);
    ok(w.sent.length === 2 && w.sent[1].client_id === w.sent[0].client_id, `${tag}：用同一個 client_id 送到後端`, [w.sent.map((x) => x.client_id), p.msg(), p.text().slice(-200)]);
    const carried = type === 'travel';
    ok(w.forms().length === 1 && !sentOk(w).length && d.title === (carried ? '上次那筆已經收到' : '這筆已用不同內容送過'), `★${tag}：改內容再送 → 不當成功`, [w.toasts, d]);
    if (carried) ok(J(d.actions) === J(CARRIED) && J(d.primary) === J(['去看原單']) && d.text.includes('沒有送出') && !d.text.includes('撤回'), `${tag}：記號帶出來的 → 可當另一筆送，不叫他撤回原單`, d);
    else ok(J(d.actions) === J(['留在這裡', '去看原單']) && J(d.primary) === J(['去看原單']) && d.text.includes('沒有送出') && d.text.includes('撤回原單'), `★e・${tag}：同一畫面直接改再送 → 只有「去看原單」與「留在這裡」`, d);
    ok(d.text.includes(type === 'personnel' ? '內容會清空' : '草稿會留著'), `${tag}：按鈕旁先講離開後內容怎麼了`, d.text);
    ok(marker(type) && marker(type).cid === w.sent[0].client_id, `${tag}：留在這裡 → 記號留著`, marker(type));
    w.answers = ['ok', 'see'];
    await p.send();
    ok(w.navs[w.navs.length - 1] === 'mine' && marker(type) === null && w.forms().length === 1, `${tag}：去看原單 → 清記號、不開新單`, [w.navs, marker(type)]);
  }
}

// ===== 3. 單位請款：可另送但不當主按鈕，寫明兩張都會付款 =====
{
  // 逾時後單位請款當場鎖住，改不了；衝突只會在登出清草稿後重填（或舊分頁）時出現
  let { w, p } = await lost('unitpay', { on: ALL });
  purgeLogoutDrafts(localStorage, UID); p.stop();
  p = await open(w, 'unitpay');
  await fillUnit(p, '9999');
  w.answers = ['ok', null];
  await p.send();
  const d = lastDialog(w);
  ok(w.forms().length === 1 && !sentOk(w).length && d.title === '上次那筆已經收到', '單位請款・開關開：改金額 → 衝突對話框', [w.toasts, d]);
  ok(J(d.actions) === J(CARRIED) && J(d.primary) === J(['去看原單']) && d.text.includes('原單不會取消，兩張都會付款') && d.text.includes('單據要重新附') && !d.text.includes('撤回'), '單位請款：主按鈕「去看原單」、另送寫明原單不會取消、兩張都會付款', d);
  w.answers = ['ok', 'new'];
  await p.send();
  ok(p.text().includes('已換成新的一張') && !p.all('[data-role="photo-list"] img').length && marker('unitpay') === null && !!p.q('[data-role="photo-again"]'), '另送一張：照片清空、提示重附', p.msg());
  await p.photo();
  await p.send();
  ok(w.forms().length === 2 && w.sent[w.sent.length - 1].client_id !== w.sent[0].client_id, '另送一張：新的 client_id、建第二張', w.sent.map((s) => s.client_id));
}
{
  // 鎖住畫面上的衝突按鈕（切走時回應才到，同時是觀察項 B）
  let { w, p } = await lost('unitpay', { on: ALL });
  w.plan = [{ ok: false, error: 'duplicate_mismatch', data: { id: w.forms()[0].id, status: 'signing' } }];
  await p.send();
  const btns = p.all('[data-role="conflict-actions"] button').map((b) => [b.textContent.trim(), b.getAttribute('class')]);
  ok(J(btns.map((b) => b[0])) === J(['去看原單', '這是另一筆，另送一張', '放棄這筆']) && /btn-primary/.test(btns[0][1]) && /btn-secondary/.test(btns[1][1]) && p.text().includes('兩張都會付款'),
    '單位請款鎖住畫面的衝突按鈕：去看原單為主、另送寫明兩張都會付', btns);
  await p.click('[data-act="see-entry"]');
  ok(w.navs[w.navs.length - 1] === 'mine' && draft('unitpay').batch[0].status === 'conflict', '去看原單：那一筆的草稿留著（仍是未送出）', draft('unitpay'));
  p = await p.reload('unitpay');
  await p.click('[data-act="drop-entry"]');
  ok(draft('unitpay') === null && marker('unitpay') === null && p.q('#f-pdate') !== null, '放棄單位請款那一筆：清的是單位請款的草稿、停在單位請款', [draft('unitpay'), p.text().slice(0, 100)]);
}

// ===== a. 記號帶出來的衝突：逾時 → 重新整理 → 填的是另一筆 → 可以當新的一筆送出 =====
const HR = 'DZY911';   // 人資：可以替別人送人事異動
async function fillRaise(p, subject, pay, reason) {
  p.q('#f-kind').value = 'raise'; p.q('#f-kind').fire('change'); await tick();
  p.set('#f-subject', subject); p.set('#f-eff', '2026-12-31'); p.set('#f-tp', pay); p.set('#f-reason', reason);
}
for (const on of [undefined, ALL]) {
  for (const type of ['unitpay', 'personnel', 'travel']) {
    const tag = `a・${type}・開關${on ? '開' : '關'}`;
    const who = type === 'personnel' ? HR : undefined;
    let { w, p } = await start(type, { on, who });
    if (type === 'personnel') await fillRaise(p, 'DZY901', '32000', '第一位的調薪');
    else await FILL[type](p, w);
    await sleep(450);
    w.plan = ['lost'];
    await p.send();
    const id = w.forms()[0] && w.forms()[0].id;
    if (type === 'unitpay') { purgeLogoutDrafts(localStorage, UID); p.stop(); p = await open(w, type); }   // 單位請款草稿還在時是鎖住畫面
    else p = await p.reload(type);
    if (type === 'personnel') await fillRaise(p, 'DZY922', '33000', '第二位的調薪');
    else if (type === 'unitpay') await fillUnit(p, '1234');
    else {   // 差旅草稿帶回原本那一筆停車：改金額、重附收據
      p.set('[data-f="paid"]', '77'); p.set('[data-f="desc"]', '另一趟出差');
      await p.photo('[data-role="tv-item"] [data-role="photo-file"]'); await sleep(700);
    }
    w.answers = ['ok', 'new'];
    await p.send();
    const d = lastDialog(w);
    ok(w.forms().length === 1 && !sentOk(w).length && d.title === '上次那筆已經收到' && d.text.includes(`上次那筆（單號 ${id}）已經收到`) && d.text.includes('可以當新的一筆送出') && !d.text.includes('撤回'),
      `★${tag}：填的是另一筆 → 新文字（不叫他撤回原單）`, [w.toasts, d, p.msg()]);
    ok(J(d.actions) === J(CARRIED) && J(d.primary) === J(['去看原單']) && d.text.includes('兩張都會付款') === (type === 'unitpay'), `${tag}：多一個「另送一張」；只有單位請款寫兩張都會付款`, d);
    ok(marker(type) === null && p.msg().includes('已換成新的一張'), `${tag}：按下後清記號、留在畫面`, [p.msg(), marker(type)]);
    if (type === 'personnel') ok(p.q('#f-subject').value === 'DZY922' && p.q('#f-reason').textContent === '第二位的調薪', `${tag}：畫面內容保留`, p.q('#f-reason').textContent);
    else if (type === 'unitpay') ok(p.q('#f-amount').value === '1234', `${tag}：畫面內容保留`, p.q('#f-amount').value);
    if (type === 'unitpay') await p.photo();
    if (type === 'travel') { await p.photo('[data-role="tv-item"] [data-role="photo-file"]'); await sleep(700); }
    await p.send();
    ok(w.forms().length === 2 && w.sent[w.sent.length - 1].client_id !== w.sent[0].client_id && w.sent[w.sent.length - 1].retry === undefined && sentOk(w).length === 1,
      `★${tag}：換新 client_id、成功建第二張`, [w.forms().length, w.sent.map((s) => s.client_id), w.toasts, p.msg()]);
  }
}
{
  // 個人代墊的對話框不變（記號帶出來的也一樣）
  let { w, p } = await start('advance', {});
  await fillAdv(p);
  w.plan = ['lost'];
  await p.send();
  purgeLogoutDrafts(localStorage, UID); p.stop();
  p = await open(w);
  await fillAdv(p, '999');
  w.answers = ['ok', null];
  await p.send();
  ok(lastDialog(w).title === '這筆已用不同內容送過' && J(lastDialog(w).actions) === J(['放棄這筆', '以新內容另送一張']), 'a・個人代墊：對話框不變', lastDialog(w));
}
{
  // 不是記號帶出來的單位請款衝突（同一畫面第一次送就被回衝突）：原本的文字
  const { w, p } = await start('unitpay', {});
  await fillUnit(p);
  w.plan = [{ ok: false, error: 'duplicate_mismatch', data: { id: 'APV-261229-001', status: 'signing' } }];
  w.answers = ['ok', null];
  await p.send();
  ok(lastDialog(w).title === '這筆已用不同內容送過' && lastDialog(w).text.includes('撤回原單') && J(lastDialog(w).actions) === J(CARRIED), 'e・單位請款（非記號帶出）：文字不變', lastDialog(w));
}
{
  // e・差旅同一畫面
  const { w, p } = await lost('travel', { on: ALL });
  await p.click('[data-role="tv-item"] [data-remove="0"]');   // 原收據已綁在原單，換一張
  await p.photo('[data-role="tv-item"] [data-role="photo-file"]');
  p.set('[data-f="desc"]', '改過的事由');
  await sleep(700);
  w.plan = [{ ok: false, error: 'duplicate_mismatch', data: { id: w.forms()[0].id, status: 'signing' } }];
  w.answers = ['ok', null];
  await p.send();
  ok(w.sent.length === 2 && w.sent[1].client_id === w.sent[0].client_id && lastDialog(w).title === '這筆已用不同內容送過' && J(lastDialog(w).actions) === J(['留在這裡', '去看原單']),
    '★e・差旅：同一畫面直接改再送 → 只有兩個按鈕', [p.msg(), lastDialog(w)]);
}

// ===== b／c. 記號只認 24 小時；沒有 at 的舊記號不認 =====
const age = (type, ms) => { const m = marker(type); if (ms === null) delete m.at; else m.at = Date.now() - ms; mem.set(keyOf('unsure', type), J(m)); };
const HOUR = 3600 * 1000;
for (const [label, ms] of [['b・超過 24 小時', 25 * HOUR], ['c・沒有 at 的舊記號', null]]) {
  let { w, p } = await lost('personnel', {});
  ok(typeof marker('personnel').at === 'number' && Date.now() - marker('personnel').at < 60000, `${label}：記號有存時間`, marker('personnel'));
  age('personnel', ms);
  p = await p.reload('personnel');
  ok(!p.note().includes('不確定') && marker('personnel') === null, `★${label}：不提醒、清掉`, [p.note(), marker('personnel')]);
  fillLeave(p, '另一件事');
  await p.send();
  ok(w.sent[1].client_id !== w.sent[0].client_id && w.sent[1].retry === undefined && w.forms().length === 2, `★${label}：新的 client_id`, w.sent.map((s) => [s.client_id, s.retry]));
}
{
  let { w, p } = await lost('personnel', {});
  age('personnel', 23 * HOUR);
  p = await p.reload('personnel');
  fillLeave(p);
  await p.send();
  ok(w.sent[1].client_id === w.sent[0].client_id && w.forms().length === 1, 'b：23 小時的記號照用', w.sent.map((s) => s.client_id));
}
{
  // 分頁一直開著超過一天：手上就是那個 client_id，改過內容仍不能顯示已送出
  const { w, p } = await lost('personnel', {});
  age('personnel', 25 * HOUR);
  p.set('#f-reason', '改過的原因');
  w.answers = ['ok', null];
  await p.send();
  ok(!sentOk(w).length && w.sent[1].client_id === w.sent[0].client_id && lastDialog(w).title === '這筆已用不同內容送過', 'b：同一畫面放超過一天再改內容送 → 仍不當成功', [w.toasts, lastDialog(w)]);
}

// ===== d. A 沒送到 → 改成 B 送出但回應遺失 → B 原樣再送 =====
for (const on of [ALL, undefined]) {
  const { w, p } = await lost('personnel', { on }, 'drop');
  p.set('#f-reason', '改成 B');
  w.plan = ['lost'];
  await p.send();
  await p.send();
  const tag = `d・開關${on ? '開' : '關'}`;
  ok(w.forms().length === 1 && w.sent.length === 3 && w.sent[2].retry === true, `${tag}：第三次回原單、只有一張`, [w.forms().length, w.sent.length, p.msg()]);
  if (on) ok(w.got[w.got.length - 1].data.compared === true && sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了') && lastDialog(w).title.startsWith('確認送出') && marker('personnel') === null,
    `★${tag}：後端比過相同 → 已送出、不跳衝突`, [w.toasts, lastDialog(w), marker('personnel')]);
  else ok(w.got[w.got.length - 1].data.compared === undefined && !sentOk(w).length && lastDialog(w).title === '這筆已用不同內容送過' && J(lastDialog(w).actions) === J(['留在這裡', '去看原單']),
    `★${tag}：後端沒比 → 同修前（衝突對話框）`, [w.toasts, lastDialog(w)]);
}

// ===== 差旅確定沒建單的錯誤碼：第一次就回 → 不留記號；之前就不確定 → 留著 =====
for (const code of ['trip_refresh', 'trip_unavailable']) {
  const { w } = await lost('travel', {}, { ok: false, error: code });
  ok(w.sent.length === 1 && marker('travel') === null, `${code}：第一次就回（確定沒建單）→ 不留記號`, [w.sent.length, marker('travel')]);
  const x = await lost('travel', {});
  await x.p.tab('unitpay'); await x.p.tab('travel');
  await x.p.photo('[data-role="tv-item"] [data-role="photo-file"]');
  await sleep(700);
  x.w.plan = [{ ok: false, error: code }];
  await x.p.send();
  ok(x.w.sent.length === 2 && marker('travel') && marker('travel').cid === x.w.sent[0].client_id, `${code}：之前逾時過 → 記號留著`, [x.w.sent.length, marker('travel')]);
}

// ===== 4. 觀察項 B：送出中切走再切回、回應是衝突 → 按鈕要在 =====
for (const type of ['unitpay', 'advance']) {
  const { w, p } = await start(type, {});
  await (type === 'unitpay' ? fillUnit : fillAdv)(p);
  await sleep(450);
  let release;
  const base = w.api;
  w.api = base;
  w.plan = ['hold'];
  await p.send();
  await p.tab(type === 'unitpay' ? 'advance' : 'unitpay');
  await p.tab(type);
  // 後端那邊先有一張同 client_id、內容不同的單（例如另一個分頁），放行後回衝突
  const first = w.sent[0];
  const other = JSON.parse(J(first));
  other.body.amount += 1;
  post(w.app, w.who, 'apvSubmit', other);
  if (type === 'unitpay') w.app.props.APV_DUP_CHECK_TYPES = 'unitpay';
  release = w.held.shift();
  release();
  await tick();
  ok(p.all('[data-role="adv-entry"][data-status="conflict"]').length === 1, `B・${type}：切回來看到那一筆是未送出`, p.text().slice(0, 300));
  ok(!!p.q('[data-act="renew-entry"]') && !!p.q('[data-act="drop-entry"]'), `★B・${type}：衝突的按鈕有出現`, p.q('[data-role="form"]').textContent);
}

// ===== 5. 觀察項 A：逾時後登出／登入過期清掉草稿，再送不多開一張 =====
{
  for (const [on, label] of [[undefined, '關'], [ALL, '開']]) {
    let { w, p } = await lost('unitpay', { on });
    w.sameSha = 'same-invoice';
    ({ w, p } = await start('unitpay', { on }));
    w.sameSha = 'same-invoice';
    await fillUnit(p);
    await sleep(450);
    w.plan = ['lost'];
    await p.send();
    ok(purgeLogoutDrafts(localStorage, UID) > 0 && draft('unitpay') === null && marker('unitpay'), `A・開關${label}：登出清掉草稿，記號留著`, [draft('unitpay'), marker('unitpay')]);
    p.stop();
    p = await open(w, 'unitpay');
    ok(p.note().includes('不確定有沒有成功'), `A・開關${label}：重新登入後提醒`, p.note());
    await fillUnit(p);
    await p.send();
    ok(w.forms().length === 1 && w.sent[1].client_id === w.sent[0].client_id && sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了'), `★A・開關${label}：照原樣重填再送 → 回原單、不多一張`, [w.forms().length, w.toasts, p.msg()]);
  }
}
{
  // 個人代墊：逾時 → 再按拿到登入過期 → 登出清草稿
  const { w, p } = await start('advance', {});
  await fillAdv(p);
  w.plan = ['lost'];
  await p.send();
  w.plan = [{ ok: false, error: 'unauthorized' }];
  await p.send();
  ok(marker('advance') && marker('advance').cid === w.sent[0].client_id, 'A：逾時後遇到登入過期 → 記號留著', marker('advance'));
  purgeLogoutDrafts(localStorage, UID); p.stop();
  const p2 = await open(w);
  await fillAdv(p2);
  w.answers = ['ok', null];
  await p2.send();
  ok(w.forms().length === 1 && w.sent[2].client_id === w.sent[0].client_id && lastDialog(w).title === '這筆已用不同內容送過' && !sentOk(w).length,
    '★A：個人代墊重登後重填（照片重拍）→ 用原 client_id、不默默多一張', [w.forms().length, w.dialogs.map((d) => d.title)]);
}
{
  // 等回應時被登出，回應後來才到
  const { w, p } = await start('advance', {});
  await fillAdv(p);
  w.plan = ['hold'];
  await p.send();
  purgeLogoutDrafts(localStorage, UID); p.stop();
  w.held.shift()();
  await tick();
  ok(marker('advance') && marker('advance').cid === w.sent[0].client_id && w.forms().length === 1, 'A：送出中被登出，回應到了沒人看到 → 記號留著', marker('advance'));
}
{
  // 第一次就登入過期＝沒收到，不留記號
  const { w, p } = await start('advance', {});
  await fillAdv(p);
  w.plan = [{ ok: false, error: 'unauthorized' }];
  await p.send();
  ok(marker('advance') === null, '第一次就登入過期（確定沒收到）→ 不留記號', marker('advance'));
}
{
  // 「我查過了，這是新的一筆」
  let { w, p } = await lost('personnel', {});
  p = await p.reload('personnel');
  await p.click('[data-act="forget-unsure"]');
  ok(marker('personnel') === null && !p.note().includes('不確定'), '按「我查過了，這是新的一筆」→ 清記號、提醒收掉', p.note());
  fillLeave(p, '另一件事');
  await p.send();
  ok(w.sent[1].client_id !== w.sent[0].client_id && w.sent[1].retry === undefined && w.forms().length === 2, '之後是新的 client_id', w.sent.map((s) => s.client_id));
}
for (const type of ['unitpay', 'personnel', 'travel']) {
  // 確定沒收到 → 記號清掉
  const { w } = await lost(type, {}, { ok: false, error: 'bad_request', data: { message: '欄位錯了' } });
  ok(w.sent.length === 1 && marker(type) === null, `${type}：後端回欄位錯（確定沒收到）→ 不留記號`, marker(type));
}
for (const type of ['unitpay', 'personnel', 'travel']) {
  // 正常送出：payload 鍵不變、不留記號
  const { w, p } = await start(type, {});
  await FILL[type](p, w);
  await p.send();
  const keys = J(Object.keys(w.sent[0]).sort());
  ok(w.forms().length === 1 && keys === J(type === 'travel' ? ['body', 'client_id', 'files', 'type'] : ['body', 'client_id', 'files', 'type']) && marker(type) === null && /^已送出，單號 APV-[\d-]+$/.test(w.toasts[0]),
    `${type}：正常送出的 payload、提示不變、不留記號`, [keys, w.toasts, p.msg()]);
}

// ===== 6. 原單已撤回：內容沒改再送，不顯示「已送出」 =====
function withdraw(w) {
  const f = w.forms()[0];
  const g = post(w.app, 'admin', 'apvGet', { id: f.id }).data.form;
  const r = post(w.app, w.who, 'apvWithdraw', { id: f.id, rev: g.rev, step: g.step });
  if (!r.ok) throw new Error('withdraw ' + J(r));
  return f.id;
}
for (const type of ['personnel', 'travel']) {
  for (const on of [undefined, ALL]) {
    const { w, p } = await lost(type, { on });
    const id = withdraw(w);
    w.answers = ['ok', null];
    await p.send();
    const d = lastDialog(w);
    const tag = `${type}・開關${on ? '開' : '關'}`;
    ok(!sentOk(w).length && d.title === '原單已經撤回' && d.text.includes(id) && p.msg() === `單號 ${id} 已經撤回，這次沒有送出`, `★${tag}：原單撤回後重送 → 不顯示已送出`, [w.toasts, d, p.msg()]);
    ok(J(d.actions) === J(['去看原單', '以這份內容送新的一張']) && J(d.primary) === J(['以這份內容送新的一張']), `${tag}：撤回時主按鈕是送新的一張`, d);
    w.answers = ['ok', 'new'];
    await p.send();
    ok(marker(type) === null && p.msg().includes('已換成新的一張'), `${tag}：選送新的一張 → 換新`, p.msg());
    if (type === 'personnel') {
      ok(w.pads >= 2 && draft('personnel') === null && p.q('#f-reason').textContent === '測試原因', `${tag}：簽名板重開、內容還在、沒寫進草稿`, [w.pads, draft('personnel')]);
      await p.send();
      ok(w.forms().length === 2 && w.sent[w.sent.length - 1].client_id !== w.sent[0].client_id, `${tag}：新單建成`, w.forms().map((f) => f.status));
    } else ok(!p.all('[data-role="photo-list"] img').length, `${tag}：收據清空`, p.text().slice(-200));
  }
}
{
  // 單張個人代墊：撤回後同一畫面重送
  const { w, p } = await start('advance', {});
  await fillAdv(p);
  w.plan = ['lost'];
  await p.send();
  const id = withdraw(w);
  w.answers = ['ok', null];
  await p.send();
  ok(!sentOk(w).length && lastDialog(w).title === '原單已經撤回' && draft('advance').batch[0].was === 'withdrawn', '★個人代墊（同一畫面）：原單撤回後重送 → 不顯示已送出', [w.toasts, draft('advance')]);
  const p2 = await p.reload();
  const btns = p2.all('[data-role="conflict-actions"] button').map((b) => b.textContent.trim());
  ok(J(btns) === J(['以這份內容送新的一張', '去看原單', '放棄這筆']) && p2.text().includes('原單已經撤回'), '重新整理後仍是未送出、按鈕照撤回版', [btns, id]);
}
for (const type of ['advance', 'unitpay']) {
  // 鎖住畫面（重新整理後再問）：原單撤回
  const { w, p } = await start(type, {});
  await (type === 'advance' ? fillAdv : fillUnit)(p);
  w.plan = ['lost'];
  await p.send();
  const id = withdraw(w);
  const p2 = await p.reload(type);
  await p2.send();
  ok(!sentOk(w).length && !w.navs.includes('mine') && p2.msg().includes(`單號 ${id} 已經撤回`) && !!p2.q('[data-act="renew-entry"]') && p2.text().includes('以這份內容送新的一張'),
    `★${type}（鎖住畫面）：原單撤回 → 不顯示已送出、給送新的一張`, [w.toasts, p2.msg()]);
  await p2.click('[data-act="renew-entry"]');
  await p2.photo();
  await p2.send();
  ok(w.forms().length === 2 && w.sent[w.sent.length - 1].client_id !== w.sent[0].client_id, `${type}：送新的一張成功`, w.forms().map((f) => f.status));
}
for (const type of ['advance', 'unitpay', 'personnel']) {
  // 回應回來時已經換了畫面
  const { w, p } = await start(type, {});
  if (type === 'advance') await fillAdv(p); else await FILL[type](p, w);
  w.plan = ['lost'];
  await p.send();
  withdraw(w);
  w.plan = ['hold'];
  if (type === 'personnel') await p.send();
  else {
    if (type === 'advance') await p.send();
    else await p.send();
  }
  await p.tab(type === 'unitpay' ? 'advance' : 'unitpay');
  w.held.shift()();
  await tick();
  ok(!sentOk(w).length && w.toasts.some((t) => t.includes('已經撤回，這次沒有送出')), `${type}：回應到時已換畫面、原單撤回 → 提示沒有送出`, w.toasts);
}

// ===== 7. 觀察項 C：只有一筆時不寫「第 1 筆」 =====
{
  const { w, p } = await start('unitpay', {});
  await fillUnit(p);
  w.plan = ['lost'];
  await p.send();
  ok(p.text().includes('這一筆') && !p.text().includes('第 1 筆') && p.q('[data-role="send-btn"]').textContent === '重送', '★C：單張鎖住畫面寫「這一筆」、按鈕「重送」', p.text().slice(0, 200));
  w.plan = ['lost', 'lost'];
  await p.send();
  const d = lastDialog(w);
  ok(d.title === '確認送出單位請款？' && !d.text.includes('第 1 筆') && !d.text.includes('1 筆'), 'C：確認框不寫「1 筆」「第 1 筆」', d);
  ok(!p.msg().includes('1 筆'), 'C：沒成功的訊息不寫「1 筆」', p.msg());
  await p.click('[data-act="clear-draft"]');
  ok(w.confirms[0].startsWith('這一筆不確定有沒有送出') && marker('unitpay') === null && draft('unitpay') === null, 'C：清除草稿的提醒；清草稿同時清記號', w.confirms);
}
{
  const { w, p } = await start('advance', {});
  await fillAdv(p);
  w.plan = ['lost'];
  await p.send();
  const p2 = await p.reload();
  ok(p2.note().includes('沒送完的那一筆') && p2.text().includes('這一筆') && !p2.text().includes('第 1 筆'), 'C：個人代墊重新整理後也不寫「第 1 筆」', p2.note());
}

// ── 費用日期（spend_date，2027-01-01）：必填、不預設今天、放在希望付款日前面；舊草稿、舊快照、舊單 ──
const DATE_ERR = '請選費用日期';
{
  const w = world({ on: ALL });
  let p = await open(w, 'unitpay');
  const ids = p.all('input').map((x) => x.getAttribute('id'));
  ok(p.q('#f-date').value === '' && p.text().includes('費用日期') && p.text().includes('費用實際發生的那天') && ids.indexOf('f-date') !== -1 && ids.indexOf('f-date') < ids.indexOf('f-pdate'),
    '費用日期：空白（不帶今天）、有說明、在希望付款日前面', [p.q('#f-date').value, ids]);
  p.set('#f-amount', '8600'); p.set('#f-pdate', '2026-12-25'); p.set('#f-vname', '範例冷凍行'); p.set('#f-desc', '測試維修'); await p.photo();
  await p.send();
  ok(p.msg() === DATE_ERR && w.sent.length === 0, '沒填費用日期 → 擋在前端', [p.msg(), w.sent.length]);
  p.set('#f-date', '2027-03-04');   // 未來日期也可以
  p = await p.reload('unitpay');
  ok(p.q('#f-date').value === '2027-03-04', '草稿帶回費用日期', draft('unitpay'));
  await p.photo();
  await p.send();
  ok(w.sent.length === 1 && w.sent[0].body.spend_date === '2027-03-04' && w.sent[0].body.pay_date === '2026-12-25' && JSON.parse(w.forms()[0].body_json).spend_date === '2027-03-04', '送出帶 spend_date、後端存下', w.sent);
  p.stop();
}
{
  const w = world({ on: ALL });
  const legacy = J({ pay_date: '2026-12-25', category: 'repair', amount: '8600', desc: '測試維修', vendor_name: '範例冷凍行' });
  mem.set(`dzy.u.${UID}.apv_draft_unitpay`, legacy);
  let p = await open(w, 'unitpay');
  ok(p.q('#f-amount').value === '' && p.q('[data-role="old-unsure"]') && mem.get(`dzy.u.${UID}.apv_draft_unitpay`) === legacy, '舊畫面那組的草稿：不接手、只提醒、原封不動', p.q('#f-amount').value);
  p.stop();
  // 舊格式（沒有費用日期）本身仍讀得了
  mem.set(`dzy.u.${UID}.apv_draft_unitpay_v2`, legacy);
  p = await open(w, 'unitpay');
  ok(p.q('#f-date').value === '' && p.q('#f-amount').value === '8600', '舊版存的草稿：其他欄位帶回、費用日期空白要補', p.q('#f-date').value);
  await p.photo();
  await p.send();
  ok(p.msg() === DATE_ERR && w.sent.length === 0, '補填前不能送', p.msg());
  p.stop();
}
{
  // 舊畫面送到一半（結果不明）就重新整理換成新畫面：鎖住那筆沒有費用日期，仍要能再問
  const w = world({ on: ALL });
  let p = await open(w, 'unitpay');
  await fillUnit(p);
  w.plan = ['lost'];
  await p.send();
  const d = draft('unitpay');
  delete d.batch[0].spend_date;
  // 舊畫面只寫得出原本那組鍵：草稿與記號整組放回去
  const mark = marker('unitpay'), v2 = [mem.get(`dzy.u.${UID}.apv_draft_unitpay_v2`), mem.get(`dzy.u.${UID}.apv_unsure_unitpay_v2`)];
  ['draft', 'unsure'].forEach((k) => mem.delete(`dzy.u.${UID}.apv_${k}_unitpay_v2`));
  mem.set(`dzy.u.${UID}.apv_draft_unitpay`, J(d));
  mem.set(`dzy.u.${UID}.apv_unsure_unitpay`, J(mark));
  p.stop();
  const old = J([mem.get(`dzy.u.${UID}.apv_draft_unitpay`), mem.get(`dzy.u.${UID}.apv_unsure_unitpay`)]);
  p = await open(w, 'unitpay');
  ok(!p.text().includes('費用日期—') && p.q('#f-date') && p.q('#f-amount').value === '' && p.q('[data-role="old-unsure"]') && w.sent.length === 1
    && J([mem.get(`dzy.u.${UID}.apv_draft_unitpay`), mem.get(`dzy.u.${UID}.apv_unsure_unitpay`)]) === old, '舊畫面送到一半：新畫面不接手、只提醒、舊組原封不動', p.text().slice(0, 200));
  p.stop();
  // 缺費用日期的鎖定快照本身仍能再問（放在新版那組）
  mem.delete(`dzy.u.${UID}.apv_draft_unitpay`); mem.delete(`dzy.u.${UID}.apv_unsure_unitpay`);
  mem.set(`dzy.u.${UID}.apv_draft_unitpay_v2`, J(d));
  mem.set(`dzy.u.${UID}.apv_unsure_unitpay_v2`, v2[1]);
  p = await open(w, 'unitpay');
  ok(p.text().includes('費用日期—') && !p.q('#f-date'), '鎖住畫面：舊快照的費用日期顯示「—」', p.text().slice(0, 200));
  await p.send();
  const last = w.sent[w.sent.length - 1];
  ok(!Object.prototype.hasOwnProperty.call(last.body, 'spend_date') && last.client_id === w.sent[0].client_id && w.forms().length === 1 && w.navs[w.navs.length - 1] === 'mine',
    '不要求補填、用原 client_id 問到原單、不多開', [last, p.msg(), w.navs]);
  p.stop();
}
for (const on of ['', ALL]) {
  // 記號帶出來的同一個 client_id，只改費用日期：開關開＝後端比、關＝前端指紋認出來；都不能當成已送出
  const w = world({ on });
  let p = await open(w, 'unitpay');
  await fillUnit(p);
  w.plan = ['lost'];
  await p.send();
  purgeLogoutDrafts(localStorage, UID);
  p.stop();
  p = await open(w, 'unitpay');
  await fillUnit(p);
  p.set('#f-date', '2026-12-21');
  w.answers = ['ok', null];   // 確認送出 → 衝突對話框按「留在這裡」
  await p.send();
  ok(w.dialogs.length && J(lastDialog(w).actions) === J(CARRIED) && lastDialog(w).text.includes('沒有送出') && sentOk(w).length === 0 && w.forms().length === 1,
    `只改費用日期（開關${on ? '開' : '關'}）→ 衝突對話框、不靜默當成功`, [lastDialog(w), w.toasts]);
  p.stop();
}
{
  // 改完再送：舊單空白要補；有日期的帶出來
  const w = world({ on: ALL });
  const id = 'APV-990101-001';
  const form = (b) => ({ ok: true, data: { form: { id, type: 'unitpay', rev: 1, step: null, status: 'rejected', can: { resubmit: true }, files: [], body: b } } });
  const b = { pay_date: '2026-12-25', category: 'repair', amount: 8600, desc: '測試維修', vendor_name: '範例冷凍行' };
  const api = w.api;
  let reply = form(b);
  w.api = async (m, action, payload) => (action === 'apvGet' ? reply : api(m, action, payload));
  let p = await open(w, null, { resubmit: id });
  ok(p.q('#f-date') && p.q('#f-date').value === '', '舊單改完再送：費用日期空白', p.text().slice(0, 100));
  await p.photo();
  await p.click('[data-act="send"]');
  ok(p.msg() === DATE_ERR, '舊單要補填才能送', p.msg());
  p.stop();
  reply = form(Object.assign({ spend_date: '2026-12-02' }, b));
  p = await open(w, null, { resubmit: id });
  ok(p.q('#f-date').value === '2026-12-02', '有費用日期的單改完再送：帶出來', p.q('#f-date').value);
  p.stop();
}
{
  const cards = await import('../modules/approvals/cards.js');
  const f = (extra) => ({ id: 'APV-990101-002', type: 'unitpay', status: 'signing', rev: 1, step: 0, amount: 8600, sender: { emp: 'DZY902', name: '測試甲' }, files: [], route: { steps: [] },
    body: Object.assign({ pay_date: '2026-12-25', category: 'repair', amount: 8600, desc: '測試維修', vendor_name: '範例冷凍行' }, extra) });
  for (const [name, html] of [['明細', (x) => cards.detailHtml({ form: x, events: [] }, esc, fmt)], ['面板', (x) => cards.panelHtml(x, { form: x, events: [] }, 'sign', esc, fmt, {})]]) {
    const a = html(f({ spend_date: '2026-12-03' })), b = html(f({}));
    ok(a.includes('費用日期') && a.includes('2026-12-03') && a.indexOf('費用日期') < a.indexOf('希望付款日'), `${name}：費用日期在希望付款日前面`, a.slice(0, 400));
    ok(!b.includes('費用日期') && b.includes('希望付款日'), `${name}：舊單不列費用日期`);
  }
}

done();
process.exit(0);
