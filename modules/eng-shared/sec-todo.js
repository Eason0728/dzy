/** modules/eng-shared/sec-todo.js — 待辦（專案內）、全部待辦（跨專案）、檢核表範本。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';
import { DEPTS } from './consts.js';

/**
 * 一項待辦。工程部：左邊打勾圈（做完／沒做完）、點其他地方是改期限與部門；其他身分只看，不能按勾。
 * 跨專案的清單：營運部點一列＝進那家店的待辦頁；工程部點一列＝改那一項。
 */
function todoRow(t, v, withStore) {
  const due = C.todoDue(t);
  const sub = [withStore ? U.esc(t.store) : '', U.esc(t.dept)].filter(Boolean).join(' · ');
  const base = { title: U.esc(t.text), sub, right: due.bad ? U.bad(due.text) : U.muted(due.text), rightSub: t.done ? '' : `期限 ${C.d(t.due)}` };
  if (v.edit) {
    return U.row(Object.assign(base, {
      lead: U.check({ on: !!t.done, act: 'todo-toggle', attrs: ` data-pid="${t.pid}" data-i="${t.i}"`, label: `${t.text}（${t.done ? '已做完，點一下改回沒做' : '點一下打勾做完'}）` }),
      act: 'todo-open', attrs: ` data-pid="${t.pid}" data-i="${t.i}"${withStore ? ' data-from="all"' : ''}`, chevron: true
    }));
  }
  if (withStore) return U.row(Object.assign(base, { act: 'go', attrs: C.goAttr({ id: t.pid, tab: 'todo' }), chevron: true }));
  return U.row(base);
}
function groups(s, v, withStore) {
  const g = (name, list) => (list.length ? U.band(`${name} ${list.length}`) + list.map((t) => todoRow(t, v, withStore)).join('') : '');
  return g('逾期', s.overdue) + g('7 天內', s.soon) + g('之後', s.later) + g('做完了', s.doneList);
}
const readonly = (v) => (v.edit ? '' : U.readonlyLine('只能查看，要改請找工程部'));

export default {
  id: 'todo', name: '待辦', short: '待辦',
  can: (v) => v.todo,
  today(p) {
    return p.c.todo.overdue.map((t) => ({ title: `${t.text} 逾期 ${-t.left} 天`, sub: `${t.dept} · 期限 ${C.d(t.due)}`, bad: true, overdue: true, go: { id: p.id, tab: 'todo' } }));
  },
  badge(p) { return p.c.todo.overdue.length; },
  page(p, v, st) {
    if (st.dept === undefined) st.dept = v.eng ? '' : '營運部';
    const all = p.c.todo;
    const s = C.todoStats(p, st.dept);
    const pills = [{ v: '', text: '全部', n: all.total }].concat(C.deptCounts(p).filter((x) => x.n).map((x) => ({ v: x.name, text: x.name, n: x.n })));
    return U.lead(`做完 ${all.doneN}／${all.total}${all.overdue.length ? '，' + U.bad(`逾期 ${all.overdue.length} 項`) : ''}`)
      + U.pills(pills, st.dept, 'todo-dept')
      + (s.total ? U.card(groups(s, v, false)) : U.card(U.none('這個部門沒有待辦')))
      + (v.edit ? U.btn(`${U.icon.plus}<span>加一項待辦</span>`, 'todo-add', { kind: 'secondary', block: true }) : '');
  },
  footer() { return null; },
  /** 全部待辦（跨專案）。g 是 store.listTodos() 的結果 */
  allTodoPage(v, st, g) {
    if (st.allDept === undefined) st.allDept = v.eng ? '' : '營運部';
    const pills = [{ v: '', text: '全部' }].concat(DEPTS.map((x) => ({ v: x, text: x })));
    const head = U.headline([g.overdue.length ? U.bad(`逾期 ${g.overdue.length} 項`) : '', `7 天內到期 ${g.soon.length} 項`].filter(Boolean).join('，'), '');
    const any = g.overdue.length + g.soon.length + g.later.length + g.doneList.length;
    const tpl = v.tpl ? U.card(U.row({ title: '檢核表範本', sub: '新專案建立時自動帶入的待辦', chevron: true, act: 'go', attrs: C.goAttr({ _view: 'tpl' }) })) : '';
    return head + U.pills(pills, st.allDept, 'todo-alldept')
      + (any ? U.card(groups(g, v, true)) : U.card(U.none('這個部門沒有待辦')))
      + tpl + readonly(v);
  },
  /** 檢核表範本。list 是 store.getTemplate() 的結果 */
  templatePage(v, st, list) {
    const rows = DEPTS.map((dept) => {
      const items = list.filter((t) => t.dept === dept);
      return items.length ? U.band(`${dept} ${items.length}`) + items.map((t) => U.row({ title: U.esc(t.text), sub: U.esc(t.rule), chevron: true, act: 'tpl-open', attrs: { 'data-i': t.i } })).join('') : '';
    }).join('');
    return U.backRow('全部待辦', C.goAttr({ _view: 'todo' }))
      + U.headline(`${list.length} 項，新專案建立時自動帶入`, '期限照哪一站的前後幾天自動算')
      + U.card(rows)
      + U.acts(U.btn(`${U.icon.plus}<span>加一項</span>`, 'tpl-add', { kind: 'secondary' }), U.btn('貼上匯入', 'tpl-import', { kind: 'secondary' }));
  },
  async on(act, el, env) {
    if (act === 'todo-dept') { env.st.dept = el.getAttribute('data-v') || ''; env.rerender(); return true; }
    if (act === 'todo-alldept') { env.st.allDept = el.getAttribute('data-v') || ''; env.rerender(); return true; }
    const pid = el.getAttribute('data-pid');
    const i = el.getAttribute('data-i');
    if (act === 'todo-toggle') { await env.run(() => Store.toggleTodo(pid, Number(i))); return true; }
    if (act === 'todo-open') { env.nav(Object.assign({ id: pid, tab: 'todo', form: 'todo-edit', i }, el.getAttribute('data-from') ? { from: 'all' } : {})); return true; }
    if (act === 'todo-add') { env.nav({ id: env.p.id, tab: 'todo', form: 'todo-add' }); return true; }
    if (act === 'tpl-open') { env.nav({ form: 'tpl-edit', i }, 'tpl'); return true; }
    if (act === 'tpl-add') { env.nav({ form: 'tpl-add' }, 'tpl'); return true; }
    if (act === 'tpl-import') { env.nav({ form: 'tpl-import' }, 'tpl'); return true; }
    return false;
  },
  css: ``
};
