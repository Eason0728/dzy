/** modules/eng-shared/sec-todo.js — 待辦（專案內）、全部待辦（跨專案）、檢核表範本、預設點交清單。期限的天數、逾期件數都讀後端。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';
import { HV_STALE_MSG, HV_MAX } from './consts.js';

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

/** 預設點交清單上下移一格。送出中整頁清單先按不了，免得連點拿舊版本再送、被當成別人改過 */
async function move(env, i, step, el) {
  const st = env.st;
  const tpl = st.hvTpl;
  const j = i + step;
  if (!tpl || st.hvBusy || !tpl.items[i] || !tpl.items[j]) return;
  const items = tpl.items.slice();
  items[i] = tpl.items[j];
  items[j] = tpl.items[i];
  const root = el.closest('.eng-root');
  const btns = Array.from(root.querySelectorAll('.eng-hvd button, [data-act="hvt-add"]')).filter((b) => !b.disabled);
  st.hvBusy = true;
  btns.forEach((b) => { b.disabled = true; });
  let r = null;
  try {
    r = await env.run(`hvt:${i}:${step}:${tpl.ver}`, async (reqId) => {
      const res = await Store.saveHvTemplate(items, tpl.ver, reqId);
      if (res.ok) st.hvStale = false;
      if (res.conflict) st.hvStale = true;   // 重畫時在最上面寫清楚「剛才那次沒有存進去」
      return res;
    });
  } finally {
    st.hvBusy = false;
    if (!r || (!r.ok && !r.conflict)) btns.forEach((b) => { b.disabled = false; });   // 沒重畫：按鈕還原
  }
}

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
    const hvtpl = v.tpl ? U.card(U.row({ title: '預設點交清單', sub: '之後開始點交的店，會自動帶入這份清單', chevron: true, act: 'go', attrs: C.goAttr({ _view: 'hvtpl' }) })) : '';
    return head + U.pills(pills, st.allDept, 'todo-alldept')
      + (any ? U.card(groups(g, v, true)) : U.card(U.none('這個部門沒有待辦')))
      + tpl + hvtpl + readonly(v);
  },
  /** 預設點交清單。tpl 是 store.getHvTemplate() 的結果；畫面上這一份記在 st.hvTpl，按箭頭時用它的版本送出 */
  hvTplPage(v, st, tpl) {
    st.hvTpl = tpl;
    const list = tpl.items;
    const arrow = (i, act, text, label, off) => `<button type="button" class="eng-hvd-mv" data-act="${act}" data-n="${i}" aria-label="${U.esc(label)}"${off ? ' disabled' : ''}>${text}</button>`;
    const rows = list.map((x, i) => `<div class="eng-hvd"><button type="button" class="eng-hvd-main" data-act="hvt-open" data-n="${i}"><span class="eng-hvd-no">${i + 1}</span><span class="eng-hvd-t"><small>${U.esc(x.area)}</small><b>${U.esc(x.name)}</b></span></button>`
      + arrow(i, 'hvt-up', '↑', `把「${x.name}」往上移`, i === 0) + arrow(i, 'hvt-down', '↓', `把「${x.name}」往下移`, i === list.length - 1) + '</div>').join('');
    const full = list.length >= HV_MAX;
    return U.backRow('全部待辦', C.goAttr({ _view: 'todo' }))
      + (st.hvStale ? `<p class="eng-note is-warn is-pad" role="alert">${HV_STALE_MSG}</p>` : '')
      + U.headline('預設點交清單', `${list.length} 項（最少 1、最多 ${HV_MAX}）`)
      + '<p class="eng-note is-warn is-pad">改這份清單，只會影響之後才「開始點交」的店；已經開始點交的店不會變。</p>'
      + U.card(rows)
      + U.hint('點一項可以改區域、名稱或刪掉；用右邊的箭頭調整順序。')
      + U.btn(`${U.icon.plus}<span>加一項</span>`, 'hvt-add', { kind: 'secondary', block: true, disabled: full })
      + (full ? U.hint(`已經 ${HV_MAX} 項，要先刪掉一項才能再加。`) : '');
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
    if (act === 'hvt-add') { env.nav({ form: 'hvt-item' }, 'hvtpl'); return true; }
    if (act === 'hvt-open') { env.nav({ form: 'hvt-item', n: el.getAttribute('data-n'), tv: env.st.hvTpl.ver }, 'hvtpl'); return true; }
    if (act === 'hvt-up' || act === 'hvt-down') { await move(env, Number(el.getAttribute('data-n')), act === 'hvt-up' ? -1 : 1, el); return true; }
    return false;
  },
  css: `
.eng-hvd{display:flex;align-items:center;gap:4px;min-height:60px;padding:4px 8px 4px 0;border-top:1px solid var(--hairline, var(--line))}
.eng-hvd:first-child{border-top:0}
.eng-hvd-main{display:flex;flex:1 1 auto;align-self:stretch;align-items:center;gap:10px;min-width:0;min-height:52px;margin:0;padding:4px 0 4px 16px;border:0;background:none;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.eng-hvd-main:active{opacity:.55}
.eng-hvd-no{flex:0 0 26px;color:var(--muted);font-size:calc(14px * var(--fz));font-variant-numeric:tabular-nums}
.eng-hvd-t{display:block;min-width:0}
.eng-hvd-t small{display:block;color:var(--muted);font-size:calc(13px * var(--fz));line-height:1.3;overflow-wrap:anywhere}
.eng-hvd-t b{display:block;font-size:calc(16px * var(--fz));font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.eng-hvd-mv{flex:0 0 44px;height:44px;margin:0;padding:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--brand);font-size:calc(20px * var(--fz));line-height:1;cursor:pointer}
.eng-hvd-mv:active:not(:disabled){background:var(--brand-light)}
.eng-hvd-mv:disabled{color:var(--muted);opacity:.4;background:var(--bg);cursor:default}
`
};
