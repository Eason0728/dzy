// test/eng-hv-items-ui.test.mjs —— 點交清單與預設點交清單的畫面（純字串）與前端 store，對「真的 Eng.gs」（test/eng-world.mjs）。
// 驗：誰看得到「改／加一項」、全部確認完未標完成照列項目、這一站已完成不給改、刪除鈕變灰的條件、預設清單頁與重讀。
// ⚠ dzy 是公開 repo：全部假資料。
'use strict';

import assert from 'node:assert/strict';
import { buildWorld, DEMO_PLANS } from './eng-world.mjs';
import { El, parse } from './eng-minidom.mjs';
import * as S from '../modules/eng-shared/store.js';
import * as FORMS from '../modules/eng-shared/forms.js';
import HANDOVER from '../modules/eng-shared/sec-handover.js';
import TODO from '../modules/eng-shared/sec-todo.js';
import { HV_LOCK_MSG, HV_OPEN_DEFECT_MSG, HV_STALE_MSG, HV_FULL_MSG } from '../modules/eng-shared/consts.js';
import manifest from '../modules/eng-newstore/manifest.js';

let passed = 0;
let failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log('PASS: ' + name); } catch (err) { failed++; console.error('FAIL: ' + name + '\n  ' + (err && err.stack)); }
}

const W = buildWorld();
if (!W.post('engSetup', {}, W.admin).ok) throw new Error('engSetup 失敗');
const ctxOf = (who) => ({
  user: { role: who === 'admin' ? 'admin' : 'staff', id: who },
  api: { call: async (be, action, payload) => {
    const r = W.post(action, payload, who === 'admin' ? W.admin : W.T(who));
    if (r.ok === true) return { ok: true, data: r.data };
    const rest = Object.assign({}, r); delete rest.ok; delete rest.error;
    return { ok: false, error: r.error, data: rest };
  } }
});
const as = async (who) => { S.forgetMe(); return S.boot(ctxOf(who), true); };
const count = (html, re) => (html.match(re) || []).length;

const stations = (done5) => ({ list: [1, 2, 3, 4, 5].map((i) => ({ idx: i, done: i === 5 ? done5 : '2026-12-01' })) });
const ITEMS = [
  { id: 'EH-1', area: '吧台', name: '檯面', ok: true, bad: false, ver: 2 },
  { id: 'EH-2', area: '廚房', name: '地排', ok: false, bad: false, ver: 1 }
];
const proj = (state, done5, items = ITEMS, defects = []) => ({ id: 'EP-1', ver: 1, handover: { state, date: '2027-01-12', items, defects }, c: { stations: stations(done5) } });
const ALL_OK = ITEMS.map((x) => Object.assign({}, x, { ok: true }));

await t('進行中：每一項有「改」、最下面有「加一項」', () => {
  const h = HANDOVER.page(proj('doing', ''), { edit: true }, {});
  assert.equal(count(h, /data-act="ho-edit"/g), 2);
  assert.equal(count(h, /data-act="ho-add"/g), 1);
  assert.ok(h.lastIndexOf('data-act="ho-add"') > h.lastIndexOf('data-act="ho-edit"'), '加一項在最下面');
  assert.ok(!h.includes(HV_LOCK_MSG));
});
await t('只能看的人：沒有「改」、沒有「加一項」、沒有拍照鈕', () => {
  for (const state of ['doing', 'done']) {
    const h = HANDOVER.page(proj(state, '', state === 'done' ? ALL_OK : ITEMS), { edit: false }, {});
    assert.ok(!/ho-edit|ho-add|ho-ok|ho-bad|ho-station/.test(h), state + h);
    assert.ok(h.includes('檯面'), '項目照列');
  }
});
await t('全部確認完、這一站還沒標完成：保留標完成按鈕，下面照列項目、可改、可加', () => {
  const h = HANDOVER.page(proj('done', '', ALL_OK), { edit: true }, {});
  assert.ok(h.includes('點交完成') && h.includes('data-act="ho-station"'));
  assert.ok(h.includes('檯面') && h.includes('地排'));
  assert.equal(count(h, /data-act="ho-edit"/g), 2);
  assert.equal(count(h, /data-act="ho-add"/g), 1);
});
await t('這一站已標完成：項目照列、沒有「改」與「加一項」，那個位置寫怎麼辦（只講一次）', () => {
  for (const state of ['done', 'doing']) {
    const h = HANDOVER.page(proj(state, '2026-12-24', state === 'done' ? ALL_OK : ITEMS), { edit: true }, {});
    assert.ok(h.includes('檯面') && h.includes('地排'), state);
    assert.ok(!/ho-edit|ho-add|ho-station/.test(h), state);
    assert.equal(h.split(HV_LOCK_MSG).length - 1, 1, state);
    assert.equal(count(h, /點交這一站已經標/g), 1, state);
    assert.ok(/class="eng-note is-warn is-pad"/.test(h));
  }
});
await t('刪到 0 項：有空狀態，「加一項」還在', () => {
  const h = HANDOVER.page(proj('doing', '', []), { edit: true }, {});
  assert.ok(h.includes('點交清單是空的') && h.includes('data-act="ho-add"'));
});

