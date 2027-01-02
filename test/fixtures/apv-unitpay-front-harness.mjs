// apv-unitpay-cost-front、apv-unitpay-old-group 兩支測試共用的假環境：迷你 DOM、真後端（.gs 進 vm）、開畫面與填表的小工具。
// 「舊後端／舊前端」＝ git BASE 的 .gs 與 modules，取不到就失敗，不略過。⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freshApp, peopleWith, J, eq, counter, post, send, decide, rowsOf } from './apv-adv-harness.mjs';
import { El, parse } from '../eng-minidom.mjs';

// ── 迷你 DOM 補上送單頁用到的部分（同 apv-dup-types-front.test.mjs）─────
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
def('style', { get() { return this._style || (this._style = {}); } });
def('outerHTML', { get() { return ''; }, set(html) { const r = parse(String(html)); adopt(this.parent, r.children, this.parent.children.indexOf(this)); this.remove(); } });
def('checked', { get() { return this.hasAttribute('checked'); } });
def('disabled', { get() { return this.hasAttribute('disabled'); }, set(b) { if (b) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); } });
def('hidden', { get() { return this.hasAttribute('hidden'); }, set(b) { if (b) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); } });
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

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.APV_UNITPAY_BASE || 'c4bd0247';   // 正式版（approvals 前後端與 c3f8acc3 相同）
const OLD = fs.mkdtempSync(path.join(os.tmpdir(), 'apv-upfront-old-'));
process.on('exit', () => fs.rmSync(OLD, { recursive: true, force: true }));
execFileSync('tar', ['-x', '-C', OLD], { input: execFileSync('git', ['-C', ROOT, 'archive', BASE, 'modules', 'platform', 'apps-script/platform'], { maxBuffer: 1 << 27 }) });
fs.writeFileSync(path.join(OLD, 'package.json'), '{"type":"module"}');
const OLD_GS = path.join(OLD, 'apps-script', 'platform');

/** 指定版本的前端（比對「跟那一版一樣」用） */
async function frontAt(ref) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apv-upfront-old-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('tar', ['-x', '-C', dir], { input: execFileSync('git', ['-C', ROOT, 'archive', ref, 'modules', 'platform', 'apps-script/platform'], { maxBuffer: 1 << 27 }) });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  return import(pathToFileURL(path.join(dir, 'modules/approvals/views/submit.js')).href);
}
const NEW_FRONT = await import('../../modules/approvals/views/submit.js');
const OLD_FRONT = await import(pathToFileURL(path.join(OLD, 'modules/approvals/views/submit.js')).href);
const { cardHtml, bodyHtml, bodyFields, panelHtml, rowHtml, tableRowHtml } = await import('../../modules/approvals/cards.js');
const { toCsv, costText } = await import('../../modules/approvals/lib.js');
const remit = await import('../../modules/remit/lib.js');
const { esc, date } = await import('../../platform/fmt.js');
const fmt = { datetime: (t) => String(t), esc, date };

