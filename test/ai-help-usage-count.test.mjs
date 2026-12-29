// 小幫手管理「用量」：沒答出來／👎 幾題改用後端實際題數（2026-12-24）；後端沒回或數字不合理 → 退回舊的比例反推。⚠ 全部是假資料。
'use strict';

let passed = 0, failed = 0;
const ok = (c, msg, extra) => { if (c) { passed++; console.log('PASS: ' + msg); } else { failed++; console.log('FAIL: ' + msg + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); } };

const { unansweredOf, downOf, countOf, validCount } = await import('../modules/ai-help/usage-count.js');

// ---- 純函式 ----
// 反推會差 1 的一組：20001 題，答得出來 13334（比例 0.6667），實際沒答出來 6667；反推 20001 − round(20001×0.6667)＝6666
const base = { count: 20001, answered_ratio: 0.6667, down_ratio: 0.0001 };
ok(unansweredOf(base) === 6666, '沒有新鍵 → 反推 6666', unansweredOf(base));
ok(unansweredOf({ ...base, unanswered_count: 6667 }) === 6667, '有 unanswered_count 6667 → 用新鍵（反推會差 1）', unansweredOf({ ...base, unanswered_count: 6667 }));
ok(downOf({ count: 20001, down_ratio: 0.3333 }) === 6666 && downOf({ count: 20001, down_ratio: 0.3333, down_count: 6667 }) === 6667, 'down_count 同理：有新鍵用新鍵、沒有就反推');

// 沒有新鍵 → 與修改前（舊式子）逐一相同
const oldNo = (d) => (typeof d.count === 'number' && countOf(d.count, d.answered_ratio) !== null ? d.count - countOf(d.count, d.answered_ratio) : null);
const olds = [{ count: 3, answered_ratio: 0.6667, down_ratio: 0.3333 }, { count: 0, answered_ratio: 0, down_ratio: 0 }, { count: 12, answered_ratio: 0.75, down_ratio: 0.0833 },
  { count: 7, answered_ratio: 0.5714 }, { count: undefined, answered_ratio: 0.5 }, { count: 5 }, {}, { count: 5, answered_ratio: 'x', down_ratio: null }, { count: 9, answered_ratio: NaN, down_ratio: Infinity }];
ok(olds.every((d) => unansweredOf(d) === oldNo(d) && downOf(d) === countOf(d.count, d.down_ratio)), '沒有新鍵時結果與修改前的算式完全相同（%d 組）'.replace('%d', olds.length));

// 新鍵不合理 → 退回反推（兩個鍵各測：負數、小數、大於題數、字串、null、NaN、Infinity、布林、物件）
const bad = [-1, 1.5, 21, '6667', null, NaN, Infinity, true, {}, [], undefined];
ok(bad.every((v) => unansweredOf({ count: 20, answered_ratio: 0.6667, unanswered_count: v }) === 7), 'unanswered_count 不合理 → 退回反推', bad.map((v) => unansweredOf({ count: 20, answered_ratio: 0.6667, unanswered_count: v })));
ok(bad.every((v) => downOf({ count: 20, down_ratio: 0.3333, down_count: v }) === 7), 'down_count 不合理 → 退回反推', bad.map((v) => downOf({ count: 20, down_ratio: 0.3333, down_count: v })));
ok(unansweredOf({ count: 20, unanswered_count: 20 }) === 20 && unansweredOf({ count: 20, unanswered_count: 0 }) === 0 && downOf({ count: 0, down_count: 0 }) === 0, '邊界：0 與等於題數都合理');
ok(unansweredOf({ unanswered_count: 3 }) === null && downOf({ down_count: 3 }) === null && unansweredOf({ count: '20', unanswered_count: 3 }) === null, '題數不是數字 → 新鍵不採用，維持算不出（null）');
ok(unansweredOf(null) === null && downOf(undefined) === null, 'd 不是物件 → null');
ok(validCount(0, 0) && !validCount(1, 0) && !validCount(0.5, 3), 'validCount 規則');

// ---- 畫面（極簡假 DOM）----
function el(tag) {
  return {
    tag, attrs: {}, kids: [], listeners: {}, _text: '',
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
    appendChild(c) { this.kids.push(c); c.parent = this; return c; }, removeChild(c) { this.kids = this.kids.filter((x) => x !== c); },
    get firstChild() { return this.kids[0]; },
    get textContent() { return this._text || this.kids.map((k) => k.textContent).join(''); }, set textContent(v) { this._text = v; this.kids = []; },
    set innerHTML(_) { throw new Error('innerHTML 不准用'); },
    find(role) { if (this.attrs['data-role'] === role) return this; for (const k of this.kids) { const r = k.find && k.find(role); if (r) return r; } return null; },
    get value() { return this._v; }, set value(v) { this._v = v; }
  };
}
globalThis.document = { createElement: el, createTextNode: (t) => ({ textContent: String(t), find() { return null; } }) };
globalThis.window = globalThis;
const { mountUsage } = await import('../modules/ai-help/views/usage.js');
const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); };

async function render(usageData) {
  const calls = [];
  const api = { call(ns, action, p) { calls.push([ns, action, JSON.stringify(p)]); return Promise.resolve(action === 'aihUsage' ? { ok: true, data: usageData } : { ok: true, data: { month: p.month, total: 0, items: [], next: '' } }); } };
  const root = el('div');
  mountUsage(root, { api }, { client: { usage: async () => ({ ok: false, error: 'x' }) } });
  await flush();
  const body = root.kids[1];
  return { sub: (label) => body.find('stat-' + label).parent.kids[2].textContent, calls };
}
const dd = { count: 20001, answered_ratio: 0.6667, down_ratio: 0.3333, by_day: [], paused: false };
const a = await render({ ...dd, unanswered_count: 6667, down_count: 6667 });
ok(a.sub('答得出來') === '6667 題沒答出來' && a.sub('👎 比例') === '6667 題', '畫面：有新鍵 → 顯示 6667 題沒答出來、6667 題', [a.sub('答得出來'), a.sub('👎 比例')]);
const b = await render(dd);
ok(b.sub('答得出來') === '6666 題沒答出來' && b.sub('👎 比例') === '6666 題', '畫面：沒新鍵 → 顯示反推值 6666／6666', [b.sub('答得出來'), b.sub('👎 比例')]);
const c = await render({ ...dd, unanswered_count: -1, down_count: '5' });
ok(c.sub('答得出來') === '6666 題沒答出來' && c.sub('👎 比例') === '6666 題', '畫面：新鍵不合理 → 退回反推', [c.sub('答得出來'), c.sub('👎 比例')]);
ok(JSON.stringify(a.calls.filter((x) => x[1] === 'aihUsage').map((x) => x[2])) === JSON.stringify(b.calls.filter((x) => x[1] === 'aihUsage').map((x) => x[2])), '送出的 aihUsage 請求內容不變');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
