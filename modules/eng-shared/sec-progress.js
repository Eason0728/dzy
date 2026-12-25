/** modules/eng-shared/sec-progress.js — 進度：四格數字＋八站時間線（延後的原因與「完成了」按鈕都放在那一站） */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';
import { TODAY_TEXT } from './consts.js';

function fourCells(p, v) {
  const s = p.c.stations;
  const t = p.c.todo;
  const go = (tab) => ({ act: 'go', attrs: C.goAttr({ id: p.id, tab }) });
  const left = s.next ? C.daysTo(s.next.plan) : 0;
  const next = s.next
    ? { k: '下一站', v: U.esc(s.next.name), s: `${C.d(s.next.plan)}・${left > 0 ? `還有 ${left} 天` : left === 0 ? '就是今天' : `過了 ${-left} 天`}`, bad: left < 0 }
    : { k: '進度', v: '已開幕', s: `${C.d(p.open)} 開幕` };
  if (!v.eng) {
    const train = s.list[5];
    const mine = C.todoStats(p, '營運部');
    return U.kpis([
      next,
      { k: train.name, v: C.d(train.done || train.plan), s: train.done ? '已完成' : train.plan !== train.orig ? `原訂 ${C.d(train.orig)}` : '照原訂' },
      { k: '開幕', v: C.d(p.open), s: s.opened ? '已開幕' : p.late > 0 ? `比原訂晚 ${p.late} 天` : '照原訂', bad: !s.opened && p.late > 0 },
      Object.assign({ k: '營運部待辦', v: mine.total - mine.doneN, unit: '項沒完成', s: `全部待辦完成 ${t.doneN} / ${t.total}` }, go('todo'))
    ]);
  }
  const c = p.c.changes;
  const b = C.budgetLine(p, U.money);
  return U.kpis([
    next,
    Object.assign({ k: '待辦', v: `${t.doneN} / ${t.total}`, unit: '完成', s: t.overdue.length ? `逾期 ${t.overdue.length} 項` : t.soon.length ? `7 天內到期 ${t.soon.length} 項` : t.doneN === t.total ? '都做完了' : '沒有快到期的', bad: t.overdue.length > 0 }, go('todo')),
    Object.assign({ k: '變更單', v: p.changes.length, unit: '張', s: c.waitN ? `${c.waitN} 張等加盟主簽回` : p.changes.length ? '都簽回了' : '還沒開過', warn: c.waitN > 0 }, go('changes')),
    Object.assign({ k: '預估總額', v: U.money(c.est), s: b.text, bad: b.kind === 'bad', ok: b.kind === 'ok' }, go('changes'))
  ]);
}

function stationRows(p, v) {
  const s = p.c.stations;
  return s.list.map((x) => {
    const now = !!s.next && x.i === s.next.i;
    const moved = x.orig !== (x.done || x.plan);
    return {
      n: x.i + 1, text: U.esc(x.name), state: x.done ? 'done' : now ? 'now' : 'todo',
      word: x.done ? '完成' : '預計', date: C.d(x.done || x.plan), orig: moved ? C.d(x.orig) : '',
      tag: x.late > 0 ? U.tag(`晚 ${x.late} 天`, 'bad') : '', why: x.late > 0 ? U.esc(x.why) : '',
      actions: now && v.edit ? U.btn('改預計日', 'prog-edit', { kind: 'secondary', attrs: { 'data-i': x.i } }) + U.btn(`${U.esc(x.name)}完成了`, 'prog-done', { kind: 'primary', attrs: { 'data-i': x.i } }) : ''
    };
  });
}

export default {
  id: 'progress', name: '進度', short: '進度',
  can: (v) => v.progress,
  today() { return []; },
  badge() { return 0; },
  page(p, v) {
    // 工程部：標題右邊是「改日期」（任何一站都能改，包括已完成的）；其他人看到今天是哪天
    const head = U.cardHead('時間線', v.edit ? U.link('改日期', 'prog-edit') : `今天 ${TODAY_TEXT}`);
    return fourCells(p, v) + U.card(head + U.timeline(stationRows(p, v)));
  },
  footer() { return null; },
  async on(act, el, env) {
    if (act === 'prog-edit') {
      const i = el.getAttribute('data-i');
      env.nav({ id: env.p.id, tab: 'progress', form: 'prog-edit', i: i == null ? '' : i });
      return true;
    }
    if (act === 'prog-done') {
      const i = Number(el.getAttribute('data-i'));
      const st = env.p.c.stations.list[i];
      if (!(await env.confirm(`「${st.name}」完成了嗎？完成日會記成今天。`))) return true;
      await env.run(() => Store.finishStation(env.p.id, i), `${st.name}完成了`);
      return true;
    }
    return false;
  },
  css: ``
};