const { ok, done } = counter();
const ONLY = process.argv.slice(2);
const section = async (n, name, fn) => { if (ONLY.length && !ONLY.includes(String(n))) return; console.log(`\n== ${n} ${name}`); await fn(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => sleep(25);
const routeWait = () => sleep(520);   // 路線預告有 450ms 延遲
const TIMEOUT = { ok: false, error: '請求逾時，請稍後再試' };
const UID = 'u-upf';

// ── 假的組織：DZY930 墨竹亭區督導（自己單位 mzt-hq，可選金山、六張犁）；金山會計 DZY928、六張犁會計 DZY929（world({noLzl}) 不設）──
const ADD = [
  ['DZY928', '測試尾', 'remit', 'dzy-hq', 'fin', 'hs'], ['DZY929', '測試箕', 'remit', 'dzy-hq', 'fin', 'hs'],
  ['DZY930', '測試斗', 'staff', 'mzt-hq', '', 'osv'], ['DZY937', '測試奎', 'staff', 'mzt-js', '', 'sm']
];
const ACCTS = { 'mzt-hq': ['DZY909'], 'mzt-js': ['DZY928'], 'mzt-lzl': ['DZY929'], 'dzy-hq': ['DZY909'], 'mala-gf': ['DZY929'] };
const MANAGER = 'DZY930';

/** 一個「瀏覽器」。plan 每一項對應一次 apvSubmit：'ok'｜'lost'（後端收下、回應丟掉）｜'drop'（沒到後端）｜函式（改回應）｜直接給回應物件 */
function world(opts = {}) {
  mem.clear();
  const app = freshApp({ v2: '1', monthly: '1', dir: opts.dir, people: peopleWith({}, ADD), now: Date.parse('2026-12-15T10:00:00+08:00') });
  app.sheets.regions._data.push(['r-mzt-b', '墨竹亭二區', 'mzt', 'mzt-js,mzt-lzl', 'DZY930', 'TRUE', '', '']);
  app.props.APV_ADV_COST_UNIT_ON = '1';
  app.props.APV_UNITPAY_V2_ON = '1';
  if (opts.dup) app.props.APV_DUP_CHECK_TYPES = opts.dup;
  Object.keys(ACCTS).filter((u) => !(opts.noLzl && u === 'mzt-lzl') && !(opts.noOwn && u === 'mzt-hq')).forEach((u) => { app.now += 1000; const r = post(app, 'admin', 'apvAcctSave', { unit: u, emps: ACCTS[u], expected_updated_at: 0 }); if (!r.ok) throw new Error(J(r)); });
  const who = opts.who || MANAGER;
  const w = { app, who, mount: opts.front || NEW_FRONT.mountSubmit, plan: [], sent: [], got: [], previews: [], toasts: [], navs: [], dialogs: [], answers: [] };
  w.forms = () => rowsOf(app, 'apv_forms');
  w.setAcct = (unit, emps) => { const cur = rowsOf(app, 'apv_accountants').find((r) => r.unit === unit); app.now += 1000; const r = post(app, 'admin', 'apvAcctSave', { unit, emps, expected_updated_at: cur ? Number(cur.updated_at) : 0 }); if (!r.ok) throw new Error(J(r)); };
  w.body = (id) => JSON.parse(w.forms().find((f) => f.id === id).body_json);
  let n = 0;
  globalThis.fetch = async (url, init) => ({ json: async () => {
    if (!/apv-file-put$/.test(url)) return { ok: false };
    const kind = JSON.parse(init.body).kind;
    const r = app.sb.apvFileRegister_(w.who, { kind, bytes: 1000, sha256: crypto.createHash('sha256').update(`shot-${++n}`).digest('hex') });
    app.sb.apvFileCommit_(r.id);
    return { ok: true, data: { id: r.id, bytes: 1 } };
  } });
  const shape = (r) => { if (r.ok) return r; const rest = Object.assign({}, r); delete rest.ok; delete rest.error; return { ok: false, error: r.error, data: rest }; };
  w.shape = shape;
  w.api = async (_m, action, payload) => {
    const p = JSON.parse(J(payload || {}));
    if (action === 'apvRoutePreview') w.previews.push(p);
    if (action === 'apvResubmit') w.sent.push(p);
    if (action !== 'apvSubmit') return shape(post(app, w.who, action, p));
    w.sent.push(p);
    const step = w.plan.shift() || 'ok';
    const real = () => { const r = shape(post(app, w.who, action, p)); w.got.push(r); return r; };
    if (typeof step === 'function') return step(real, p);
    if (typeof step === 'object') return step;
    if (step === 'drop') return TIMEOUT;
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
      loading: () => {}, toast: (t) => w.toasts.push(t), signaturePad: () => ({ isEmpty: () => true }), confirm: async () => true,
      dialog: async (o) => {
        w.dialogs.push({ title: o.title, text: o.body.textContent });
        return w.answers.length ? w.answers.shift() : 'ok';
      }
    }
  };
  const stop = w.mount(el, ctx);
  await tick();
  const q = (s) => el.querySelector(s);
  const all = (s) => el.querySelectorAll(s);
  const p = {
    el, q, all, stop,
    set(sel, v) { const x = typeof sel === 'string' ? q(sel) : sel; x.value = v; x.fire('input'); },
    async photo(root) { const x = (root || el).querySelector('[data-role="photo-file"]'); x.files = [{ name: 'r.jpg', size: 3, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(3) }) }]; x.value = ''; x.fire('change'); await tick(); },
    async click(sel) { q(sel).click(); await tick(); },
    async tab(t) { await p.click(`[data-type="${t}"]`); await tick(); },
    async send() { await p.click('[data-act="send"]'); await tick(); await tick(); },
    async add() { await p.click('[data-act="add-entry"]'); },
    rows: () => all('[data-role="adv-entry"]'),
    options: (sel) => (q(sel) ? q(sel).querySelectorAll('option').map((o) => o.textContent.trim()) : []),
    note: () => q('[data-role="draft-note"]').textContent,
    msg: () => q('[data-role="send-msg"]').textContent,
    route: () => q('[data-role="route-body"]').textContent,
    async reload(t) { await sleep(450); stop(); return open(w, t); }
  };
  if (params.resubmit) await tick();
  else if (type && type !== 'advance') await p.tab(type);
  return p;
}

