/** modules/eng-shared/sec-todo.js — 待辦（專案內）、全部待辦、檢核表範本。暫時版。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import { DEPTS, TEMPLATE } from './data.js';

function todoRow(t, role, withStore) {
  const due = C.todoDue(t);
  const sub = [withStore ? t.store : '', t.dept, `期限 ${C.d(t.due)}`].filter(Boolean).join(' · ');
  return U.row({ title: t.text, sub, right: due.bad ? U.bad(due.text) : U.muted(due.text), lead: role === 'eng' ? U.check({ on: !!t.done, act: 'todo-toggle', attrs: ` data-pid="${t.pid}" data-i="${t.i}"`, label: t.text }) : '' });
}
function groups(s, role, withStore) {
  const g = (name, list) => (list.length ? U.band(`${name} ${list.length}`) + list.map((t) => todoRow(t, role, withStore)).join('') : '');
  return g('逾期', s.overdue) + g('7 天內', s.soon) + g('之後', s.later) + g('做完了', s.doneList);
}
export default {
  id: 'todo', name: '待辦', short: '待辦',
  can: (role) => role !== 'fin',
  status(p) {
    const s = C.todoStats(p, '');
    const parts = [s.overdue.length ? U.bad(`逾期 ${s.overdue.length} 項`) : '', s.soon.length ? `7 天內到期 ${s.soon.length} 項` : ''].filter(Boolean);
    return { text: parts.join('，') || (s.doneN === s.total ? '都做完了' : '沒有快到期的'), bad: s.overdue.length > 0, right: `${s.doneN}／${s.total}` };
  },
  today(p) {
    return C.todoStats(p, '').overdue.map((t) => ({ title: `${t.text} 逾期 ${-t.left} 天`, sub: `${t.dept} · 期限 ${C.d(t.due)}`, bad: true, overdue: true, go: { id: p.id, tab: 'todo' } }));
  },
  badge(p) { return C.todoStats(p, '').overdue.length; },
  digest(p, role) {
    const s = C.todoStats(p, '');
    return s.overdue.concat(s.soon).slice(0, 4).map((t) => todoRow(t, role, false)).join('') || U.empty('沒有快到期的待辦', '');
  },
  page(p, role, st) {
    if (st.dept === undefined) st.dept = role === 'ops' ? '營運部' : '';
    const all = C.todoStats(p, '');
    const s = C.todoStats(p, st.dept);
    const pills = [{ v: '', text: '全部', n: all.total }].concat(C.deptCounts(p).filter((x) => x.n).map((x) => ({ v: x.name, text: x.name, n: x.n })));
    return U.lead(`做完 ${all.doneN}／${all.total}${all.overdue.length ? '，' + U.bad(`逾期 ${all.overdue.length} 項`) : ''}`) + U.pills(pills, st.dept, 'todo-dept') + U.card(groups(s, role, false));
  },
  footer() { return null; },
  allTodoPage(role, st) {
    if (st.allDept === undefined) st.allDept = role === 'ops' ? '營運部' : '';
    const all = C.allTodoStats(st.allDept);
    const pills = [{ v: '', text: '全部' }].concat(DEPTS.map((x) => ({ v: x, text: x })));
    const head = U.headline([all.overdue.length ? U.bad(`逾期 ${all.overdue.length} 項`) : '', `7 天內到期 ${all.soon.length} 項`].filter(Boolean).join('，'), '');
    const tpl = role === 'eng' ? U.card(U.row({ title: '檢核表範本', sub: `新專案建立時自動帶入，共 ${TEMPLATE.length} 項`, chevron: true, act: 'go', attrs: C.goAttr({ _view: 'tpl' }) })) : '';
    return head + U.pills(pills, st.allDept, 'todo-alldept') + U.card(groups(all, role, true)) + tpl + (role === 'eng' ? '' : U.readonlyLine('只能查看，要改請找工程部'));
  },
  templatePage() {
    const rows = DEPTS.map((dept) => {
      const list = TEMPLATE.filter((t) => t.dept === dept);
      return list.length ? U.band(`${dept} ${list.length}`) + list.map((t) => U.row({ title: t.text, sub: t.rule, chevron: true, act: 'tpl-edit' })).join('') : '';
    }).join('');
    return U.backRow('全部待辦', C.goAttr({ _view: 'todo' })) + U.headline(`${TEMPLATE.length} 項，新專案建立時自動帶入`, '期限照哪一站的前後幾天自動算') + U.card(rows) + U.btn('加一項', 'tpl-add', { kind: 'secondary', block: true });
  },
  on(act, el, env) {
    if (act === 'todo-dept') { env.st.dept = el.getAttribute('data-v') || ''; env.rerender(); return true; }
    if (act === 'todo-alldept') { env.st.allDept = el.getAttribute('data-v') || ''; env.rerender(); return true; }
    if (act === 'todo-toggle') {
      const p = C.projectById(el.getAttribute('data-pid'));
      const t = p && p.todos[Number(el.getAttribute('data-i'))];
      if (t) { t.done = t.done ? '' : C.TODAY; env.rerender(); }
      return true;
    }
    return false;
  },
  css: ``
};
