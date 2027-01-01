// node test/home-today.test.mjs —— 新外觀首頁「今天要處理的事」的資料函式（platform/home-today.js，2026-12-15）
// 篩選分段計數、一個功能的結果→卡片狀態、依部門分段、sub／tags 清洗、日期字串。畫面（DOM）在 e2e_t30_home_today.py。
'use strict';
import assert from 'node:assert/strict';
import { cleanSub, cleanTags, cleanSubTags, cacheEntry, doneBarText, cardState, emptyState, segCounts, segNote, rowShown, homeSections,homeDateText, homeWhoText, nameRoleText, HOME_SEGS, SUB_MAX, TAGS_MAX, TAG_MAX_CHARS } from '../platform/home-today.js';
import { groupOf } from '../platform/todo.js';

let n = 0;
function t(name, fn) { try { fn(); n++; } catch (e) { console.error('FAIL', name, e.message); process.exitCode = 1; } }

const TODAY = '2026-12-15';
const g = (it) => groupOf(it, TODAY);

t('sub 清洗：非空字串才收、去前後空白、過長截斷；其他當沒給', () => {
  assert.equal(cleanSub('點進去看是哪幾項'), '點進去看是哪幾項');
  assert.equal(cleanSub('  請會計核對 '), '請會計核對');
  assert.equal(cleanSub(''), ''); assert.equal(cleanSub('   '), ''); assert.equal(cleanSub(5), ''); assert.equal(cleanSub(null), ''); assert.equal(cleanSub({}), '');
  const long = cleanSub('字'.repeat(200));
  assert.equal(long.length, SUB_MAX); assert.ok(long.endsWith('…'));
});
t('tags 清洗：字串陣列、去空白、空的與非字串丟掉、過長截斷、最多 12 個；不是陣列＝[]', () => {
  assert.deepEqual(cleanTags(['外場', ' 內場 ', '', '  ', 3, null, {}, '吧台']), ['外場', '內場', '吧台']);
  assert.deepEqual(cleanTags('外場'), []); assert.deepEqual(cleanTags(undefined), []); assert.deepEqual(cleanTags({ 0: 'a' }), []);
  const many = cleanTags(Array.from({ length: 30 }, (_, i) => `區${i}`));
  assert.equal(many.length, TAGS_MAX); assert.equal(many[0], '區0');
  const cut = cleanTags(['非常非常非常非常長的區域名稱']);
  assert.equal(cut[0].length, TAG_MAX_CHARS); assert.ok(cut[0].endsWith('…'));
});
t('cleanSubTags：沒給（或清洗後是空的）就不帶欄位，形狀跟以前完全一樣', () => {
  assert.deepEqual(cleanSubTags({ level: 'warn', text: 'x' }), {});
  assert.deepEqual(cleanSubTags({ sub: ' ', tags: [' ', 1] }), {});
  assert.deepEqual(cleanSubTags({ sub: '副標', tags: ['外場'] }), { sub: '副標', tags: ['外場'] });
  assert.deepEqual(cleanSubTags(null), {});
});