const F = { amount: '[data-field="amount"]', spend: '[data-field="spend_date"]', pay: '[data-field="pay_date"]', cat: '[data-field="category"]', note: '[data-field="category_note"]', vendor: '[data-field="vendor_name"]', desc: '[data-field="desc"]', cost: '[data-field="cost_unit"]' };
async function fill(s, o = {}) {
  const v = Object.assign({ amount: '1200', spend: '2026-12-10', pay: '2026-12-25', cat: 'repair', vendor: '範例冷凍行', desc: '測試維修' }, o);
  ['amount', 'spend', 'pay', 'cat', 'vendor', 'desc'].forEach((k) => s.set(F[k], v[k]));
  if (v.note !== undefined) s.set(F.note, v.note);
  if (v.cost !== undefined) s.set(F.cost, v.cost);
  if (o.photo !== false) await s.photo();
}
/** 多張：第 i 筆（0 起） */
async function fillRow(s, i, o = {}) {
  const row = s.rows()[i];
  const bf = (k) => row.querySelector(`[data-bf="${k}"]`);
  const v = Object.assign({ amount: String(1000 + i), spend_date: '2026-12-10', pay_date: '2026-12-25', category: 'repair', vendor_name: `範例廠商${i + 1}`, desc: `測試第${i + 1}張` }, o);
  Object.keys(v).filter((k) => k !== 'photo').forEach((k) => s.set(bf(k), v[k]));
  if (o.photo !== false) await s.photo(row);
}
const ser = (n) => J([n.tag, Array.from(n.attrs).filter(([k]) => k !== 'data-file').map(([k, v]) => [k, /^(blob|data):/.test(v) ? 'X' : v]), n.text, n.children.map(ser)]);
const norm = (x) => J(x).replace(/"client_id":"[^"]+"/g, '"client_id":"CID"').replace(/"[0-9a-f]{64}"/g, '"SHA"').replace(/"(AF|F)[0-9A-Za-z-]{10,}"/g, '"FILE"').replace(/"files":\[[^\]]*\]/g, '"files":"FILES"');
const dlg = (w) => w.dialogs[w.dialogs.length - 1];
const sentOk = (w) => w.toasts.filter((t) => /^已送出/.test(t));
const KEY1 = `dzy.u.${UID}.apv_draft_unitpay`, KEY2 = `${KEY1}_v2`;
const draft = () => { const v = mem.get(KEY2) || mem.get(KEY1); return v ? JSON.parse(v) : null; };
const ids = (w) => w.sent.map((x) => x.client_id);

const MARK1 = `dzy.u.${UID}.apv_unsure_unitpay`, MARK2 = `${MARK1}_v2`;
const J1 = (k) => (mem.has(k) ? JSON.parse(mem.get(k)) : null);
const empty = (s) => !s.rows().length && !!s.q(F.vendor) && s.q(F.vendor).value === '' && s.q(F.amount).value === '';
const vendors = (w) => w.forms().map((f) => JSON.parse(f.body_json).vendor_name).sort();
/** 把畫面上帶回來的東西送掉：重附照片、按送出。回畫面上的廠商名稱 */
async function sendShown(s) {
  const row = s.rows()[0];
  const name = row ? (row.querySelector('[data-bf="vendor_name"]') ? row.querySelector('[data-bf="vendor_name"]').value : '') : s.q(F.vendor).value;
  const picker = (row || s.el).querySelector('[data-role="photo-file"]');
  if (picker) await s.photo(row || undefined);
  await s.send();
  return name;
}

export {
  frontAt, proto, def, adopt, canvas, mem, ROOT, BASE, OLD, OLD_GS, NEW_FRONT, OLD_FRONT, cardHtml, bodyHtml, bodyFields, panelHtml, rowHtml, tableRowHtml, toCsv, costText, remit, esc, date, fmt, ok, done, ONLY, section, sleep, tick, routeWait, TIMEOUT, UID, ADD, ACCTS, MANAGER, world, open, F, fill, fillRow, ser, norm, dlg, sentOk, KEY1, KEY2, draft, ids, MARK1, MARK2, J1, empty, vendors, sendShown, freshApp, peopleWith, J, eq, counter, post, send, decide, rowsOf
};