await t('項目表單：現有區域＋自己打；修改才有「刪掉這一項」；有未結案缺失就變灰並說明', async () => {
  await as('eng1');
  const id = S.newId('EP');
  const made = await S.createProject({ id, store: '示範一店', brand: 'mala', kind: '加盟店', budget: '1000', plans: DEMO_PLANS });
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal((await S.startHandover(id, { ver: (await S.getProject(id)).ver, reqId: S.newReq() })).ok, true);
  let p = await S.getProject(id);
  const hid = S.newId('EH');
  assert.equal((await S.saveHvItem(id, { id: hid, area: '示範包廂', name: '示範拉門', reqId: S.newReq() })).ok, true);
  p = await S.getProject(id);
  const v = (await as('eng1')).v;
  const env = (item) => ({ v, params: { form: 'ho-item', id, tab: 'handover', item }, ctx: ctxOf('eng1'), st: { sec: { todo: {} } } });
  const add = (await FORMS.page(env(undefined))).html;
  assert.ok(add.includes('加一項') && add.includes('data-v="示範包廂"') && add.includes('data-v="外觀"') && add.includes('自己打') && !add.includes('form-remove'));
  const edit = (await FORMS.page(env(hid))).html;
  assert.ok(edit.includes('修改一項') && edit.includes('form-remove') && !/data-act="form-remove" disabled/.test(edit));
  const first = p.handover.items[0];
  const up = W.upload('eng1');
  assert.equal((await S.reportDefect(first, { ver: first.ver, photos: [up], text: '示範刮痕', reqId: S.newReq() })).ok, true);
  const blocked = (await FORMS.page(env(first.id))).html;
  assert.ok(/data-act="form-remove" disabled/.test(blocked) && blocked.includes(HV_OPEN_DEFECT_MSG), '變灰＋說明');
});

await t('入口：全部待辦裡「預設點交清單」緊接「檢核表範本」；營運部看不到', () => {
  const g = { overdue: [], soon: [], later: [], doneList: [] };
  const eng = TODO.allTodoPage({ edit: true, eng: true, tpl: true }, {}, g);
  assert.ok(eng.indexOf('預設點交清單') > eng.indexOf('檢核表範本') && eng.indexOf('檢核表範本') > 0);
  assert.ok(eng.includes('之後開始點交的店，會自動帶入這份清單') && eng.includes('hvtpl'));
  const ops = TODO.allTodoPage({ edit: false, eng: false, tpl: false }, {}, g);
  assert.ok(!ops.includes('預設點交清單') && !ops.includes('hvtpl'));
  const view = manifest.views.find((x) => x.id === 'hvtpl');
  assert.deepEqual(view.requires, ['platform.eng-edit']);
});

