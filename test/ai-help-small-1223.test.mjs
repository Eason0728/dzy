// node test/ai-help-small-1223.test.mjs —— 小幫手管理兩個小修（2026-12-23，只改畫面）：有效到不能選過去的日期、知識庫分段搜尋沒結果的提示。⚠ 全部是假資料。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (p) => strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
let passed = 0, failed = 0;
const ok = (c, label, extra) => { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };

// 極簡假 DOM（editor.js 只用 createElement／setAttribute／appendChild／value／textContent）
class Node {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.value = ''; this.checked = false; this._t = ''; this.open = false; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  appendChild(c) { this.children.push(c); return c; }
  addEventListener() {}
  set textContent(t) { this._t = String(t); }
  get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); }
  all(pred, out = []) { if (pred(this)) out.push(this); this.children.forEach((c) => c.all(pred, out)); return out; }
  role(r) { return this.all((n) => n.attrs['data-role'] === r)[0] || null; }
}
globalThis.document = { createElement: (t) => new Node(t), createTextNode: (t) => { const n = new Node('#text'); n._t = String(t); return n; } };

const { createEditor } = await import('../modules/ai-help/editor.js');
const { taipeiDay } = await import('../modules/ai-help/lib.js');
const day = (n) => new Date(Date.parse(taipeiDay() + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const TODAY = taipeiDay(), PAST = day(-3), PAST2 = day(-10), FUTURE = day(30);

// 5. 有效到：min＝台北今天
{
  const ed = createEditor({ pages: [], isEdit: false });
  const exp = ed.el.role('ed-exp');
  ok(exp.getAttribute('min') === TODAY && exp.getAttribute('type') === 'date', '日期欄 min＝台北今天（' + TODAY + '）', exp.attrs);
  ed.fill({});
  ok(ed.expError() === '', '新增：沒填日期＝不設期限，可存');
  exp.value = TODAY; ok(ed.expError() === '', '新增：選今天可存');
  exp.value = FUTURE; ok(ed.expError() === '' && ed.get().expires_at === FUTURE, '新增：選未來可存，payload 帶 expires_at');
  exp.value = PAST; ok(ed.expError() !== '' && /過去/.test(ed.expError()), '新增：選過去的日期 → 白話錯誤', ed.expError());
  exp.value = ''; ok(ed.expError() === '' && !('expires_at' in ed.get()), '清空 → 可存，payload 不帶 expires_at（跟以前一樣）');
}
// 編輯：舊題目有效到已過期
{
  const ed = createEditor({ pages: [], isEdit: true });
  const exp = ed.el.role('ed-exp');
  ed.fill({ question: 'Q', answer: 'A', expires_at: PAST });
  ok(ed.expError() === '' && !('expires_at' in ed.get()), '編輯過期的舊題：日期欄沒動（空白）→ 能存其他欄位，payload 不帶 expires_at');
  exp.value = PAST; ok(ed.expError() === '' && ed.get().expires_at === PAST, '編輯過期的舊題：日期沒動（等於原本的日期）→ 能存，payload 照舊');
  exp.value = PAST2; ok(ed.expError() !== '', '編輯過期的舊題：改成「另一個」過去的日期 → 擋', ed.expError());
  exp.value = FUTURE; ok(ed.expError() === '' && ed.get().expires_at === FUTURE, '編輯過期的舊題：改成未來 → 可存');
  exp.value = ''; ok(ed.expError() === '', '編輯過期的舊題：清空 → 可存');
  // 回到歷史版本（fill 另一份快照）後，原本的日期跟著換成快照的
  ed.fill({ question: 'Q', answer: 'A', expires_at: PAST2 });
  exp.value = PAST; ok(ed.expError() !== '', 'fill 換成別份快照後，「原本的日期」以最新一次 fill 為準');
}

// 存檔入口都先檢查（不送請求）
const kb = read('modules/ai-help/views/kb.js'), pend = read('modules/ai-help/views/pending.js');
ok(/const expErr = editor\.expError\(\);\s*if \(expErr\) \{ msg\.textContent = expErr; return; \}\s*const done = busyBtn\(btn, '儲存中'\);/.test(kb), '知識庫編輯存檔：請求前先擋過去日期');
ok(/const expErr = ed\.expError\(\);\s*if \(expErr\) \{ msg\.textContent = expErr; return; \}\s*const done = busyBtn\(btn, '儲存中'\);/.test(kb), '知識庫新增一題：請求前先擋過去日期');
ok(/const expErr = st\.editor\.expError\(\);\s*if \(expErr\) \{ st\.msgEl\.textContent = expErr; return; \}\s*st\.busy = true;/.test(pend), '待回答上架：請求前先擋過去日期');

// 6. 知識庫分段搜尋沒結果
ok(/if \(q\) \{/.test(kb) && /這個分類裡/.test(kb) && /找不到符合「' \+ q \+ '」的題目。/.test(kb), '搜尋後沒結果：「這個分類裡找不到符合「關鍵字」的題目。」（關鍵字走文字節點）');
ok(/看全部分類/.test(kb) && /清除搜尋/.test(kb) && /data-role': inAll \? 'kb-empty-all' : 'kb-empty-clear'/.test(kb), '空狀態有「看全部分類」（別的分類有題目時）或「清除搜尋」連結');
ok(/seg = 'all'; drawSegs\(\); render\(\);/.test(kb) && /search\.value = ''; q = ''; load\(\);/.test(kb), '「看全部分類」只切分段不重送請求；「清除搜尋」清掉搜尋框重載');
ok(/items\.length \? '沒有符合的題目。' : '知識庫還是空的/.test(kb), '沒打搜尋字的空狀態文字照舊');

console.log(`\n${passed} 項通過、${failed} 項失敗`);
process.exit(failed ? 1 : 0);
