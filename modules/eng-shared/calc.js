/**
 * modules/eng-shared/calc.js — 從假資料算出來的數字與句子。
 * 全模組共用：清單、專案頁、各段、首頁提醒的數字都從這裡拿，才不會同一件事兩個數字。
 * 今天固定當成 12/24（四）。正式版這些由後端算。
 */
'use strict';

import { PROJECTS, STATIONS, DEPTS, DOC_STORES, DOC_FILES } from './data.js';

export const TODAY = '12/24';
export const TODAY_TEXT = '12/24（四）';

/** '01/09' → '1/9'；'12/23（三）' → '12/23（三）' */
export const d = (s) => String(s || '').replace(/^0(\d)\//, '$1/').replace(/\/0(\d)/, '/$1');

/** 換頁用：row({ act: 'go', attrs: goAttr({ id: 'P1', tab: 'changes' }) })；index.js 會讀 data-go 去換頁 */
export const goAttr = (params) => ` data-go="${JSON.stringify(params || {}).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;

/** 離今天還有幾天（假資料的日期只有月日：8 月以後算 2026、之前算 2027） */
const utc = (s) => { const m = /^(\d+)\/(\d+)/.exec(String(s || '')); return m ? Date.UTC(Number(m[1]) >= 8 ? 2026 : 2027, Number(m[1]) - 1, Number(m[2])) : 0; };
export const daysTo = (s) => Math.round((utc(s) - utc(TODAY)) / 86400000);

export const projectById =(id) => PROJECTS.find((p) => p.id === id) || null;

// ---------- 進度 ----------
/** 八站：{ list:[{name,i,orig,plan,done,late,why}], doneN, total, next, opened } */
export function stationInfo(p) {
  const list = p.stations.map((s, i) => Object.assign({ name: STATIONS[i], i }, s));
  const doneN = list.filter((s) => s.done).length;
  return { list, doneN, total: list.length, next: list.find((s) => !s.done) || null, opened: doneN === list.length };
}
/** 專案算不算「進行中」 */
export const isLive = (p) => !stationInfo(p).opened;
/** 一句開幕現況的兩半：{ main:'預計 2/6 開幕', tail:'比原訂晚 8 天', bad:true } */
export function openLine(p) {
  if (stationInfo(p).opened) return { main: `${d(p.open)} 已開幕`, tail: '', bad: false };
  if (p.late > 0) return { main: `預計 ${d(p.open)} 開幕`, tail: `比原訂晚 ${p.late} 天`, bad: true };
  return { main: `預計 ${d(p.open)} 開幕`, tail: '照原訂日期', bad: false };
}
/** 晚在哪幾站：'圖面定稿晚 3 天、設備進場晚 5 天'（沒有晚＝空字串） */
export const lateParts = (p) => stationInfo(p).list.filter((s) => s.late > 0).map((s) => `${s.name}晚 ${s.late} 天`).join('、');

// ---------- 待辦 ----------
/** 一個專案的待辦分組。dept 空＝全部。每項多帶 i（在 p.todos 的位置）。 */
export function todoStats(p, dept) {
  const all = p.todos.map((t, i) => Object.assign({ i, pid: p.id, store: p.store }, t)).filter((t) => !dept || t.dept === dept);
  const open = all.filter((t) => !t.done);
  const byLeft = (a, b) => a.left - b.left;
  return {
    all, total: all.length,
    doneList: all.filter((t) => t.done), doneN: all.filter((t) => t.done).length,
    overdue: open.filter((t) => t.left < 0).sort(byLeft),
    soon: open.filter((t) => t.left >= 0 && t.left <= 7).sort(byLeft),
    later: open.filter((t) => t.left > 7).sort(byLeft)
  };
}
/** 跨專案（只算進行中的專案） */
export function allTodoStats(dept) {
  const out = { overdue: [], soon: [], later: [], doneList: [] };
  PROJECTS.filter(isLive).forEach((p) => {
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
export const deptCounts = (p) => DEPTS.map((name) => ({ name, n: p.todos.filter((t) => t.dept === name).length }));

// ---------- 變更單與預算 ----------
/** state：wait 等加盟主簽回｜signed 已簽回還沒通知廠商｜work 廠商施工中｜done 完工。沒簽回的不算進預估總額。 */
export function changeStats(p) {
  const counted = p.changes.filter((c) => c.state !== 'wait');
  const delta = counted.reduce((sum, c) => sum + c.amt, 0);
  const est = p.budget + delta;
  return {
    delta, est, over: est - p.budget, countedN: counted.length,
    stuck: p.changes.filter((c) => c.state === 'wait' || c.state === 'signed'),
    rest: p.changes.filter((c) => c.state === 'work' || c.state === 'done'),
    unbilled: est - p.billed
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
/** 預算那句：{ text:'超出原預算 86,000', kind:'bad'|'ok'|'' } */
export function budgetLine(p, money) {
  const s = changeStats(p);
  if (s.over > 0) return { text: `超出原預算 ${money(s.over)}`, kind: 'bad' };
  if (s.over < 0) return { text: `比原預算少 ${money(-s.over)}`, kind: 'ok' };
  return { text: '在原預算內', kind: '' };
}

// ---------- 施工日誌 ----------
export function diaryInfo(p) {
  const last = p.diary[0] || null;
  return { last, n: p.diary.length, wroteToday: !!(last && String(last.date).indexOf(TODAY) === 0) };
}

// ---------- 點交 ----------
/** state：todo 還沒到｜doing 點交中｜done 點交完成 */
export function handoverStats(p) {
  const h = p.handover;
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
const DOC_EXTRA = [
  { cat: '其他', name: '設備規格書', ver: 1, date: '11/20', by: '示範工程師乙', type: 'PDF', why: '' },
  { cat: '消防安檢', name: '消防安檢合格證明', ver: 1, date: '12/01', by: '示範工程師乙', type: 'PDF', why: '' }
];
const md = (s) => { const m = /^(\d+)\/(\d+)/.exec(String(s || '')); return m ? Number(m[1]) * 100 + Number(m[2]) : 0; };
export const docStore = (id) => DOC_STORES.find((s) => s.id === id) || null;
/** 某家店的圖面（原型：幾家店共用同一組示範檔，數量與最後更新日照 DOC_STORES，才不會清單寫 9 份、點進去 7 份） */
export function docFiles(id) {
  const s = docStore(id);
  if (!s || !s.files) return [];
  if (id === 'P1') return DOC_FILES.slice();
  const list = DOC_FILES.concat(DOC_EXTRA).slice(0, s.files).map((f) => Object.assign({}, f));
  const cap = md(s.updated);
  list.forEach((f) => { if (md(f.date) > cap) f.date = s.updated; });
  if (list.length && !list.some((f) => md(f.date) === cap)) list[0].date = s.updated;
  return list;
}
export function docsInfo(id) {
  const files = docFiles(id);
  const latest = files.slice().sort((a, b) => md(b.date) - md(a.date))[0] || null;
  return { files, n: files.length, latest };
}
export const docDateNum = md;