await t('預設清單頁：序號、頭尾箭頭變灰、按鈕不包在可點的列裡、100 項不能再加、別人改過的提示', () => {
  const mk = (n) => ({ ver: 'hv-v1', items: Array.from({ length: n }, (_, i) => ({ area: '示範區', name: '示範項' + (i + 1) })) });
  const st = {};
  const h = TODO.hvTplPage({ edit: true }, st, mk(3));
  assert.ok(h.includes('3 項（最少 1、最多 100）') && h.includes('已經開始點交的店不會變'));
  assert.equal(count(h, /data-act="hvt-up"/g), 3);
  assert.ok(/data-act="hvt-up" data-n="0" aria-label="[^"]*" disabled/.test(h));
  assert.ok(/data-act="hvt-down" data-n="2" aria-label="[^"]*" disabled/.test(h));
  assert.equal(count(h, / disabled/g), 2);
  assert.ok(!/<button[^>]*>(?:(?!<\/button>).)*<button/.test(h), '沒有巢狀按鈕');
  assert.ok(!h.includes(HV_STALE_MSG));
  assert.equal(st.hvTpl.ver, 'hv-v1');
  assert.ok(TODO.hvTplPage({ edit: true }, { hvStale: true }, mk(1)).includes(HV_STALE_MSG));
  const full = TODO.hvTplPage({ edit: true }, {}, mk(100));
  assert.ok(/data-act="hvt-add" disabled/.test(full) && full.includes('要先刪掉一項'));
});

await t('預設清單存檔後：「先看點交清單」重讀到最新的（不吃身分快取）；舊版本存不進去', async () => {
  await as('eng1');
  const cur = await S.getHvTemplate();
  assert.equal(S.hvList().length, cur.items.length);
  const next = cur.items.concat([{ area: '示範包廂', name: '示範拉門' }]);
  const r = await S.saveHvTemplate(next, cur.ver, S.newReq());
  assert.equal(r.ok, true, JSON.stringify(r));
  await S.boot(ctxOf('eng1'));   // 不強制：存檔後快取已丟掉，照樣要拿到新的
  assert.equal(S.hvList().length, 13);
  const p = { id: 'EP-1', handover: { state: 'todo', date: '2027-03-20', items: [], defects: [] }, c: { stations: { list: [] } } };
  const sub = HANDOVER.sub(p, { edit: true }, { hvlist: '1' });
  assert.ok(sub.html.includes('示範拉門') && sub.html.includes('13 項'));
  const old = await S.saveHvTemplate(cur.items, cur.ver, S.newReq());
  assert.equal(old.ok, false);
  assert.equal(old.conflict, true);
});

await t('單店滿 100 項：「加一項」變灰並說明；99 項不灰', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: 'EH-' + i, area: '示範區', name: '示範項' + (i + 1), ok: false, bad: false, ver: 1 }));
  const full = HANDOVER.page(proj('doing', '', mk(100)), { edit: true }, {});
  assert.ok(/data-act="ho-add" disabled/.test(full) && full.includes(HV_FULL_MSG));
  assert.equal(HV_FULL_MSG, '點交項目最多 100 項，要先刪掉不用的才能再加');
  const near = HANDOVER.page(proj('doing', '', mk(99)), { edit: true }, {});
  assert.ok(near.includes('data-act="ho-add"') && !/data-act="ho-add" disabled/.test(near) && !near.includes(HV_FULL_MSG));
  const allOk = HANDOVER.page(proj('done', '', mk(100).map((x) => Object.assign(x, { ok: true }))), { edit: true }, {});
  assert.ok(/data-act="ho-add" disabled/.test(allOk));
});

await t('表單底部那一句：這一站已完成時，修改與新增各說各的；滿 100 項時新增表單說明、修改照常', () => {
  const form = FORMS.FORMS['ho-item'];
  const v = { area: '吧台', name: '示範' };
  const data = (done5, n) => ({ p: { c: { stations: stations(done5) } }, items: Array.from({ length: n }, () => ({})) });
  const msg = (d, item) => form.missing(v, d, {}, null, { params: { item } });
  assert.equal(msg(data('2026-12-24', 2), 'EH-1'), '點交這一站已經標完成。要改或刪項目，請先到『進度』把這一站取消完成。');
  assert.equal(msg(data('2026-12-24', 2), undefined), HV_LOCK_MSG);
  assert.equal(msg(data('', 100), undefined), HV_FULL_MSG);
  assert.equal(msg(data('', 100), 'EH-1'), '');
  assert.equal(msg(data('', 99), undefined), '');
});