t('卡片狀態：沒有結果＝讀取中；failed＝讀不到', () => {
  assert.deepEqual(cardState(undefined, g), { state: 'loading', rows: [], muted: false });
  assert.equal(cardState({ items: null, badge: null, failed: true }, g).state, 'failed');
});
t('卡片狀態：有 items＝有待辦；空陣列／只有 0 或沒數字＝都處理好了；沒有 items 但 badge>0＝一行「N 件待處理」', () => {
  const rows = cardState({ items: [{ level: 'warn', text: 'a' }], badge: 1 }, g);
  assert.equal(rows.state, 'rows'); assert.equal(rows.rows.length, 1); assert.equal(rows.rows[0].group, 'week');
  assert.equal(cardState({ items: [], badge: 0 }, g).state, 'done');
  assert.equal(cardState({ items: null, badge: 0 }, g).state, 'done');
  assert.equal(cardState({ items: null, badge: null }, g).state, 'done');
  const b = cardState({ items: null, badge: 4 }, g);
  assert.equal(b.state, 'rows'); assert.equal(b.rows[0].text, '4 件待處理'); assert.equal(b.rows[0].item, null);
  assert.equal(cardState({ items: [], badge: 3 }, g).state, 'done', '同殼的 collectTodos：有 items（空）就不看 badge');
  assert.equal(cardState({ items: [{ level: 'info', text: 'k' }], muted: true }, g).muted, true);
});
// ---- 2026-12-16 三個小問題 ----
t('只靠 badge 的功能：badge 逾時／拋錯（badgeFailed）＝暫時讀不到，不是都處理好了', () => {
  const e = cacheEntry({ hasAlerts: false, cleaned: null, badgeFailed: true, value: null });
  assert.deepEqual(e, { items: null, badge: null, failed: false, badgeFailed: true }, 'failed 維持舊意義（舊外觀、待處理頁照舊看它）');
  assert.equal(cardState(e, g).state, 'failed');
  // 營運工具共用讀取放棄、alerts() 回 undefined（ALERTS_NONE）而 badge 失敗，同樣是讀不到
  assert.equal(cardState(cacheEntry({ hasAlerts: false, cleaned: null, badgeFailed: true, value: null }), g).state, 'failed');
});
t('正常沒有待辦仍是都處理好了：badge 回 0／null、alerts 回空陣列／回 undefined（沒失敗）、模組本來就沒有 badge 與 alerts', () => {
  const st = (r) => cardState(cacheEntry(r), g).state;
  assert.equal(st({ hasAlerts: false, cleaned: null, badgeFailed: false, value: 0 }), 'done');
  assert.equal(st({ hasAlerts: false, cleaned: null, badgeFailed: false, value: null }), 'done', 'badge() 正常回 null＝沒有待辦');
  assert.equal(st({ hasAlerts: true, cleaned: [], badgeFailed: false, value: 0 }), 'done');
  assert.equal(st({ hasAlerts: false, cleaned: null, badgeFailed: false, value: null }), 'done', 'alerts() 回 undefined 且沒失敗');
  assert.equal(st({ hasAlerts: false, cleaned: null, badgeFailed: false, value: 3 }), 'rows', 'badge 有數字仍是一行「3 件待處理」');
});
t('alerts() 讀得到時，badge 失敗不影響（有 items 就用 items）；alerts() 本身逾時／拋錯仍是 failed', () => {
  const ok = cacheEntry({ hasAlerts: true, cleaned: [{ level: 'warn', text: 'a' }], badgeFailed: true, value: null });
  assert.equal(ok.badgeFailed, false); assert.equal(ok.failed, false); assert.equal(cardState(ok, g).state, 'rows');
  const bad = cacheEntry({ hasAlerts: true, cleaned: undefined, badgeFailed: false, value: null });
  assert.deepEqual(bad, { items: null, badge: null, failed: true, badgeFailed: false }); assert.equal(cardState(bad, g).state, 'failed');
});
t('手機「都處理好了 N 個功能」：N 不算提醒已關閉的；全是關閉的改寫「提醒已關閉 M 個功能」；沒有關閉的跟以前一樣', () => {
  const d = (muted) => ({ state: 'done', muted });
  assert.equal(doneBarText([d(false), d(false), d(false)]), '都處理好了 3 個功能');
  assert.equal(doneBarText([d(false), d(true), d(false), d(true)]), '都處理好了 2 個功能');
  assert.equal(doneBarText([d(true), d(true)]), '提醒已關閉 2 個功能');
  assert.equal(doneBarText([]), '都處理好了 0 個功能');
  // 關掉提醒的功能 cardState 仍是 done＋muted（展開後列出、標「提醒已關閉」），沒有被當成有待辦
  const m = cardState({ items: [], badge: null, failed: false, muted: true }, g);
  assert.equal(m.state, 'done'); assert.equal(m.muted, true);
});

t('空清單那句：全部讀得到＝原文（這一段不套綠色）；有功能讀不到＝改寫且不套綠色；讀取中一律「讀取中…」', () => {
  const s = (scope, failed, loading = false) => emptyState({ loading, failed, scope });
  assert.deepEqual(s('all', false), { text: '目前沒有你要處理的事', ok: true });
  assert.deepEqual(s('all', true), { text: '有功能暫時讀不到，其他沒有你要處理的事', ok: false });
  assert.deepEqual(s('segment', false), { text: '這一段沒有要處理的事', ok: false });
  assert.deepEqual(s('segment', true), { text: '有功能暫時讀不到，這一段其他沒有要處理的事', ok: false });
  assert.deepEqual(s('today', false), { text: '今天沒有要緊的事', ok: true });
  assert.deepEqual(s('today', true), { text: '有功能暫時讀不到，今天其他沒有要緊的事', ok: false });
  for (const scope of ['all', 'segment', 'today']) for (const failed of [false, true]) assert.deepEqual(s(scope, failed, true), { text: '讀取中…', ok: false });
});

t('卡片內行順序：已逾期→今天→這週→提醒，同段維持模組給的順序；sub／tags 帶進行', () => {
  const c = cardState({ items: [
    { level: 'info', text: 'i1' }, { level: 'warn', text: 'w1', sub: '副', tags: ['外場'] }, { level: 'error', text: 't1' },
    { level: 'warn', text: 'o1', when: 'overdue' }, { level: 'warn', text: 'w2' }, { level: 'warn', text: 'd', due: '2026-12-10' }
  ] }, g);
  assert.deepEqual(c.rows.map((r) => r.text), ['o1', 'd', 't1', 'w1', 'w2', 'i1']);
  assert.deepEqual(c.rows.map((r) => r.group), ['overdue', 'overdue', 'today', 'week', 'week', 'info']);
  const w1 = c.rows.find((r) => r.text === 'w1');
  assert.equal(w1.sub, '副'); assert.deepEqual(w1.tags, ['外場']);
  assert.deepEqual(c.rows.find((r) => r.text === 'i1').tags, []);
});

