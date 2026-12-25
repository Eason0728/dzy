/**
 * modules/eng-shared/calc.js — 純函式：從一個專案（或一個清單）算出數字與句子。不讀任何資料檔。
 * 只有 store.js 會拿專案去算（算好的放在專案的 c 欄位裡，畫面直接讀）；畫面自己只會用到
 * 日期與句子的小工具（d、goAttr、todoDue、changeLine、budgetLine、openLine）。
 * 金額（預估總額、已簽回的變更、超出原預算）目前在這裡算；正式版由後端算，到時候這一檔的金額函式整個拿掉，畫面不用改。
 * 今天固定當成 12/24（consts.js）。
 */
'use strict';

import { STATIONS, DEPTS, TODAY, SOON_DAYS } from './consts.js';

/** '01/09' → '1/9'；'12/23（三）' → '12/23（三）' */
export const d = (s) => String(s || '').replace(/^0(\d)\//, '$1/').replace(/\/0(\d)/, '/$1');

/** 換頁用：row({ act: 'go', attrs: goAttr({ id: 'P1', tab: 'changes' }) })；index.js 會讀 data-go 去換頁 */
export const goAttr = (params) => ` data-go="${JSON.stringify(params || {}).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;

// ---------- 日期（資料只有月日：8 月以後算 2026、之前算 2027） ----------
const yearOf = (m) => (Number(m) >= 8 ? 2026 : 2027);
const utc = (s) => { const m = /^(\d+)\/(\d+)/.exec(String(s || '')); return m ? Date.UTC(yearOf(m[1]), Number(m[1]) - 1, Number(m[2])) : 0; };
/** 離今天還有幾天（過了是負數） */
export const daysTo = (s) => Math.round((utc(s) - utc(TODAY)) / 86400000);
/** 兩個日期差幾天（b 比 a 晚＝正數） */
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);
const pad = (n) => String(n).padStart(2, '0');
/** '12/29' 加 3 天 → '01/01' */
export function addDays(s, n) {
  const t = new Date(utc(s) + Number(n) * 86400000);
  return `${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())}`;
}
/** '12/29' → '2026-12-29'（給 <input type="date">）；空的回空字串 */
export function toIso(s) {
  const m = /^(\d+)\/(\d+)/.exec(String(s || ''));
  return m ? `${yearOf(m[1])}-${pad(m[1])}-${pad(m[2])}` : '';
}
/** '2026-12-29' → '12/29'；不是日期回空字串 */
export function fromIso(iso) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[1]}/${m[2]}` : '';
}
/** 日期的數字（排序用）：'12/22' → 1222 */
export const dateNum = (s) => { const m = /^(\d+)\/(\d+)/.exec(String(s || '')); return m ? Number(m[1]) * 100 + Number(m[2]) : 0; };

// ---------- 進度 ----------
/** 八站：{ list:[{name,i,orig,plan,done,late,why}], doneN, total, next, opened } */
export function stationInfo(p) {
  const list = (p.stations || []).map((s, i) => Object.assign({ name: STATIONS[i], i }, s));
  const doneN = list.filter((s) => s.done).length;
  return { list, doneN, total: list.length, next: list.find((s) => !s.done) || null, opened: list.length > 0 && doneN === list.length };
}
/** 開幕日與原訂開幕日（第八站）、晚幾天 */
export function openDates(p) {
  const last = (p.stations || [])[(p.stations || []).length - 1];
  if (!last) return { open: '', origOpen: '', late: 0 };
  return { open: last.done || last.plan, origOpen: last.orig, late: Math.max(0, daysBetween(last.orig, last.done || last.plan)) };
}
/** 一句開幕現況的兩半：{ main:'預計 2/6 開幕', tail:'比原訂晚 8 天', bad:true }（讀專案上算好的 c） */
export function openLine(p) {
  if (p.c.stations.opened) return { main: `${d(p.open)} 已開幕`, tail: '', bad: false };
  if (p.late > 0) return { main: `預計 ${d(p.open)} 開幕`, tail: `比原訂晚 ${p.late} 天`, bad: true };
  return { main: `預計 ${d(p.open)} 開幕`, tail: '照原訂日期', bad: false };
}