/* ───── 整頁表單真的跑起來（迷你 DOM）：打字、存草稿、返回、重開、按存檔 ───── */
Object.defineProperty(El.prototype, 'name', { configurable: true, get() { return this.getAttribute('name') || ''; } });
Object.defineProperty(El.prototype, 'type', { configurable: true, get() { return this.getAttribute('type') || ''; } });
El.prototype.addEventListener = function (type, fn) { this._ls = this._ls || {}; this._ls[type] = (this._ls[type] || []).concat(fn); };
El.prototype.removeEventListener = function (type, fn) { if (this._ls && this._ls[type]) this._ls[type] = this._ls[type].filter((x) => x !== fn); };
async function fire(target, type) {
  for (let n = target; n; n = n.parent) for (const fn of (n._ls && n._ls[type]) || []) await fn({ type, target, preventDefault() {} });
}
/** who＝誰；net.lose＝下一次寫入後端照做、但回應在路上掉了 */
async function openForm(who, params, net = {}) {
  const me = await as(who);
  const base = ctxOf(who);
  const ctx = { user: base.user, api: { call: async (be, action, payload) => {
    const r = await base.api.call(be, action, payload);
    if (net.lose && action === net.lose) { net.lose = ''; throw new Error('示範斷線'); }
    return r;
  } } };
  await S.boot(ctx, true);
  const env = { v: me.v, params, ctx, st: { sec: { todo: {}, handover: {} } }, toasts: [], navs: [] };
  env.toast = (msg) => env.toasts.push(msg);
  env.nav = (p, view) => env.navs.push([p, view]);
  env.confirm = async () => true;
  const out = await FORMS.page(env);
  const host = parse(out.html);
  const stop = out.after(host);
  const q = (sel) => host.querySelector(sel);
  const chips = () => host.querySelectorAll('.eng-chips[data-name="area"] .eng-chip');
  return {
    env, host, chips,
    close: stop,
    val: (name) => q(`[name="${name}"]`).value,
    async type(name, v) { const el = q(`[name="${name}"]`); el.value = v; await fire(el, 'input'); },
    async pick(text) {
      const c = chips().find((x) => x.textContent === text);
      chips().forEach((x) => x.classList.toggle('is-on', x === c));
      await fire(c, 'click');
    },
    picked: () => chips().filter((x) => x.classList.contains('is-on')).map((x) => x.textContent),
    ownShown: () => !q('.eng-own').hidden,
    hint: () => (q('.eng-draft').hidden ? '' : q('.eng-draft').textContent),
    note: () => q('.eng-foot-n').textContent,
    save: () => fire(q('[data-act="form-ok"]'), 'click'),
    remove: () => fire(q('[data-act="form-remove"]'), 'click')
  };
}
const STALE_DRAFT = '這一項剛被改過，已顯示最新內容';
async function newStore() {
  await as('eng1');
  const id = S.newId('EP');
  assert.equal((await S.createProject({ id, store: '示範一店', brand: 'mala', kind: '加盟店', budget: '1000', plans: DEMO_PLANS })).ok, true);
  assert.equal((await S.startHandover(id, { ver: (await S.getProject(id)).ver, reqId: S.newReq() })).ok, true);
  return id;
}
const itemOf = async (pid, hid) => { await as('eng1'); return (await S.getProject(pid)).handover.items.find((x) => x.id === hid); };
const editParams = (id, item) => ({ form: 'ho-item', id, tab: 'handover', item });

await t('改一項的舊草稿：別處改過同一項之後重開，不帶舊草稿、顯示最新內容，存檔不會蓋掉', async () => {
  const pid = await newStore();
  const first = (await S.getProject(pid)).handover.items[0];
  const a = await openForm('eng1', editParams(pid, first.id));
  await a.type('name', '示範打到一半的名稱');
  a.close();   // 沒存就返回
  assert.equal((await S.saveHvItem(pid, { id: first.id, ver: first.ver, area: '廚房', name: first.name, reqId: S.newReq() })).ok, true, '另一個分頁改區域');
  const b = await openForm('eng1', editParams(pid, first.id));
  assert.equal(b.val('name'), first.name, '名稱是最新的，不是舊草稿');
  assert.deepEqual(b.picked(), ['廚房'], '區域是最新的');
  assert.equal(b.hint(), STALE_DRAFT);
  await b.save();
  const now = await itemOf(pid, first.id);
  assert.equal(now.area, '廚房', '別的分頁存好的區域還在：' + JSON.stringify(now));
  assert.equal(now.name, first.name);
});