t('篩選分段計數：全部＝所有行（含提醒）；已逾期／今天／這週各只數那一段；件數＝行數', () => {
  const rows = [{ group: 'overdue' }, { group: 'overdue' }, { group: 'today' }, { group: 'week' }, { group: 'week' }, { group: 'week' }, { group: 'info' }];
  assert.deepEqual(segCounts(rows), { all: 7, overdue: 2, today: 1, week: 3 });
  assert.deepEqual(segCounts([]), { all: 0, overdue: 0, today: 0, week: 0 });
  assert.deepEqual(HOME_SEGS.map((s) => s.name), ['全部', '已逾期', '今天', '這週']);
});
t('2026-12-30 驗收 23：三段加起來不等於「全部」時寫明差的是提醒；沒差不寫', () => {
  assert.equal(segNote({ all: 19, overdue: 1, today: 2, week: 14 }), '「全部」另含提醒 2 件');
  assert.equal(segNote({ all: 3, overdue: 1, today: 1, week: 1 }), '');
  assert.equal(segNote({ all: 0, overdue: 0, today: 0, week: 0 }), '');
});
t('篩選顯示：全部看得到全部（含提醒）；其他只看那一段（提醒只在全部）', () => {
  for (const grp of ['overdue', 'today', 'week', 'info']) assert.equal(rowShown(grp, 'all'), true);
  assert.equal(rowShown('overdue', 'overdue'), true);
  assert.equal(rowShown('today', 'overdue'), false);
  assert.equal(rowShown('info', 'week'), false);
  assert.equal(rowShown('info', 'today'), false);
  assert.equal(rowShown('week', 'week'), true);
});
t('整頁件數對得起來：各卡 rows 加總＝全部；各段加總＋提醒＝全部', () => {
  const caches = [
    { items: [{ level: 'warn', text: 'a', when: 'overdue' }, { level: 'error', text: 'b' }] },
    { items: [{ level: 'info', text: 'c' }, { level: 'warn', text: 'd' }] },
    { items: null, badge: 2 }, { items: [], badge: 0 }, { items: null, failed: true }, undefined
  ];
  const all = [].concat(...caches.map((c) => cardState(c, g).rows));
  const k = segCounts(all);
  assert.equal(k.all, 5);
  assert.equal(k.overdue + k.today + k.week + all.filter((r) => r.group === 'info').length, k.all);
});

t('依部門分段：沒掛部門的功能先、再照部門順序、不認得的部門最後；沒功能的段不出現；功能順序不變', () => {
  const depts = [{ id: 'ops', name: '營運部門' }, { id: 'hr', name: '人資部門' }, { id: 'fin', name: '財務部門' }];
  const mods = [{ id: 'me' }, { id: 'pnl', dept: 'fin' }, { id: 'att', dept: 'hr' }, { id: 'so', dept: 'ops' }, { id: 'staff', dept: 'hr' }, { id: 'x', dept: 'zzz' }, { id: 'bul' }];
  const s = homeSections(mods, depts, '共用功能');
  assert.deepEqual(s.map((x) => x.name), ['共用功能', '營運部門', '人資部門', '財務部門', '其他']);
  assert.deepEqual(s.map((x) => x.mods.map((m) => m.id)), [['me', 'bul'], ['so'], ['att', 'staff'], ['pnl'], ['x']]);
  assert.deepEqual(homeSections([{ id: 'a', dept: 'hr' }], depts).map((x) => x.id), ['hr']);
  assert.deepEqual(homeSections([], depts), []);
});

t('日期與標題下面那一行（台北時間）', () => {
  assert.equal(homeDateText(new Date('2026-12-15T01:00:00Z')), '12/15（二）');
  assert.equal(homeDateText(new Date('2026-12-14T17:00:00Z')), '12/15（二）', 'UTC 17:00＝台北隔天 01:00');
  assert.equal(homeDateText(new Date('2026-12-13T10:00:00Z')), '12/13（日）');
  assert.equal(homeWhoText('郭○○', '麻的小辛辣 總監', new Date('2026-12-15T01:00:00Z')), '郭○○・麻的小辛辣 總監　12/15（二）');
  assert.equal(homeWhoText('郭○○', '', new Date('2026-12-15T01:00:00Z')), '郭○○　12/15（二）');
  assert.equal(homeWhoText('', '', new Date('2026-12-15T01:00:00Z')), '12/15（二）');
});

t('姓名・職稱：名字＝角色只顯示一次（DZY-1222）', () => {
  assert.equal(nameRoleText('系統管理者', '系統管理者'), '系統管理者');
  assert.equal(nameRoleText(' 系統管理者 ', '系統管理者  '), '系統管理者', '兩邊先 trim');
  assert.equal(nameRoleText('郭○○', '系統管理者'), '郭○○・系統管理者');
  assert.equal(nameRoleText('郭○○', '麻的小辛辣 總監'), '郭○○・麻的小辛辣 總監');
  assert.equal(nameRoleText('', '系統管理者'), '系統管理者');
  assert.equal(nameRoleText('郭○○', ''), '郭○○');
  assert.equal(nameRoleText(undefined, null), '');
  assert.equal(homeWhoText('系統管理者', '系統管理者', new Date('2026-12-15T01:00:00Z')), '系統管理者　12/15（二）');
});

console.log(process.exitCode ? 'home-today 有失敗' : `home-today 全部通過（${n} 項）`);