// ---------- 待辦 ----------
/** 一個專案的待辦分組。dept 空＝全部。每項多帶 i（在 p.todos 的位置）、left（離期限幾天）。 */
export function todoStats(p, dept) {
  const all = (p.todos || []).map((t, i) => Object.assign({ i, pid: p.id, store: p.store }, t, { left: daysTo(t.due) })).filter((t) => !dept || t.dept === dept);
  const open = all.filter((t) => !t.done);
  const byLeft = (a, b) => a.left - b.left;
  return {
    all, total: all.length,
    doneList: all.filter((t) => t.done), doneN: all.filter((t) => t.done).length,
    overdue: open.filter((t) => t.left < 0).sort(byLeft),
    soon: open.filter((t) => t.left >= 0 && t.left <= SOON_DAYS).sort(byLeft),
    later: open.filter((t) => t.left > SOON_DAYS).sort(byLeft)
  };
}
/** 跨專案（只算進行中的專案）：projects 是專案清單 */
export function mergeTodoStats(projects, dept) {
  const out = { overdue: [], soon: [], later: [], doneList: [] };
  projects.filter((p) => p.live).forEach((p) => {
    const s = todoStats(p, dept);
    ['overdue', 'soon', 'later', 'doneList'].forEach((k) => out[k].push(...s[k]));
  });
  ['overdue', 'soon', 'later'].forEach((k) => out[k].sort((a, b) => a.left - b.left));
  return out;
}
/** 右邊那句：'逾期 4 天'／'今天到期'／'還有 4 天'／'12/12 做完' */
export function todoDue(t) {
  if (t.done) return { text: `${d(t.done)} 做完`, bad: false };
  if (t.left < 0) return { text: `逾期 ${-t.left} 天`, bad: true };
  if (t.left === 0) return { text: '今天到期', bad: true };
  return { text: `還有 ${t.left} 天`, bad: false };
}
export const deptCounts = (p) => DEPTS.map((name) => ({ name, n: (p.todos || []).filter((t) => t.dept === name).length }));

// ---------- 變更單與預算（金額在這裡算；正式版由後端算） ----------
/** state：wait 等加盟主簽回｜signed 已簽回還沒通知廠商｜work 廠商施工中｜done 完工。沒簽回的不算進預估總額。 */
export function changeStats(p) {
  const list = p.changes || [];
  const counted = list.filter((c) => c.state !== 'wait');
  const delta = counted.reduce((sum, c) => sum + c.amt, 0);
  const est = p.budget + delta;
  const wait = list.filter((c) => c.state === 'wait');
  return {
    delta, est, over: est - p.budget, countedN: counted.length,
    waitN: wait.length, waitSum: wait.reduce((n, c) => n + c.amt, 0),
    stuck: list.filter((c) => c.state === 'wait' || c.state === 'signed'),
    unbilled: est - p.billed,
    billedPct: est > 0 ? Math.round(p.billed / est * 100) : 0
  };
}
/** 一張變更單一句話：卡在誰那裡 */
export function changeLine(c) {
  const more = c.days > 0 ? ` · 工期多 ${c.days} 天` : '';
  if (c.state === 'wait') return `等加盟主簽回 · 第 ${c.waitDays || 1} 天`;
  if (c.state === 'signed') return `已簽回，還沒通知廠商 · ${c.vendor}`;
  if (c.state === 'work') return `廠商施工中 · ${c.vendor}${more}`;
  return `完工 ${d(c.finished)} · ${c.vendor}${more}`;
}
/** 預算那句：{ text:'超出原預算 86,000', kind:'bad'|'ok'|'' }（讀專案上算好的 c.changes） */
export function budgetLine(p, money) {
  const s = p.c.changes;
  if (s.over > 0) return { text: `超出原預算 ${money(s.over)}`, kind: 'bad' };
  if (s.over < 0) return { text: `比原預算少 ${money(-s.over)}`, kind: 'ok' };
  return { text: '在原預算內', kind: '' };
}

// ---------- 施工日誌 ----------
export function diaryInfo(p) {
  const list = p.diary || [];
  const last = list[0] || null;
  return { last, n: list.length, wroteToday: !!(last && String(last.date).indexOf(TODAY) === 0) };
}

// ---------- 點交 ----------
/** state：todo 還沒到｜doing 點交中｜done 點交完成。缺失 state：open 待修｜fixed 修好了等複查｜closed 複查過 */
export function handoverStats(p) {
  const h = p.handover || { state: 'todo', date: '', items: [], defects: [] };
  const items = h.items || [];
  const defects = h.defects || [];
  return {
    state: h.state, date: h.date, items, total: items.length,
    okN: items.filter((x) => x.ok).length,
    badN: items.filter((x) => x.bad).length,
    notOkN: items.filter((x) => !x.ok).length,          // 還沒確認（含有問題的）
    untouchedN: items.filter((x) => !x.ok && !x.bad).length,
    openDefects: defects.filter((x) => x.state === 'open'),
    fixedDefects: defects.filter((x) => x.state === 'fixed'),   // 修好了，等複查
    defects
  };
}

// ---------- 圖面 ----------
/** files：這家店的圖面（每份一列，帶 date） */
export function docsInfo(files) {
  const list = files || [];
  const latest = list.slice().sort((a, b) => dateNum(b.date) - dateNum(a.date))[0] || null;
  return { files: list, n: list.length, latest };
}