const ITEM_STALE = '這一項剛被別人改過，已更新成最新的。你剛才的修改沒有存進去，請再改一次。';
/** 表單開著時，另一邊把同一項改掉 */
async function changeElsewhere(pid, item) {
  await as('eng1');
  assert.equal((await S.saveHvItem(pid, { id: item.id, ver: item.ver, area: '廚房', name: '示範別人改的', reqId: S.newReq() })).ok, true);
}
const backToHandover = (a, pid) => {
  assert.equal(a.env.navs.length, 1, '要回點交頁：' + a.note());
  assert.deepEqual([a.env.navs[0][0].id, a.env.navs[0][0].tab, a.env.navs[0][0].form], [pid, 'handover', undefined]);
  assert.equal(a.env.st.sec.handover.hvStale, true);
  assert.equal(a.env.toasts.length, 1);
};

await t('改一項的表單開著時別人改了同一項：回點交頁說明沒存進去，不會再按一次就蓋掉；重開是最新內容', async () => {
  const pid = await newStore();
  const first = (await S.getProject(pid)).handover.items[0];
  const a = await openForm('eng1', editParams(pid, first.id));
  await a.type('name', '示範我改的');
  await changeElsewhere(pid, first);
  await a.save();
  backToHandover(a, pid);
  const now = await itemOf(pid, first.id);
  assert.deepEqual([now.area, now.name], ['廚房', '示範別人改的']);
  const h = HANDOVER.page(await S.getProject(pid), { edit: true }, a.env.st.sec.handover);
  assert.ok(h.includes(ITEM_STALE) && h.includes('示範別人改的'), '點交頁有提示、是最新內容');
  assert.ok(!HANDOVER.page(await S.getProject(pid), { edit: true }, {}).includes(ITEM_STALE), '沒撞到就沒有提示');
  const b = await openForm('eng1', editParams(pid, first.id));
  assert.equal(b.val('name'), '示範別人改的');
  assert.deepEqual(b.picked(), ['廚房']);
  assert.equal(b.hint(), '', '草稿已清掉');
});

await t('按「刪掉這一項」時別人剛改過：回點交頁、沒有刪掉，重看之後才刪得掉', async () => {
  const pid = await newStore();
  const first = (await S.getProject(pid)).handover.items[0];
  const a = await openForm('eng1', editParams(pid, first.id));
  await changeElsewhere(pid, first);
  await a.remove();
  backToHandover(a, pid);
  assert.equal((await itemOf(pid, first.id)).name, '示範別人改的', '沒有刪掉');
  const b = await openForm('eng1', editParams(pid, first.id));
  assert.equal(b.val('name'), '示範別人改的');
  await b.remove();
  assert.equal(await itemOf(pid, first.id), undefined, b.note());
});

await t('改一項的草稿：這一項沒被別人改過，重開照舊接著填', async () => {
  const pid = await newStore();
  const first = (await S.getProject(pid)).handover.items[0];
  const a = await openForm('eng1', editParams(pid, first.id));
  await a.type('name', '示範打到一半的名稱');
  a.close();
  const b = await openForm('eng1', editParams(pid, first.id));
  assert.equal(b.val('name'), '示範打到一半的名稱');
  assert.equal(b.hint(), '上次沒填完的字幫你留著，接著填就好。');
});

