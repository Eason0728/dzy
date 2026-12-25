/** modules/eng-shared/sec-progress.js — 進度：四格數字＋八站時間線（延後的原因與「完成了」按鈕都放在那一站） */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';

function fourCells(p, role) {
  const s = C.stationInfo(p);
  const t = C.todoStats(p, '');
  const go = (tab) => ({ act: 'go', attrs: C.goAttr({ id: p.id, tab }) });
  const left = s.next ? C.daysTo(s.next.plan) : 0;
  const next = s.next
    ? { k: '下一站', v: U.esc(s.next.name), s: `${C.d(s.next.plan)}・${left > 0 ? `還有 ${left} 天` : left === 0 ? '就是今天' : `過了 ${-left} 天`}`, bad: left < 0 }
    : { k: '進度', v: '已開幕', s: `${C.d(p.open)} 開幕` };
  if (role !== 'eng') {
    const train = s.list[5];
    const mine = C.todoStats(p, '營運部');
    return U.kpis([
      next,
      { k: train.name, v: C.d(train.done || train.plan), s: train.done ? '已完成' : train.plan !== train.orig ? `原訂 ${C.d(train.orig)}` : '照原訂' },
      { k: '開幕', v: C.d(p.open), s: s.opened ? '已開幕' : p.late > 0 ? `比原訂晚 ${p.late} 天` : '照原訂', bad: !s.opened && p.late > 0 },
      Object.assign({ k: '營運部待辦', v: mine.total - mine.doneN, unit: '項沒完成', s: `全部待辦完成 ${t.doneN} / ${t.total}` }, go('todo'))
    ]);
  }
  const c = C.changeStats(p);
  const b = C.budgetLine(p, U.money);
  const wait = c.stuck.filter((x) => x.state === 'wait').length;
  return U.kpis([
    next,
    Object.assign({ k: '待辦', v: `${t.doneN} / ${t.total}`, unit: '完成', s: t.overdue.length ? `逾期 ${t.overdue.length} 項` : t.soon.length ? `7 天內到期 ${t.soon.length} 項` : t.doneN === t.total ? '都做完了' : '沒有快到期的', bad: t.overdue.length > 0 }, go('todo')),
    Object.assign({ k: '變更單', v: p.changes.length, unit: '張', s: wait ? `${wait} 張等加盟主簽回` : p.changes.length ? '都簽回了' : '還沒開過', warn: wait > 0 }, go('changes')),
    Object.assign({ k: '預估總額', v: U.money(c.est), s: b.text, bad: b.kind === 'bad', ok: b.kind === 'ok' }, go('changes'))
  ]);
}

function stationRows(p, role) {
  const s = C.stationInfo(p);
  return s.list.map((x) => {
    const now = !!s.next && x.i === s.next.i;
    const moved = x.orig !== (x.done || x.plan);
    return {
      n: x.i + 1, text: U.esc(x.name), state: x.done ? 'done' : now ? 'now' : 'todo',
      word: x.done ? '完成' : '預計', date: C.d(x.done || x.plan), orig: moved ? C.d(x.orig) : '',
      tag: x.late > 0 ? U.tag(`晚 ${x.late} 天`, 'bad') : '', why: x.late > 0 ? U.esc(x.why) : '',
      actions: now && role === 'eng' ? U.btn('改預計日', 'prog-edit', { kind: 'secondary' }) + U.btn(`${U.esc(x.name)}完成了`, 'prog-done', { kind: 'primary' }) : ''
    };
  });
}

export default {
  id: 'progress', name: '進度', short: '進度',
  can: (role) => role !== 'fin',
  status(p) {
    const s = C.stationInfo(p);
    return s.opened ? { text: `${C.d(p.open)} 已開幕`, right: `${s.total}／${s.total} 站` } : { text: `下一站 ${s.next.name} ${C.d(s.next.plan)}`, right: `${s.doneN}／${s.total} 站` };
  },
  today() { return []; },
  badge() { return 0; },
  digest() { return ''; },
  page(p, role) {
    return fourCells(p, role) + U.card(U.cardHead('時間線', `今天 ${C.TODAY_TEXT}`) + U.timeline(stationRows(p, role)));
  },
  footer() { return null; },
  on() { return false; },
  css: ``
};
