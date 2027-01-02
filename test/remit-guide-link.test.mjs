// node test/remit-guide-link.test.mjs —— 匯款清單「操作說明」連結：五個分頁都只有一個、指到站內真的存在的說明頁
// 用最小的假 DOM 掛載 modules/remit/index.js（連同各分頁），不打後端。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import remit from '../modules/remit/index.js';
import manifest from '../modules/remit/manifest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const store = {};
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } }, addEventListener() {}, removeEventListener() {} };

const doc = { createElement: () => node() };
// 讓 ensureStyle 真的跑一次（樣式寫錯地方、變數找不到會在這裡就爆）
const styles = [];
globalThis.document = { getElementById: () => null, createElement: () => ({}), head: { appendChild: (st) => styles.push(st) }, addEventListener() {}, removeEventListener() {} };
function node() {
  const kids = [];
  return {
    ownerDocument: doc, className: '', innerHTML: '', kids,
    get firstChild() { return kids[0] || null; },
    appendChild(c) { kids.push(c); return c; },
    removeChild(c) { kids.splice(kids.indexOf(c), 1); return c; },
    addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }
  };
}
/** 整棵假樹的 HTML（分頁內容畫在子容器裡） */
const htmlOf = (n) => n.innerHTML + n.kids.map(htmlOf).join('');

const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ctxOf = (viewId) => ({ viewId, params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async () => null },
  api: { call: async () => ({ ok: false, error: 'test' }) } });
const linksOf = (el) => htmlOf(el).match(/<a\b[^>]*data-role="remit-guide"[^>]*>/g) || [];
const attr = (tag, name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) || [])[1];
const tick = () => new Promise((r) => setTimeout(r, 5));

const el = node();
const unmount = remit.mount(el, ctxOf('list'));
for (const v of manifest.views) {
  remit.onRoute(ctxOf(v.id));
  await tick();
  const links = linksOf(el);
  ok(links.length === 1, `${v.name}分頁：有且只有一個說明連結`, links);
  const tag = links[0] || '';
  ok(attr(tag, 'aria-label') === '操作說明' && attr(tag, 'target') === '_blank' && attr(tag, 'rel') === 'noopener', `${v.name}分頁：aria-label、target、rel 正確`, tag);
  ok(el.kids.length === 2 && htmlOf(el.kids[1]).length > 0, `${v.name}分頁：內容畫在連結下面的容器、換分頁不累積`, el.kids.length);
}

ok(styles.length > 0 && /\.remit-guide-link\{[^}]*min-width:44px;min-height:44px/.test(styles[0].textContent || ''), '樣式有注入、點擊區至少 44×44');

const href = attr(linksOf(el)[0] || '', 'href') || '';
ok(!/^(\/|#|[a-z]+:)/i.test(href), 'href 是相對路徑（根網址與子路徑都解析得到）', href);
ok(new URL(href, 'https://dzy.mozhuting.com/#/remit').href === 'https://dzy.mozhuting.com/assets/guides/remit-guide.html', '在 hash 路由下解析到 https://dzy.mozhuting.com/assets/guides/remit-guide.html', href);
ok(!!href && fs.existsSync(path.join(ROOT, href)), 'href 指到的檔案存在', href);
ok(/<title>匯款清單操作說明<\/title>/.test(fs.readFileSync(path.join(ROOT, href), 'utf8')), '該檔是匯款清單操作說明');
unmount();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
