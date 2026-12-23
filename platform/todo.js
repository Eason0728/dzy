/**
 * platform/todo.js — 手機首頁與「待處理」的分段（2026-11-06 Eason：依「已逾期／今天／這週」排）。
 *
 * 模組 alerts() 每一項選填（spec §4.6 補充，docs/mobile-v2/spec.md）：
 *   when: 'overdue' | 'today' | 'week'   模組自己知道是哪一段時直接給
 *   due:  'YYYY-MM-DD'                   期限日；殼依台北今天算段
 * 兩個都沒給：error（要緊）＝今天、warn＝這週、info＝提醒。
 */
'use strict';

export const TODO_GROUPS = [
  { id: 'overdue', name: '已逾期' },
  { id: 'today', name: '今天' },
  { id: 'week', name: '這週' },
  { id: 'info', name: '提醒' }
];
const WHENS = ['overdue', 'today', 'week'];
const DUE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 台北今天 'YYYY-MM-DD' */
export function taipeiToday(now) {
  const d = new Date((now instanceof Date ? now.getTime() : Date.now()) + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

/** 期限日 → 段：過了＝已逾期、當天＝今天、其餘＝這週（太遠的也算這週，期限都是本月內的事） */
export function groupOfDue(due, today) {
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  return 'week';
}

/** 一項提醒 → 段 id */
export function groupOf(item, today) {
  if (item && WHENS.includes(item.when)) return item.when;
  if (item && typeof item.due === 'string' && DUE_RE.test(item.due)) return groupOfDue(item.due, today);
  if (item && item.level === 'error') return 'today';
  if (item && item.level === 'warn') return 'week';
  return 'info';
}

/** 清洗 alerts() 項目上的 when／due（不合格就丟掉，當作沒給） */
export function cleanWhen(it) {
  const out = {};
  if (it && WHENS.includes(it.when)) out.when = it.when;
  if (it && typeof it.due === 'string' && DUE_RE.test(it.due)) out.due = it.due;
  return out;
}

// ------------------------------------------------------------
// 手機首頁、「待處理」：同類合併成一行（2026-12-23 手機版 A 版，docs/mobile-v2/spec.md）
//   同一個功能、同一段、去同一頁，只差店名（和件數）的提醒 → 「5 家店 12 月還沒盤點」，下面小字列店名。
//   看得懂的只有「店名：……」與「店名 12 月……／店名 1/5～……」兩種寫法；其他句子、已經帶副標或小標籤的一律照原樣一行，不硬合。
// ------------------------------------------------------------
const NAME_COLON_RE = /^([^：\d\s][^：\d]{0,15})：(.+)$/;
const NAME_MONTH_RE = /^([^：\d\s]{1,16}) (\d{1,2}(?: ?月|\/\d).*)$/;
/** 這些量詞前面的數字可以加總；月份、日期等不同就不是同一件事 */
const SUM_UNIT_RE = /^ ?[項筆張天區件位]/;
const MERGE_NAMES_MAX = 6;

function splitName(text) {
  const m = NAME_COLON_RE.exec(text) || NAME_MONTH_RE.exec(text);
  return m ? { name: m[1].trim(), rest: m[2].trim() } : null;
}

/** 幾句「店名以外的部分」→ 合成一句（數字不同只准差在可加總的那一個）；不是同一件事回 null */
function mergeRest(rests) {
  const parts = rests.map((r) => r.split(/(\d+)/));
  const first = parts[0];
  if (parts.some((p) => p.length !== first.length || p.some((x, i) => i % 2 === 0 && x !== first[i]))) return null;
  const diff = [];
  for (let i = 1; i < first.length; i += 2) if (parts.some((p) => p[i] !== first[i])) diff.push(i);
  if (!diff.length) return rests[0];
  if (diff.length > 1 || !SUM_UNIT_RE.test(first[diff[0] + 1] || '')) return null;
  const out = first.slice();
  out[diff[0]] = String(parts.reduce((n, p) => n + Number(p[diff[0]]), 0));
  return out.join('');
}

/**
 * rows：[{ key:模組 id, group, level, text, sub?, tags?, target }]（順序＝畫面順序）→ 合併後的同形狀，合併的多 n（幾家）、target 去掉參數。
 * 其他欄位（m 等）照第一筆。件數＝合併後的行數。
 */
export function mergeTodos(rows) {
  const shape = (r) => {
    if (r.sub || (r.tags && r.tags.length)) return null;
    const s = splitName(r.text);
    return s && { ...s, k: [r.key, r.group, String(r.target || '').split('?')[0], s.rest.replace(/\d+/g, '#')].join('\u0001') };
  };
  const shapes = rows.map(shape);
  const out = [];
  const done = new Set();
  rows.forEach((r, i) => {
    if (done.has(i)) return;
    const s = shapes[i];
    const idx = s ? rows.map((_, j) => j).filter((j) => !done.has(j) && shapes[j] && shapes[j].k === s.k) : [i];
    const names = s ? [...new Set(idx.map((j) => shapes[j].name))] : [];
    const rest = names.length > 1 ? mergeRest(idx.map((j) => shapes[j].rest)) : null;
    if (rest === null) { done.add(i); out.push(r); return; }
    idx.forEach((j) => done.add(j));
    out.push({
      ...r,
      n: names.length,
      level: idx.some((j) => rows[j].level === 'error') ? 'error' : r.level,
      text: `${names.length} 家店${/^[0-9A-Za-z]/.test(rest) ? ' ' : ''}${rest}`,
      sub: names.slice(0, MERGE_NAMES_MAX).join('、') + (names.length > MERGE_NAMES_MAX ? `…等 ${names.length} 家` : ''),
      target: r.target ? r.target.split('?')[0] : r.target
    });
  });
  return out;
}
