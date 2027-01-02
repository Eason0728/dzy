// node test/apv-adv-single-unsure.test.mjs —— 單張送出「結果不明」之後重新整理、切單種、離開畫面，再送不可多開一張
// 真前端（modules/approvals/views/submit.js 的 mountSubmit，跑在迷你 DOM 上）＋真後端（.gs 進 vm＋假試算表）。
// 「逾時但其實已收下」＝後端真的做完、回應丟掉，所以「不多一張」是後端實際行為。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, counter, post, rowsOf, upload } from './fixtures/apv-adv-harness.mjs';
import { El, parse } from './eng-minidom.mjs';

// ── 迷你 DOM 補上送單頁用到的部分 ─────────────────────────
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
def('checked', { get() { return this.hasAttribute('checked'); } });
def('disabled', { get() { return this.hasAttribute('disabled'); }, set(b) { if (b) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); } });
['querySelectorAll', 'closest'].forEach((k) => { const f = proto[k]; proto[k] = function (sel) { return f.call(this, String(sel).replace(/#([\w-]+)/g, '[id="$1"]')); }; });
proto.insertAdjacentHTML = function (where, html) {
  const nodes = parse(String(html)).children;
  if (where === 'beforeend') adopt(this, nodes);
  else if (where === 'beforebegin') adopt(this.parent, nodes, this.parent.children.indexOf(this));
  else throw new Error('不支援 ' + where);
};
proto.addEventListener = function (t, f) { (this.on || (this.on = {}))[t] = f; };
proto.removeEventListener = function (t) { if (this.on) delete this.on[t]; };
proto.fire = function (t) { for (let n = this; n; n = n.parent) if (n.on && n.on[t]) n.on[t]({ target: this }); };
proto.click = function () { if (!this.disabled) this.fire('click'); };

const canvas = { getContext: () => ({ drawImage() {} }), toBlob: (cb) => cb({ size: 10 }) };
globalThis.document = { createElement: (t) => (t === 'canvas' ? canvas : new El(t)), getElementById: () => ({}) };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.createImageBitmap = async () => ({ width: 100, height: 100 });
globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/jpeg;base64,AAAA'; queueMicrotask(() => this.onload()); } };

const { mountSubmit } = await import('../modules/approvals/views/submit.js');
const { esc, date } = await import('../platform/fmt.js');
const fmt = { datetime: (t) => String(t), esc, date };
const { ok, done } = counter();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => sleep(25);

const WHO = 'DZY902';                       // 店長：沒有費用歸屬單位可選 → 最一般的單張畫面
const TIMEOUT = { ok: false, error: '請求逾時，請稍後再試' };   // platform/api.js 逾時的回應形狀

/** 一個「瀏覽器」：後端、localStorage 在重開畫面之間保留 */
function world(opts = {}) {
  mem.clear();
  const app = freshApp({ v2: '1', people: peopleWith({}, []) });
  if (opts.cost) app.props.APV_ADV_COST_UNIT_ON = '1';
  const who = opts.who || WHO;
  const w = { app, who, plan: [], sent: [], toasts: [], navs: [], confirms: [], dialogs: [], answers: [], held: [] };
  w.forms = () => rowsOf(app, 'apv_forms');
  globalThis.fetch = async (url) => ({ json: async () => (/apv-file-put$/.test(url) ? { ok: true, data: { id: upload(app, who), bytes: 1 } } : { ok: false }) });
  const shape = (r) => { if (r.ok) return r; const rest = Object.assign({}, r); delete rest.ok; delete rest.error; return { ok: false, error: r.error, data: rest }; };
  w.api = async (_m, action, payload) => {
    const p = JSON.parse(J(payload || {}));
    if (action !== 'apvSubmit') return shape(post(app, who, action, p));
    w.sent.push(p);
    const step = w.plan.shift() || 'ok';
    if (typeof step === 'object') return step;
    if (step === 'drop') return TIMEOUT;
    if (step === 'hold') return new Promise((resolve) => w.held.push(() => resolve(shape(post(app, who, action, p)))));
    const r = shape(post(app, who, action, p));
    return step === 'lost' ? TIMEOUT : r;
  };
  return w;
}
/** 打開送單畫面（重新整理＝丟掉舊的、用同一個 localStorage 再開一次） */
async function open(w) {
  const el = new El('div');
  const ctx = {
    fmt, user: { id: 'u-single' }, params: {}, nav: (v) => w.navs.push(v), api: { call: w.api },
    ui: {
      loading: () => {}, toast: (t) => w.toasts.push(t), signaturePad: () => null,
      confirm: async (m) => { w.confirms.push(m); return true; },
      dialog: async (o) => { w.dialogs.push(o.title); return w.answers.length ? w.answers.shift() : 'ok'; }
    }
  };
  const stop = mountSubmit(el, ctx);
  await tick();
  const q = (s) => el.querySelector(s);
  const all = (s) => el.querySelectorAll(s);
  const p = {
    el, q, all, stop,
    set(sel, v) { const x = q(sel); x.value = v; x.fire('input'); },
    async photo() {
      const x = q('[data-role="photo-file"]');
      x.files = [{ name: 'r.jpg', size: 3, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(3) }) }];   // 上傳前會看檔頭，要有 size 與 slice
      x.value = '';
      x.fire('change');
      await tick();
    },
    async click(sel) { q(sel).click(); await tick(); },
    async tab(t) { await p.click(`[data-type="${t}"]`); },
    async send() { await p.click('[data-act="send"]'); },
    /** 使用者「再按一次送出」：畫面要是還有空的照片欄就照做（重拍一張），鎖住的畫面直接按 */
    async sendAgain() { if (q('[data-role="photo-file"]') && !all('[data-role="photo-list"] img').length) await p.photo(); await p.send(); },
    unsureRows: () => all('[data-role="adv-entry"][data-status="unsure"]'),
    inputs: () => all('[data-role="form"] input').length + all('[data-role="form"] textarea').length + all('[data-role="form"] select').length,
    msg: () => q('[data-role="send-msg"]').textContent,
    formText: () => q('[data-role="form"]').textContent,
    async reload() { await sleep(450); stop(); return open(w); }
  };
  return p;
}
async function fillAdvance(p, amount = '500', desc = '測試清潔用品') {
  p.set('#f-amount', amount);
  p.set('#f-date', '2026-12-10');
  p.set('#f-desc', desc);
  await p.photo();
}
async function fillUnitpay(p, amount = '8600') {
  p.set('#f-amount', amount);
  p.set('#f-date', '2026-12-20'); p.set('#f-pdate', '2026-12-25');
  p.set('#f-vname', '範例冷凍行');
  p.set('#f-desc', '測試維修');
  await p.photo();
}
// 單位請款：後端有能力旗標時草稿在 _v2 那組（lib.js UNITPAY_V2）
const draft = (type) => { const k = `dzy.u.u-single.apv_draft_${type}`; const v = mem.get(type === 'unitpay' && mem.has(`${k}_v2`) ? `${k}_v2` : k); return v ? JSON.parse(v) : null; };

const TYPES = [['advance', fillAdvance, '500', '測試清潔用品'], ['unitpay', fillUnitpay, '8,600', '測試維修']];
const AWAY = {
  重新整理: async (p) => p.reload(),
  切單種再切回: async (p, type) => { await p.tab(type === 'advance' ? 'unitpay' : 'advance'); await p.tab(type); return p; },
  離開送單頁再回來: async (p, _t, w) => { p.stop(); return open(w); }
};
async function start(w, type, fill, plan) {
  const p = await open(w);
  if (type !== 'advance') await p.tab(type);
  await fill(p);
  await sleep(450);                       // 草稿存好（實際使用時逾時要等十幾秒）
  w.plan = plan.slice();
  await p.send();
  return p;
}
/** 回到這個單種（重新整理／重開畫面預設停在個人代墊） */
async function back(p, type) { if (type !== 'advance') await p.tab(type); return p; }

// ===== 1. 逾時但其實已收下：離開再回來按送出，不可多一張 =====
for (const [type, fill, shown, desc] of TYPES) {
  for (const [how, away] of Object.entries(AWAY)) {
    const w = world();
    let p = await start(w, type, fill, ['lost']);
    ok(w.forms().length === 1 && p.msg() === TIMEOUT.error, `${type}・${how}：第一次送出後端已收下、畫面逾時`, [w.forms().length, p.msg()]);
    p = await back(await away(p, type, w), type);
    const locked = p.unsureRows().length === 1 && p.inputs() <= 1 && p.formText().includes(shown) && p.formText().includes(desc);
    ok(locked, `${type}・${how}：回來看到當時送出的內容、鎖住（不確定有沒有送出）`, p.formText().slice(0, 200));
    await p.sendAgain();
    ok(w.sent.length === 2 && w.sent[1].client_id === w.sent[0].client_id, `★${type}・${how}：再送用同一個 client_id`, w.sent.map((s) => s.client_id));
    ok(w.forms().length === 1, `★${type}・${how}：不多開一張`, w.forms().map((f) => f.id));
    ok(draft(type) === null && w.navs.indexOf('mine') !== -1, `${type}・${how}：確認已收下 → 清草稿、到我的單`, [draft(type), w.navs]);
  }
}

// ===== 2. 逾時且後端沒收到：問到「缺照片」才解除，內容還在、同一個 client_id、只開一張 =====
for (const [type, fill] of TYPES) {
  const w = world();
  let p = await start(w, type, fill, ['drop']);
  p = await back(await p.reload(), type);
  await p.sendAgain();
  ok(w.forms().length === 0 && w.sent.length >= 2 && w.sent[w.sent.length - 1].client_id === w.sent[0].client_id && w.sent[w.sent.length - 1].files.length === 0,
    `${type}：沒收到 → 先用原 client_id 再問（不帶照片）`, w.sent);
  ok(!p.unsureRows().length && !!p.q('#f-amount') && p.q('#f-amount').value !== '' && /收據|單據/.test(p.msg()), `${type}：確定沒收到 → 回到可改的單張表單、內容還在、請補照片`, [p.msg(), p.formText().slice(0, 120)]);
  ok(draft(type) && !draft(type).batch && draft(type).amount !== undefined, `${type}：草稿回到一般格式`, draft(type));
  await p.photo();
  await p.send();
  ok(w.forms().length === 1 && w.sent[w.sent.length - 1].client_id === w.sent[0].client_id && draft(type) === null, `${type}：補照片送出：只有一張`, w.forms().map((f) => f.id));
}

// ===== 3. 等回應時就重新整理／離開 =====
for (const [type, fill] of TYPES) {
  const w = world();
  let p = await start(w, type, fill, ['hold']);
  ok(draft(type) && draft(type).batch && draft(type).batch[0].status === 'unsure' && draft(type).batch[0].client_id === w.sent[0].client_id, `★${type}：送出中草稿已記下 client_id（不確定）`, draft(type));
  p.stop();
  w.held.shift()();
  await tick();
  ok(w.forms().length === 1 && draft(type) === null, `★${type}：離開後回應才到（已收下）→ 草稿清掉`, draft(type));
}
{
  const w = world();
  let p = await start(w, 'advance', fillAdvance, ['hold']);
  p.stop();
  p = await open(w);
  ok(p.unsureRows().length === 1, '送出中重開畫面：鎖住的那一筆');
  w.held.shift()();
  await tick();
  await p.sendAgain();
  ok(w.forms().length === 1, '回應到了之後在新畫面再按：不多一張', w.forms().map((f) => f.id));
}
{
  const w = world();
  const p = await start(w, 'advance', fillAdvance, ['hold']);
  await p.tab('unitpay');
  p.set('#f-desc', '另一張請款單打到一半');
  await sleep(450);
  w.held.shift()();
  await tick();
  ok(draft('advance') === null && draft('unitpay') && draft('unitpay').desc === '另一張請款單打到一半', '等回應時切到別的單種：只清送出那一單種的草稿', [draft('advance'), draft('unitpay')]);
}

// ===== 4. 確定沒收到（欄位錯）與放棄 =====
for (const [type, fill] of TYPES) {
  const w = world();
  let p = await start(w, type, fill, [{ ok: false, error: 'bad_request', data: { message: '欄位錯了' } }]);
  ok(p.msg() === '欄位錯了' && draft(type) && !draft(type).batch && !!p.q('#f-amount'), `${type}：欄位錯 → 可改、草稿一般格式`, draft(type));
  p = await back(await p.reload(), type);
  ok(!p.unsureRows().length && !!p.q('#f-amount'), `${type}：欄位錯之後重新整理：不鎖`);
}
for (const [type, fill] of TYPES) {
  const w = world();
  let p = await start(w, type, fill, ['lost']);
  p = await back(await p.reload(), type);
  await p.click('[data-act="clear-draft"]');
  ok(w.confirms.length === 1 && w.confirms[0].includes('不確定有沒有送出') && draft(type) === null && !p.unsureRows().length && p.q('#f-amount').value === '',
    `${type}：清除草稿＝明確放棄（先提醒到「我的單」確認）`, [w.confirms, draft(type)]);
  await p.photo();
  p.set('#f-amount', '700'); p.set('#f-desc', '新的一筆');
  if (type === 'unitpay') { p.set('#f-date', '2026-12-21'); p.set('#f-pdate', '2026-12-26'); p.set('#f-vname', '範例行'); }
  await p.send();
  ok(w.sent[1].client_id !== w.sent[0].client_id && w.forms().length === 2, `${type}：放棄之後的下一張是新的 client_id`);
}

// ===== 5. 沒離開畫面：個人代墊照舊可改（後端會比內容）；單位請款鎖住（後端不比內容） =====
{
  const w = world();
  let p = await start(w, 'advance', fillAdvance, ['lost']);
  ok(!!p.q('#f-amount') && !p.unsureRows().length, 'advance：同一畫面逾時後表單照舊可改');
  p.set('#f-amount', '999');
  await sleep(450);
  ok(draft('advance').batch[0].amount === '500' && draft('advance').batch[0].client_id === w.sent[0].client_id, '★advance：逾時後改畫面，草稿仍是當時送出的內容', draft('advance'));
  p = await p.reload();
  ok(p.unsureRows().length === 1 && p.formText().includes('NT$ 500') && !p.formText().includes('999'), '★advance：重新整理後鎖住的是當時送出的 500');
}
{
  // 改了內容在同一畫面再送 → 後端回衝突；對話框沒選就離開，回來仍要選
  const w = world();
  let p = await start(w, 'advance', fillAdvance, ['lost']);
  p.set('#f-amount', '999');
  w.answers = ['ok', null];
  await p.send();
  ok(w.forms().length === 1 && w.dialogs.indexOf('這筆已用不同內容送過') !== -1, 'advance：改了內容再送 → 衝突對話框', w.dialogs);
  p = await p.reload();
  ok(p.all('[data-role="adv-entry"][data-status="conflict"]').length === 1 && !!p.q('[data-act="renew-entry"]'), '衝突沒決定就離開：回來仍是「未送出」等他選', p.formText().slice(0, 200));
}
{
  const w = world();
  const p = await start(w, 'unitpay', fillUnitpay, ['lost']);
  ok(p.unsureRows().length === 1 && p.inputs() <= 1, '★unitpay：逾時後當場鎖住（改了也不會生效）', p.formText().slice(0, 200));
  await p.send();
  ok(w.forms().length === 1 && w.sent[1].client_id === w.sent[0].client_id && w.sent[1].files.length === 1, 'unitpay：同一畫面再送帶原照片、回原單', w.sent);
}
{
  const w = world();
  const p = await start(w, 'unitpay', fillUnitpay, ['drop']);
  await p.send();
  ok(w.forms().length === 1 && w.sent[1].client_id === w.sent[0].client_id && draft('unitpay') === null, 'unitpay：同一畫面再送（沒收到過）：帶原照片建一張', w.sent);
}
{
  // 有費用歸屬單位的主管
  const w = world({ cost: true, who: 'DZY905' });
  let p = await open(w);
  p.q('#f-cost').value = 'mzt-js';
  p.q('#f-cost').fire('input');
  await fillAdvance(p);
  w.plan = ['lost'];
  await p.send();
  p = await p.reload();
  await p.sendAgain();
  ok(w.forms().length === 1 && w.sent[1].client_id === w.sent[0].client_id && w.sent[1].body.cost_unit === 'mzt-js' && draft('advance') === null,
    '★主管替別單位代墊：重新整理後再送帶原歸屬單位、不多一張、沒有假警示', [w.sent, w.dialogs]);
  ok(w.dialogs.indexOf('要請你處理') === -1, '沒有跳「請撤回重送」');
}

// ===== 6. 正常送出：內容與草稿行為不變 =====
for (const [type, fill] of TYPES) {
  const w = world();
  const p = await start(w, type, fill, []);
  ok(w.forms().length === 1 && J(Object.keys(w.sent[0]).sort()) === J(['body', 'client_id', 'files', 'type']) && draft(type) === null && w.navs[0] === 'mine' && /^已送出，單號 APV-/.test(w.toasts[0]),
    `${type}：正常送出的 payload、提示、導頁不變`, [w.sent, w.toasts]);
}

done();
process.exit(0);
