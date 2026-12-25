// test/eng-minidom.mjs —— 測試用的迷你 DOM（工程部門第二批 2F）。沒有瀏覽器、沒有 jsdom 時，把表單的 HTML 字串解析成能 querySelector／classList／appendChild 的樹，
// 讓測試可以對「欄位紅框、欄位下一行白話、類別篩廠商」這類要碰節點的程式（forms.js markField、ext-pick.js applyPick）做斷言。
// 只支援這些程式用得到的寫法：選擇器＝逗號分隔、空白＝後代、一個節點可帶 tag／.class／[attr]／[attr="值"]（不支援 > + ~ :not）。
'use strict';

const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source', 'path', 'circle', 'rect', 'line', 'polyline']);
const unesc = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export class El {
  constructor(tag) { this.tag = String(tag).toLowerCase(); this.attrs = new Map(); this.children = []; this.parent = null; this.text = ''; this.focused = false; this.scrolled = false; }
  get tagName() { return this.tag.toUpperCase(); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  removeAttribute(k) { this.attrs.delete(k); }
  get hidden() { return this.attrs.has('hidden'); }
  set hidden(b) { if (b) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
  get className() { return this.attrs.get('class') || ''; }
  set className(v) { this.attrs.set('class', String(v)); }
  get classList() {
    const me = this;
    const list = () => me.className.split(/\s+/).filter(Boolean);
    return {
      add(c) { const l = list(); if (!l.includes(c)) { l.push(c); me.className = l.join(' '); } },
      remove(c) { me.className = list().filter((x) => x !== c).join(' '); },
      contains(c) { return list().includes(c); },
      toggle(c, on) { const has = list().includes(c); const want = on === undefined ? !has : !!on; if (want) this.add(c); else this.remove(c); return want; }
    };
  }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children = []; this.text = String(v); }
  get value() { return this.attrs.has('value') ? this.attrs.get('value') : ''; }
  set value(v) { this.attrs.set('value', String(v)); }
  appendChild(c) { if (c.parent) c.remove(); c.parent = this; this.children.push(c); return c; }
  get parentNode() { return this.parent; }
  removeChild(c) { c.remove(); return c; }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; } }
  focus() { this.focused = true; }
  scrollIntoView() { this.scrolled = true; }
  closest(sel) { for (let n = this; n; n = n.parent) if (n.tag !== '#root' && matchAny(n, sel, null)) return n; return null; }
  matches(sel) { return matchAny(this, sel, null); }
  querySelectorAll(sel) { const out = []; walk(this, (n) => { if (n !== this && matchAny(n, sel, this)) out.push(n); }); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  get firstChild() { return this.children[0] || null; }
}

function walk(n, fn) { n.children.forEach((c) => { fn(c); walk(c, fn); }); }

function parseCompound(s) {
  const c = { tag: '', classes: [], attrs: [] };
  const m = /^[a-zA-Z][\w-]*/.exec(s);
  let rest = s;
  if (m) { c.tag = m[0].toLowerCase(); rest = s.slice(m[0].length); }
  const re = /\.([\w-]+)|\[([\w:-]+)(?:="([^"]*)")?\]/g;
  let k;
  let used = 0;
  while ((k = re.exec(rest))) {
    used += k[0].length;
    if (k[1]) c.classes.push(k[1]); else c.attrs.push([k[2], k[3]]);
  }
  if (used !== rest.length) throw new Error('迷你 DOM 不支援的選擇器：' + s);
  return c;
}
function matchCompound(n, c) {
  if (c.tag && n.tag !== c.tag) return false;
  const cls = n.className.split(/\s+/);
  if (!c.classes.every((x) => cls.includes(x))) return false;
  return c.attrs.every(([k, v]) => n.hasAttribute(k) && (v === undefined || n.getAttribute(k) === v));
}
/** 一個選擇器（空白＝後代）；scope 內才算（null＝整棵樹） */
function matchOne(n, chain, scope) {
  if (!matchCompound(n, chain[chain.length - 1])) return false;
  let i = chain.length - 2;
  for (let p = n.parent; p && i >= 0; p = p.parent) {
    if (matchCompound(p, chain[i])) i -= 1;
  }
  return i < 0;
}
function matchAny(n, sel, scope) {
  return String(sel).split(',').map((x) => x.trim()).filter(Boolean).some((one) => matchOne(n, one.split(/\s+/).map(parseCompound), scope));
}

/** HTML 字串 → 一個 #root 底下的樹 */
export function parse(html) {
  const root = new El('#root');
  let cur = root;
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+|</g;
  let m;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[2] === undefined) { cur.text += unesc(m[0]); continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) {   // 結束標籤：往上找到同名的那層
      for (let n = cur; n && n !== root; n = n.parent) if (n.tag === tag) { cur = n.parent; break; }
      continue;
    }
    const el = new El(tag);
    const ar = /([^\s=>\/]+)(?:="([^"]*)")?/g;
    let a;
    while ((a = ar.exec(m[3] || ''))) el.attrs.set(a[1], a[2] === undefined ? '' : unesc(a[2]));
    cur.appendChild(el);
    if (!m[4] && !VOID.has(tag)) cur = el;
  }
  return root;
}

/** 讓 forms.js markField 的 document.createElement 有東西可用 */
export function installDocument() {
  globalThis.document = { createElement: (t) => new El(t) };
}
