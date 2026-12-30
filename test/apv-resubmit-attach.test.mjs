// node test/apv-resubmit-attach.test.mjs —— 送出結果不明後重送：只換照片、改了金額又失敗，都不可以顯示「已送出」（2026-12-30）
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

const canvasOf = () => { let tag = ''; return { getContext: () => ({ drawImage: (src) => { tag = src.tag || ''; } }), toBlob: (cb) => cb({ size: 10, tag }) }; };
globalThis.document = { createElement: (t) => (t === 'canvas' ? canvasOf() : new El(t)), getElementById: () => ({}) };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), get length() { return mem.size; }, key: (i) => Array.from(mem.keys())[i] };
globalThis.createImageBitmap = async (f) => ({ width: 100, height: 100, tag: f.tag });
globalThis.FileReader = class { readAsDataURL(b) { this.result = `data:image/jpeg;base64,${Buffer.from(b.tag || '').toString('base64')}`; queueMicrotask(() => this.onload()); } };
const shot = (tag) => ({ name: 'r.jpg', tag, arrayBuffer: async () => new TextEncoder().encode(`original:${tag}`).buffer });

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
  globalThis.fetch = async (url, init) => ({ json: async () => {
    if (!/apv-file-put$/.test(url)) return { ok: false };
    const { kind, b64 } = JSON.parse(init.body);
    const sha = crypto.createHash('sha256').update(b64).digest('hex');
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
    async photo(tag = 'A', sel = type === 'travel' ? '[data-role="tv-item"] [data-role="photo-file"]' : '[data-role="photo-file"]') { const x = q(sel); x.files = [shot(tag)]; x.value = ''; x.fire('change'); await tick(); },
    async click(sel) { q(sel).click(); await tick(); },
    async tab(t) { type = t; await p.click(`[data-type="${t}"]`); await tick(); },
    async remove() { await p.click('[data-remove="0"]'); },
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

const HR = 'DZY911';   // 人資：可以替別人送、附紙本簽名照
const NAME = { unitpay: '單位請款', personnel: '人事紙本簽名照', travel: '差旅' };
const TYPES3 = Object.keys(NAME);
/** 填三種單；tag＝附的是哪一張照片 */
const PUT = {
  async unitpay(p, tag, amount = '8600') { p.set('#f-amount', amount); p.set('#f-pdate', '2026-12-25'); p.set('#f-vname', '範例冷凍行'); p.set('#f-desc', '測試維修'); await p.photo(tag); },
  async personnel(p, tag) { await p.choose('#f-mode-other'); await p.choose('#f-sm-paper'); p.set('#f-subject', 'DZY927'); p.set('#f-eff', '2026-12-31'); p.set('#f-reason', '測試原因'); await p.photo(tag); },
  async travel(p, tag) {
    if (!p.q('[data-role="tv-item"]')) { p.set('[data-f="desc"]', '測試出差'); await p.click('[data-act="add-park"]'); p.set('[data-f="paid"]', '120'); }   // 草稿帶回來的那一筆只要重附收據
    await p.photo(tag); await sleep(700);
  }
};
const optsOf = (type, on) => ({ on, who: type === 'personnel' ? HR : undefined });
/** 第一次送出：後端收下、回應丟掉（照片 A） */
async function firstLost(type, on) {
  const { w, p } = await start(type, optsOf(type, on));
  await PUT[type](p, 'A');
  await sleep(450);
  w.plan = ['lost'];
  await p.send();
  if (w.forms().length !== 1) throw new Error(`${type} 首送沒建單 ${p.msg()} ${p.text().slice(-300)}`);
  return { w, p };
}
/** 離開再回來：單位請款要登出（草稿清掉）才填得到欄位，其他兩種重新整理 */
async function comeBack(w, p, type) {
  if (type !== 'unitpay') return p.reload(type);
  purgeLogoutDrafts(localStorage, UID); p.stop();
  return open(w, type);
}
const filesOfForm = (w) => J(rowsOf(w.app, 'apv_forms')[0].body_json) + J(rowsOf(w.app, 'apv_revisions')[0].files_json);
const notClaimed = (w) => !sentOk(w).length && !w.navs.includes('mine');
const state = (w, p) => [w.forms().length, w.toasts, w.dialogs.map((d) => d.title), p.q('[data-role="send-msg"]') && p.msg()];
/** 鎖住那一筆列成「沒送出」 */
const lockedConflict = (w, p) => !!p.q('[data-role="adv-entry"][data-status="conflict"]') && !!p.q('[data-act="see-entry"]') && !!p.q('[data-act="renew-entry"]');

for (const on of [undefined, ALL]) {
  const sw = `開關${on ? '全開' : '未設'}`;
  for (const type of TYPES3) {
    const tag = `${NAME[type]}・${sw}`;
    // ── 只換照片重送（離開再回來）
    {
      let { w, p } = await firstLost(type, on);
      const before = filesOfForm(w);
      p = await comeBack(w, p, type);
      await PUT[type](p, 'B');
      w.answers = ['ok', null];
      await p.send();
      ok(w.sent.length === 2 && w.sent[1].client_id === w.sent[0].client_id && w.sent[1].retry === true, `${tag}・換照片：同一個 client_id＋retry`, w.sent.map((s) => [s.client_id, s.retry]));
      ok(notClaimed(w) && lastDialog(w).title === '上次那筆已經收到' && w.forms().length === 1 && filesOfForm(w) === before, `★${tag}・只換照片重送 → 不顯示已送出、原單不動`, state(w, p));
      ok(!!marker(type), `${tag}・換照片：記號留著`, marker(type));
      w.answers = ['ok', null];
      await p.send();
      ok(notClaimed(w) && lastDialog(w).title === '上次那筆已經收到', `${tag}・換照片：「留在這裡」後再按一次，仍不當成功`, state(w, p));
    }
    // ── 只換照片重送（同一畫面移除再重附；單位請款逾時後畫面鎖住、沒有這條路）
    if (type !== 'unitpay') {
      const { w, p } = await firstLost(type, on);
      await p.remove(); await PUT[type](p, 'B');
      w.answers = ['ok', null];
      await p.send();
      ok(w.sent.length === 2 && notClaimed(w) && lastDialog(w).title === '這筆已用不同內容送過' && w.forms().length === 1, `★${tag}・同一畫面移除換一張 → 不顯示已送出`, state(w, p));
    }
    // ── 重附同一張
    if (type !== 'travel') {
      let { w, p } = await firstLost(type, on);
      p = await comeBack(w, p, type);
      await PUT[type](p, 'A');
      await p.send();
      ok(w.forms().length === 1 && sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了') && marker(type) === null, `★${tag}・重附同一張 → 回原單、不多開`, state(w, p));
    } else {
      // 差旅：同一張收據重附會被後端試算擋下（寫原單號），送不出去＝改版前就是這樣，不是這次改的
      let { w, p } = await firstLost(type, on);
      p = await comeBack(w, p, type);
      await PUT[type](p, 'A');
      await p.send();
      ok(w.sent.length === 1 && notClaimed(w) && w.forms().length === 1 && p.text().includes('同一張照片不能重複報') && p.text().includes(w.forms()[0].id), `${tag}・重附同一張 → 試算擋下並寫原單號、不多開`, state(w, p));
    }
    // ── 內容完全沒改的重送（同一畫面直接再按）
    if (type !== 'unitpay') {
      const { w, p } = await firstLost(type, on);
      await p.send();
      ok(w.forms().length === 1 && sentOk(w).length === 1 && sentOk(w)[0].includes('上次就收到了') && marker(type) === null, `★${tag}・完全沒改再按 → 回原單`, state(w, p));
    } else {
      let { w, p } = await firstLost(type, on);
      w.plan = ['drop', 'ok'];
      await p.send();
      ok(w.forms().length === 1 && w.toasts.some((t) => t === '已送出 1 張單') && marker(type) === null, `★${tag}・鎖住那筆原樣重送 → 回原單`, state(w, p));
      ({ w, p } = await firstLost(type, on));
      p = await p.reload(type);   // 草稿還在＝鎖住、沒有照片可帶
      await p.send();
      ok(w.forms().length === 1 && w.toasts.some((t) => t === '已送出 1 張單') && marker(type) === null, `★${tag}・重新整理後鎖住那筆原樣重送 → 回原單`, state(w, p));
    }
    // ── 第一次就成功
    {
      const { w, p } = await start(type, optsOf(type, on));
      await PUT[type](p, 'A');
      await p.send();
      ok(w.sent.length === 1 && w.forms().length === 1 && w.sent[0].retry === undefined && marker(type) === null && /^已送出，單號 APV-[\d-]+$/.test(w.toasts[0]) && w.navs.includes('mine')
        && J(Object.keys(w.sent[0]).sort()) === J(type === 'personnel' ? ['body', 'client_id', 'files', 'subject', 'type'] : ['body', 'client_id', 'files', 'type']), `${tag}・第一次就成功：不變`, [state(w, p), Object.keys(w.sent[0])]);
    }
  }
  // ── 單位請款：改了金額（或只換照片）重送又失敗 → 畫面鎖住 → 再按
  for (const second of ['lost', 'drop']) {
    for (const [what, amount, photo, reload] of [['改金額', '9999', 'A', false], ['只換照片', '8600', 'B', false], ['改金額再重新整理', '9999', 'A', true], ['改金額隔超過一天', '9999', 'A', 'late']]) {
      let { w, p } = await firstLost('unitpay', on);
      p = await comeBack(w, p, 'unitpay');
      await PUT.unitpay(p, photo, amount);
      w.plan = [second];
      w.answers = ['ok', null];
      await p.send();
      const tag = `單位請款・${sw}・${what}・第二次${second === 'lost' ? '回應丟掉' : '沒送到'}`;
      ok(!!p.q('[data-role="adv-entry"][data-status="unsure"]'), `${tag}：畫面鎖住`, p.text().slice(0, 200));
      if (reload) {
        if (reload === 'late') { const m = marker('unitpay'); m.at -= 25 * 3600 * 1000; mem.set(`dzy.u.${UID}.apv_unsure_unitpay`, J(m)); }
        p = await p.reload('unitpay');
      }
      w.answers = [];
      await p.send();
      ok(w.sent.length === 3 && notClaimed(w) && !w.toasts.some((t) => /已送出 1 張單/.test(t)) && w.forms().length === 1 && Number(w.forms()[0].amount) === 8600, `★${tag}：再送 → 不顯示已送出`, state(w, p));
      ok(!!p.q('[data-role="adv-entry"][data-status="conflict"]') && !!p.q('[data-act="renew-entry"]') && !!p.q('[data-act="see-entry"]') && p.text().includes(w.forms()[0].id), `${tag}：列成沒送出、給「去看原單／另送一張」`, p.text().slice(0, 400));
      ok(w.sent[w.sent.length - 1].retry === true && !!marker('unitpay'), `${tag}：帶 retry、記號留著`, [w.sent.map((s) => s.retry), marker('unitpay')]);
    }
  }
  // ── 單位請款：換了照片送出，回應回來前切到別的單種
  {
    let { w, p } = await firstLost('unitpay', on);
    p = await comeBack(w, p, 'unitpay');
    await PUT.unitpay(p, 'B');
    w.plan = ['hold'];
    await p.send();
    await p.tab('personnel');
    w.held.shift()();
    await tick();
    ok(!sentOk(w).length && w.toasts.some((t) => t.includes('已用不同內容送過')) && draft('unitpay').batch[0].status === 'conflict' && !!marker('unitpay'), `★單位請款・${sw}・換照片後切走：回應到了不顯示已送出`, [w.toasts, draft('unitpay'), marker('unitpay')]);
  }
}

// ── 舊格式記號（上線前留下的，沒記照片）
const oldMarker = (type) => { const m = marker(type); delete m.af; mem.set(`dzy.u.${UID}.apv_unsure_${type}`, J(m)); };
for (const on of [undefined, ALL]) {
  const sw = `開關${on ? '全開' : '未設'}`;
  for (const type of ['unitpay', 'personnel', 'travel']) {
    for (const photo of type === 'travel' ? ['B'] : ['A', 'B']) {
      let { w, p } = await firstLost(type, on);
      oldMarker(type);
      p = await comeBack(w, p, type);
      await PUT[type](p, photo);
      w.answers = ['ok', null];
      await p.send();
      const tag = `舊記號・${NAME[type]}・${sw}・照片 ${photo}`;
      if (on && (photo === 'A' || type === 'travel')) {   // 後端比過照片雜湊：相同就照它的；差旅換收據＝不同
        if (photo === 'A') ok(sentOk(w).length === 1 && w.forms().length === 1, `${tag}：後端比過相同 → 回原單`, state(w, p));
        else ok(notClaimed(w), `${tag}：不顯示已送出`, state(w, p));
      } else ok(notClaimed(w) && lastDialog(w).title === '上次那筆已經收到' && w.forms().length === 1, `★${tag}：拿不到舊照片指紋 → 不顯示已送出`, state(w, p));
    }
  }
  {
    // 舊記號＋鎖住的那一筆（沒有照片可帶）：舊記號認不出照片換過沒有 → 開關未設不宣告成功；全開時後端比得出相同
    let { w, p } = await firstLost('unitpay', on);
    oldMarker('unitpay');
    p = await p.reload('unitpay');
    await p.send();
    if (on) ok(w.forms().length === 1 && w.toasts.some((t) => t === '已送出 1 張單'), `舊記號・單位請款鎖住那筆・${sw}：後端比過相同 → 回原單`, state(w, p));
    else ok(notClaimed(w) && !w.toasts.some((t) => /已送出/.test(t.replace('請求逾時', ''))) && lockedConflict(w, p), `★舊記號・單位請款鎖住那筆・${sw}：不顯示已送出`, state(w, p));
  }
  {
    // 上線前的分頁換過照片又失敗（舊記號：指紋沒被改成 *）→ 上線後重新整理、按鎖住那一筆
    let { w, p } = await firstLost('unitpay', on);
    const first = marker('unitpay');
    p = await comeBack(w, p, 'unitpay');
    await PUT.unitpay(p, 'B');
    w.plan = ['drop'];
    await p.send();
    delete first.af; mem.set(`dzy.u.${UID}.apv_unsure_unitpay`, J(first));
    p = await p.reload('unitpay');
    w.answers = [];
    await p.send();
    ok(notClaimed(w) && lockedConflict(w, p), `★舊記號・換過照片・${sw}：重新整理後不顯示已送出`, state(w, p));
  }
}

// ── 只換照片、第二次又失敗之後：畫面上的狀態丟掉（只剩記號與草稿），再送都不可以顯示已送出
for (const on of [undefined, ALL]) {
  const sw = `開關${on ? '全開' : '未設'}`;
  for (const second of ['lost', 'drop']) {
    const how2 = second === 'lost' ? '回應丟掉' : '沒送到';
    // 單位請款：鎖住那一筆
    for (const how of ['重新整理', '切單種再切回', '送出中切走', '重新整理後送出中切走', '切單種後送出中切走']) {
      let { w, p } = await firstLost('unitpay', on);
      p = await comeBack(w, p, 'unitpay');
      await PUT.unitpay(p, 'B');
      w.plan = [second];
      await p.send();
      const tag = `只換照片・單位請款・${sw}・第二次${how2}・${how}`;
      if (!p.q('[data-role="adv-entry"][data-status="unsure"]')) throw new Error(`${tag} 沒鎖住 ${p.msg()}`);
      if (how.startsWith('重新整理')) p = await p.reload('unitpay');
      if (how.startsWith('切單種')) { await p.tab('personnel'); await p.tab('unitpay'); }
      const away = how.endsWith('送出中切走');
      if (away) w.plan = ['hold'];
      w.answers = [];
      await p.send();
      if (away) {
        await p.tab('personnel');
        w.held.shift()();
        await tick();
      }
      ok(w.sent.length === 3 && w.got[w.got.length - 1] && notClaimed(w) && !w.toasts.some((t) => /^已送出/.test(t)) && w.forms().length === 1, `★${tag}：不顯示已送出`, state(w, p));
      const d = draft('unitpay');
      ok(d && d.batch[0].status === 'conflict' && !!marker('unitpay'), `★${tag}：草稿留著（列成沒送出）、記號留著`, [d, marker('unitpay')]);
      if (away) await p.tab('unitpay');
      ok(lockedConflict(w, p), `${tag}：畫面給「去看原單／另送一張」`, p.text().slice(0, 300));
    }
    // 差旅、人事（單張，沒有鎖住畫面）：第二次換照片失敗 → 重整或切單種（照片重附）、或送出中切走
    for (const type of ['personnel', 'travel']) {
      for (const how of ['重新整理', '切單種再切回', '送出中切走', '重新整理後送出中切走']) {
        let { w, p } = await firstLost(type, on);
        await p.remove(); await PUT[type](p, 'B');
        w.plan = [second];
        w.answers = ['ok', null];
        await p.send();
        const tag = `只換照片・${NAME[type]}・${sw}・第二次${how2}・${how}`;
        if (how.startsWith('重新整理')) { p = await p.reload(type); await PUT[type](p, 'B'); }
        if (how.startsWith('切單種')) { await p.tab('unitpay'); await p.tab(type); await PUT[type](p, 'B'); }
        const away = how.endsWith('送出中切走');
        if (away) w.plan = ['hold'];
        const before = w.sent.length;
        w.answers = ['ok', null];
        await p.send();
        if (away) {
          await p.tab('unitpay');
          w.held.shift()();
          await tick();
        }
        ok(w.sent.length === before + 1 && notClaimed(w) && w.forms().length === 1 && !!marker(type), `★${tag}：不顯示已送出、記號留著`, [state(w, p), w.sent.length, before]);
      }
    }
  }
}

done();
process.exit(0);
