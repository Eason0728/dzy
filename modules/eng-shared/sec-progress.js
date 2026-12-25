/** modules/eng-shared/sec-progress.js — 進度：四格數字＋八站時間線（延後的原因與「完成了」按鈕都放在那一站）。數字與日期都讀後端。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import { SIGN_HINT } from './consts.js';

function fourCells(p, v) {
  const s = p.c.stations;
  const go = (tab) => ({ act: 'go', attrs: C.goAttr({ id: p.id, tab }) });
  const nx = s.next;
  const next = nx
    ? { k: '下一站', v: U.esc(nx.name), s: `${C.d(nx.plan)}・${C.leftText(nx.left)}`, bad: nx.left != null && nx.left < 0 }
    : { k: '進度', v: '已開幕', s: `${C.d(p.open)} 開幕` };
  const t = p.todoSum;
  if (p.sum && t && v.edit) {
    const b = C.budgetLine(p);
    return U.kpis([
      next,
      Object.assign({ k: '待辦', v: `${t.doneN} / ${t.total}`, unit: '完成', s: t.overdueN ? `逾期 ${t.overdueN} 項` : t.soonN ? `7 天內到期 ${t.soonN} 項` : t.doneN === t.total ? '都做完了' : '沒有快到期的', bad: t.overdueN > 0 }, go('todo')),
      Object.assign({ k: '變更單', v: (p.changes || []).length, unit: '張', s: p.sum.waitN ? `${p.sum.waitN} 張等加盟主簽回` : (p.changes || []).length ? '都簽回了' : '還沒開過', warn: p.sum.waitN > 0 }, go('changes')),
      Object.assign({ k: '預估總額', v: U.money(p.sum.est), s: b.text, bad: b.kind === 'bad', ok: b.kind === 'ok' }, go('changes'))
    ]);
  }
  const train = s.list[5];
  const mine = (p.todos || []).filter((x) => x.deptCode === 'ops' && !x.done).length;
  const cells = [
    next,
    train ? { k: train.name, v: C.d(train.done || train.plan), s: train.done ? '已完成' : train.plan !== train.orig ? `原訂 ${C.d(train.orig)}` : '照原訂' } : null,
    { k: '開幕', v: C.d(p.open), s: p.opened ? '已開幕' : (p.lateLine ? p.lateLine.text : ''), bad: !p.opened && p.late > 0 }
  ].filter(Boolean);
  if (t) cells.push(Object.assign({ k: '營運部待辦', v: mine, unit: '項沒完成', s: `全部待辦完成 ${t.doneN} / ${t.total}` }, go('todo')));
  return U.kpis(cells);
}

function stationRows(p, v) {
  const s = p.c.stations;
  return s.list.map((x) => {
    const now = !!s.next && x.i === s.next.i;
    const moved = x.orig !== (x.done || x.plan);
    return {
      n: x.idx, text: U.esc(x.name), state: x.done ? 'done' : now ? 'now' : 'todo',
      word: x.done ? '完成' : '預計', date: C.d(x.done || x.plan), orig: moved ? C.d(x.orig) : '',
      tag: x.late > 0 ? U.tag(`晚 ${x.late} 天`, 'bad') : x.late < 0 ? U.tag(`早 ${-x.late} 天`, 'ok') : '', why: x.late !== 0 ? U.esc(x.why) : '',
      actions: now && v.edit ? U.btn('改預計日', 'prog-edit', { kind: 'secondary', attrs: { 'data-i': x.i } }) + U.btn(`${U.esc(x.name)}完成了`, 'prog-done', { kind: 'primary', attrs: { 'data-i': x.i } }) : ''
    };
  });
}

export default {
  id: 'progress', name: '進度', short: '進度',
  can: (v, p) => !!(p && p.c && p.c.stations),
  today() { return []; },
  badge() { return 0; },
  page(p, v) {
    // 能改的人：標題右邊是「改日期」；其他人看到今天是哪天（今天讀後端）
    const head = U.cardHead('時間線', v.edit ? U.link('改日期', 'prog-edit') : `今天 ${C.d(v.today)}`);
    return fourCells(p, v) + (v.edit && p.sum && p.sum.waitN ? U.hint(SIGN_HINT) : '') + U.card(head + U.timeline(stationRows(p, v)));
  },
  footer() { return null; },
  async on(act, el, env) {
    if (act === 'prog-edit') {
      const i = el.getAttribute('data-i');
      env.nav({ id: env.p.id, tab: 'progress', form: 'prog-edit', i: i == null ? '' : i });
      return true;
    }
    if (act === 'prog-done') { env.nav({ id: env.p.id, tab: 'progress', form: 'prog-done', i: el.getAttribute('data-i') }); return true; }
    return false;
  },
  css: ``
};
