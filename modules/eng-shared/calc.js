/**
 * modules/eng-shared/calc.js — 只有「顯示用」的小工具：日期怎麼寫、千分位、把後端給的待辦依「還有幾天」分段。
 * 金額（預估總額、超出原預算、已請款比例）、延後幾天、狀態一律由後端算好給（sum、late、todoSum、left、lateLine…），這裡不算。
 * 日期一律是後端的 'YYYY-MM-DD'；畫面上寫成 '12/24'（月日不補零）。
 */
'use strict';

import { SOON_DAYS } from './consts.js';

/** '2026-12-09' → '12/9'；'12/23（三）' 之類不是 ISO 的原樣放回 */
export const d = (s) => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(s || ''));
  return m ? `${Number(m[1])}/${Number(m[2])}` : String(s || '');
};

/** '2026-12-24' → '12/24（四）'：日期後面加星期（日誌用）。不是 ISO 的原樣放回 */
export const dw = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  if (!m) return d(s);
  const wd = '日一二三四五六'[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
  return `${d(s)}（${wd}）`;
};

/** 換頁用：row({ act: 'go', attrs: goAttr({ id: 'P1', tab: 'changes' }) })；index.js 會讀 data-go 去換頁 */
export const goAttr = (params) => ` data-go="${JSON.stringify(params || {}).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;

/** 離某天還有幾天的白話（天數是後端給的 left；null＝沒有日期） */
export function leftText(left) {
  if (left == null) return '';
  return left > 0 ? `還有 ${left} 天` : left === 0 ? '就是今天' : `過了 ${-left} 天`;
}

/** 一句開幕現況的兩半（讀後端的 open／late／lateLine／opened） */
export function openLine(p) {
  if (p.opened) return { main: `${d(p.open)} 已開幕`, tail: '', bad: false };
  const ll = p.lateLine || { text: '', kind: '' };
  return { main: `預計 ${d(p.open)} 開幕`, tail: ll.text, bad: ll.kind === 'bad' };
}

/** 待辦依後端給的 left（離期限幾天）分段，只是排版；數量與逾期件數以 todoSum 為準 */
export function groupTodos(list) {
  const open = (list || []).filter((t) => !t.done);
  const byLeft = (a, b) => (a.left == null ? 1e9 : a.left) - (b.left == null ? 1e9 : b.left);
  return {
    overdue: open.filter((t) => t.left != null && t.left < 0).sort(byLeft),
    soon: open.filter((t) => t.left != null && t.left >= 0 && t.left <= SOON_DAYS).sort(byLeft),
    later: open.filter((t) => t.left == null || t.left > SOON_DAYS).sort(byLeft),
    doneList: (list || []).filter((t) => t.done)
  };
}
/** 右邊那句：'逾期 4 天'／'今天到期'／'還有 4 天'／'12/12 做完'（天數讀後端的 left） */
export function todoDue(t) {
  if (t.done) return { text: `${d(t.done)} 做完`, bad: false };
  if (t.left == null) return { text: '', bad: false };
  if (t.left < 0) return { text: `逾期 ${-t.left} 天`, bad: true };
  if (t.left === 0) return { text: '今天到期', bad: true };
  return { text: `還有 ${t.left} 天`, bad: false };
}

/** 一張變更單一句話：卡在誰那裡（waitDays 是後端算的） */
export function changeLine(c) {
  const more = c.days > 0 ? ` · 工期多 ${c.days} 天` : '';
  const v = c.vendor ? ` · ${c.vendor}` : '';
  if (c.state === 'wait') return `等加盟主簽回 · 第 ${Math.max(1, c.waitDays || 0)} 天`;
  if (c.state === 'signed') return `已簽回，還沒通知廠商${v}`;
  if (c.state === 'work') return `廠商施工中${v}${more}`;
  return `完工 ${d(c.finished)}${v}${more}`;
}

/** 預算那句：直接用後端給的 sum.line（{ text, kind }） */
export function budgetLine(p) {
  const l = p.sum && p.sum.line;
  return l ? { text: l.text, kind: l.kind || '' } : { text: '', kind: '' };
}

/** 檔案大小的白話：26 MB、120 KB */
export function sizeText(n) {
  const b = Number(n) || 0;
  return b >= 1048576 ? `${Math.round(b / 104857.6) / 10} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}