await t('預設清單改一項：清單改過之後，舊草稿不會被帶進新版本的表單', async () => {
  await as('eng1');
  const cur = await S.getHvTemplate();
  const params = (tv) => ({ form: 'hvt-item', n: '0', tv });
  const a = await openForm('eng1', params(cur.ver));
  await a.type('name', '示範打到一半的名稱');
  a.close();
  const next = cur.items.map((x, i) => (i === 0 ? { area: '廚房', name: x.name } : x));
  const r = await S.saveHvTemplate(next, cur.ver, S.newReq());
  assert.equal(r.ok, true, JSON.stringify(r));
  const b = await openForm('eng1', params((await S.getHvTemplate()).ver));
  assert.equal(b.val('name'), cur.items[0].name);
  assert.deepEqual(b.picked(), ['廚房']);
  assert.equal((await S.saveHvTemplate(cur.items, (await S.getHvTemplate()).ver, S.newReq())).ok, true, '還原');
});

await t('加一項：回應遺失後改了字再按，先說明已經加進去了；再按一次改那一項，不會多一項', async () => {
  const pid = await newStore();
  const n = (await S.getProject(pid)).handover.items.length;
  const net = { lose: 'engHvItemSave' };
  const a = await openForm('eng1', { form: 'ho-item', id: pid, tab: 'handover' }, net);
  await a.pick('吧台');
  await a.type('name', '示範第一次');
  await a.save();
  assert.ok(a.note().includes('網路不穩'), a.note());
  await a.type('name', '示範改過的');
  await a.save();
  assert.equal(a.env.navs.length, 0, '不能當成存好了');
  assert.ok(a.note().includes('已經加進清單了') && a.note().includes('吧台｜示範第一次') && a.note().includes('不會多一項'), a.note());
  await a.save();
  assert.equal(a.env.navs.length, 1, a.note());
  const items = (await S.getProject(pid)).handover.items;
  assert.equal(items.length, n + 1);
  assert.equal(items[items.length - 1].name, '示範改過的');
});

await t('加一項：加的是第 100 項、回應遺失後改了字，「滿 100 項」不能把這次修改擋住', async () => {
  const pid = await newStore();
  let cur = (await S.getProject(pid)).handover.items.length;
  for (; cur < 99; cur++) assert.equal((await S.saveHvItem(pid, { id: S.newId('EH'), area: '示範區', name: '示範項' + cur, reqId: S.newReq() })).ok, true);
  const a = await openForm('eng1', { form: 'ho-item', id: pid, tab: 'handover' }, { lose: 'engHvItemSave' });
  await a.pick('示範區');
  await a.type('name', '示範第一次');
  await a.save();
  await a.type('name', '示範改過的');
  await a.save();
  await a.save();
  assert.equal(a.env.navs.length, 1, a.note());
  const items = (await S.getProject(pid)).handover.items;
  assert.equal(items.length, 100);
  assert.equal(items[99].name, '示範改過的');
});

await t('區域名稱剛好叫 __own：跟「自己打」分得開，不改字直接存還是 __own', async () => {
  const pid = await newStore();
  const hid = S.newId('EH');
  assert.equal((await S.saveHvItem(pid, { id: hid, area: '__own', name: '示範項', reqId: S.newReq() })).ok, true);
  const a = await openForm('eng1', editParams(pid, hid));
  const values = a.chips().map((x) => x.getAttribute('data-v'));
  assert.equal(new Set(values).size, values.length, '膠囊的值不能重複：' + JSON.stringify(values));
  assert.deepEqual(a.picked(), ['__own']);
  assert.equal(a.ownShown(), false, '選的是真的區域，不是自己打');
  await a.save();
  assert.equal(a.env.navs.length, 1, a.note());
  assert.equal((await itemOf(pid, hid)).area, '__own');
  const b = await openForm('eng1', editParams(pid, hid));
  await b.pick('自己打');
  assert.equal(b.ownShown(), true);
  await b.type('own', '示範儲藏室');
  await b.save();
  assert.equal((await itemOf(pid, hid)).area, '示範儲藏室');
});

await t('試跑模式（?dryrun=1）：預設清單讀得到、存檔照攔', async () => {
  const { isReadAction } = await import('../platform/dryrun.js');
  assert.equal(isReadAction('platform', 'engHvTplGet', {}), true);
  assert.equal(isReadAction('platform', 'engHvTplSave', {}), false);
});

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
