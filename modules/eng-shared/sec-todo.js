/** modules/eng-shared/sec-todo.js — 待辦（專案內）、全部待辦（跨專案）、檢核表範本。期限的天數、逾期件數都讀後端。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';

/**
 * 一項待辦。能改的人（後端 canCheck）：左邊打勾圈、點其他地方是改期限與部門；其他身分只看，不能按勾。
 * 跨專案的清單：營運部點一列＝進那家店的待辦頁；工程部點一列＝改那一項。
 */
function todoRow(t, v, withStore) {
  const due = C.todoDue(t);
  const sub = [withStore ? U.esc(t.store) : '', U.esc(t.dept)].filter(Boolean).join(' · ');
  const base = { title: U.esc(t.text), sub, right: due.bad ? U.bad(due.text) : U.muted(due.text), rightSub: t.done ? '' : `期限 ${C.d(t.due)}` };
  if (v.edit && t.canCheck) {
    return U.row(Object.assign(base, {
      lead: U.check({ on: !!t.done, act: 'todo-toggle', attrs: ` data-tid="${U.esc(t.id)}" data-ver="${t.ver}" data-done="${t.done ? '1' : ''}"`, label: `${t.text}（${t.done ? '已做完，點一下改回沒做' : '點一下打勾做完'}）` }),
      act: 'todo-open', attrs: ` data-pid="${U.esc(t.pid)}" data-tid="${U.esc(t.id)}"${withStore ? ' data-from="all"' : ''}`, chevron: true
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
  can: (v, p) => !!(p && Array.isArray(p.todos)),
  today() { return []; },
  badge(p) { return p.todoSum ? p.todoSum.overdueN : 0; },
  page(p, v, st) {
    if (st.dept === undefined) st.dept = v.eng ? '' : '營運部';
    const sum = p.todoSum || { doneN: 0, total: p.todos.length, overdueN: 0 };
    const shown = st.dept ? p.todos.filter((t) => t.dept === st.dept) : p.todos;
    const depts = Array.from(new Set(p.todos.map((t) => t.dept)));
    const pills = [{ v: '', text: '全部', n: p.todos.length }].concat(depts.map((name) => ({ v: name, text: name, n: p.todos.filter((t) => t.dept === name).length })));
    return U.lead(`做完 ${sum.doneN}／${sum.total}${sum.overdueN ? '，' + U.bad(`逾期 ${sum.overdueN} 項`) : ''}`)
      + U.pills(pills, st.dept, 'todo-dept')
      + (shown.length ? U.card(groups(C.groupTodos(shown), v, false)) : U.card(U.none(p.todos.length ? '這個部門沒有待辦' : '這家店還沒有待辦')))
      + (v.edit ? U.btn(`${U.icon.plus}<span>加一項待辦</span>`, 'todo-add', { kind: 'secondary', block: true }) : '');
  },
  footer() { return null; },
  /** 全部待辦（跨專案）。g 是 store.listTodos() 的結果 */
  allTodoPage(v, st, g) {
    if (st.allDept === undefined) st.allDept = v.eng ? '' : 'ops';
    const pills = [{ v: '', text: '全部' }].concat(Store.deptList().map((x) => ({ v: Store.deptCode(x), text: x })));
    const head = U.headline([g.overdue.length ? U.bad(`逾期 ${g.overdue.length} 項`) : '', `7 天內到期 ${g.soon.length} 項`].filter(Boolean).join('，'), '');
    const any = g.overdue.length + g.soon.length + g.later.length + g.doneList.length;
    const tpl = v.tpl ? U.card(U.row({ title: '檢核表範本', sub: '新專案建立時自動帶入的待辦', chevron: true, act: 'go', attrs: C.goAttr({ _view: 'tpl' }) })) : '';
    return head + U.pills(pills, st.allDept, 'todo-alldept')
      + (any ? U.card(groups(g, v, true)) : U.card(U.none('這個部門沒有待辦')))
      + tpl + readonly(v);
  },
  /** 檢核表範本。tpl 是 store.getTemplate() 的結果 */
  templatePage(v, st, tpl) {
    const list = tpl.items;
    const rows = Store.deptList().map((dept) => {
      const items = list.filter((t) => t.dept === dept);
      return items.length ? U.band(`${dept} ${items.length}`) + items.map((t) => U.row({ title: U.esc(t.text), sub: U.esc(t.rule), chevron: true, act: 'tpl-open', attrs: { 'data-tid': t.id } })).join('') : '';
    }).join('');
    return U.backRow('全部待辦', C.goAttr({ _view: 'todo' }))
      + U.headline(`${list.length} 項，新專案建立時自動帶入`, '期限照哪一站的前後幾天自動算')
      + (list.length ? U.card(rows) : U.empty('範本是空的', '新專案不會自動帶待辦；按下面的「加一項」開始'))
      + U.acts(U.btn(`${U.icon.plus}<span>加一項</span>`, 'tpl-add', { kind: 'secondary' }), U.btn('貼上匯入', 'tpl-import', { kind: 'secondary' }));
  },
  async on(act, el, env) {
    if (act === 'todo-dept') { env.st.dept = el.getAttribute('data-v') || ''; env.rerender(); return true; }
    if (act === 'todo-alldept') { env.st.allDept = el.getAttribute('data-v') || ''; env.rerender(); return true; }
    const tid = el.getAttribute('data-tid');
    if (act === 'todo-toggle') {
      const done = el.getAttribute('data-done') === '1';
      await env.run(`todo:${tid}:${done}`, (reqId) => Store.checkTodo(tid, !done, Number(el.getAttribute('data-ver')), reqId), null, el);
      return true;
    }
    if (act === 'todo-open') { env.nav(Object.assign({ id: el.getAttribute('data-pid'), tab: 'todo', form: 'todo-edit', t: tid }, el.getAttribute('data-from') ? { from: 'all' } : {})); return true; }
    if (act === 'todo-add') { env.nav({ id: env.p.id, tab: 'todo', form: 'todo-add' }); return true; }
    if (act === 'tpl-open') { env.nav({ form: 'tpl-edit', tpl: tid }, 'tpl'); return true; }
    if (act === 'tpl-add') { env.nav({ form: 'tpl-add' }, 'tpl'); return true; }
    if (act === 'tpl-import') { env.nav({ form: 'tpl-import' }, 'tpl'); return true; }
    return false;
  },
  css: ``
};
