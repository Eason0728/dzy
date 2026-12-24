// node test/mobile-nav.test.mjs —— 手機版 A 版（2026-12-23）的純規則：
//   幾項要有圖示頁、返回要回到哪裡、每個模組每一項都有線條圖示、首頁第一句、同類提醒合併成一行、mobile-a.css 不影響電腦版與登入前。
// 畫面上的行為在 test/shell.test.mjs「手機：…」各段與 test/e2e/e2e_t32_mobile_icons.py。
'use strict';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as nav from '../platform/mobile-nav.js';
import * as icons from '../platform/line-icons.js';
import { mergeTodos } from '../platform/todo.js';
import { homeHeadline, homeDateLong } from '../platform/home-today.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('PASS: ' + name); };

// ---- 圖示頁要不要出現 ----
t('0／1／2 項沒有圖示頁，3／20 項有；兩項才有上方切換', () => {
  assert.deepEqual([0, 1, 2, 3, 20].map(nav.needsMenu), [false, false, false, true, true]);
  assert.deepEqual([0, 1, 2, 3, 20].map(nav.needsSwitch), [false, false, true, false, false]);
  assert.equal(nav.needsMenu(undefined), false);
});

// ---- 返回目的地：用一個小堆疊跑 ----
const world = (hash0) => {
  const st = { list: [], i: -1, cur: null };
  const apply = (steps) => {
    for (const s of steps) {
      if (s.op === 'push') { st.list.length = st.i + 1; st.list.push(s); st.i++; } else { if (st.i < 0) { st.list.push(s); st.i = 0; } else st.list[st.i] = s; }
      assert.equal(s.label.pos, st.i, '標籤上的位置＝真的位置');
    }
    st.cur = steps[steps.length - 1].label;
  };
  st.go = (target) => apply(nav.planSteps(st.cur, target));
  st.fresh = (target) => apply(nav.adoptSteps(null, target));
  st.foreign = (target) => { st.list.length = st.i + 1; st.list.push({ hash: target.hash }); st.i++; apply(nav.adoptSteps(st.cur, target)); };
  st.land = () => { const r = nav.landing(st.cur, st.list[st.i].label); if (r.act === 'go') { st.i += r.delta; } st.cur = st.list[st.i].label; };
  st.gesture = () => { st.i--; st.land(); return st.list[st.i].hash; };
  st.arrow = () => { const d = nav.backDelta(st.cur); assert.ok(d < 0, '一定有上層'); st.i += d; st.cur = st.list[st.i].label; return st.list[st.i].hash; };
  st.hash = () => st.list[st.i].hash;
  st.fresh({ lvl: 'shell', page: (hash0 || '#/home').slice(2), hash: hash0 || '#/home' });
  return st;
};
const shell = (p) => ({ lvl: 'shell', page: p, hash: '#/' + p });
const menu = (m) => ({ lvl: 'menu', mod: m, hash: '#/' + m });
const item = (m, v, has = true) => ({ lvl: 'item', mod: m, menu: has, menuHash: '#/' + m, hash: `#/${m}/${v}` });

for (const how of ['gesture', 'arrow']) {
  const label = how === 'arrow' ? '左上角返回' : '返回手勢';
  t(`${label}：功能 → 圖示頁 → 某一項，返回順序相反`, () => {
    const w = world(); w.go(shell('apps')); w.go(menu('attendance')); w.go(item('attendance', 'qr'));
    assert.deepEqual([w[how](), w[how]()], ['#/attendance', '#/apps']);
  });
  t(`${label}：從待處理直達某一項 → 圖示頁 → 待處理`, () => {
    const w = world(); w.go(shell('todo')); w.go(item('attendance', 'request'));
    assert.deepEqual([w[how](), w[how]()], ['#/attendance', '#/todo']);
  });
  t(`${label}：只有一、兩項的功能 → 直接回原本的頁面`, () => {
    const w = world(); w.go(shell('apps')); w.go(item('dorm', 'list', false)); w.go(item('dorm', 'handover', false));
    assert.equal(w[how](), '#/apps');
  });
  t(`${label}：同一個功能裡換項目不疊歷史，返回到圖示頁`, () => {
    const w = world(); w.go(menu('pnl')); w.go(item('pnl', 'month')); const n = w.list.length;
    w.go(item('pnl', 'settings')); w.go(item('pnl', 'inventory')); assert.equal(w.list.length, n);
    assert.deepEqual([w[how](), w[how]()], ['#/pnl', '#/home']);
  });
  t(`${label}：某一項裡的連結跳到別的功能 → 返回到那個功能的圖示頁，再返回到原本的殼頁面（不會回到前一個功能）`, () => {
    const w = world(); w.go(shell('todo')); w.go(item('pnl', 'month')); w.go(item('attendance', 'qr'));
    assert.deepEqual([w[how](), w[how]()], ['#/attendance', '#/todo']);
  });
  t(`${label}：來回 10 次，堆疊不越疊越長`, () => {
    const w = world(); w.go(shell('apps')); const lens = new Set();
    for (let i = 0; i < 10; i++) { w.go(menu('me')); w.go(item('me', 'clock')); lens.add(w.list.length); w[how](); w.go(item('me', 'unit')); lens.add(w.list.length); w[how](); w[how](); assert.equal(w.hash(), '#/apps'); }
    assert.equal(lens.size, 1);
  });
  t(`${label}：不是殼疊的（程式直接改網址）也接得上`, () => {
    const w = world(); w.go(shell('account')); w.foreign(item('attendance', 'overview'));
    assert.deepEqual([w[how](), w[how]()], ['#/attendance', '#/account']);
  });
}
t('全新打開某一項的網址（LINE 連結）→ 底下補好圖示頁與首頁', () => {
  const steps = nav.adoptSteps(null, item('attendance', 'request'));
  assert.deepEqual(steps.map((s) => [s.op, s.hash]), [['replace', '#/home'], ['push', '#/attendance'], ['push', '#/attendance/request']]);
});
t('嵌入頁疊了幾筆：補一筆一樣的，返回一次就到上層', () => {
  const w = world(); w.go(menu('storeops')); w.go(item('storeops', 'loss'));
  const g = nav.guardLabel(w.cur, 3);
  assert.equal(g.pos, w.cur.pos + 4);
  assert.equal(nav.backDelta(g), g.up - g.pos);
  // 手勢：先退到嵌入頁那幾筆（標籤還是原本那一項的）→ 一次跳到圖示頁
  assert.deepEqual(nav.landing(g, w.cur), { act: 'go', delta: g.up - (g.pos - 1) });
  assert.equal(nav.backDelta(w.cur, 2), w.cur.up - w.cur.pos - 2, '還沒補就按返回也算得對');
});
t('項目變多／變少：補上或拿掉圖示頁那一層', () => {
  const w = world(); w.go(item('schedule', 'board', false));
  const s = nav.insertMenuSteps(w.cur, '#/schedule', '#/schedule/board');
  assert.deepEqual(s.map((x) => [x.op, x.hash, x.label.lvl]), [['replace', '#/schedule', 'menu'], ['push', '#/schedule/board', 'item']]);
  assert.equal(s[1].label.up, s[0].label.pos);
  assert.equal(nav.withoutMenu(s[1].label).up, s[1].label.base);
});
t('最底下沒有上層 → backDelta 0（呼叫端直接換網址，不會退出系統）', () => assert.equal(nav.backDelta(nav.shellLabel(0, 'home')), 0));
t('readLabel：不是殼放的一律不認', () => {
  for (const x of [null, undefined, 1, 'x', {}, { ma: 1 }, { ma: 1, pos: -1, lvl: 'item' }, { ma: 1, pos: 1, lvl: 'zzz' }, { ma: 2, pos: 1, lvl: 'item' }]) assert.equal(nav.readLabel(x), null);
  assert.ok(nav.readLabel(nav.shellLabel(0, 'home')));
});

// ---- 圖示 ----
const registry = fs.readFileSync(path.join(ROOT, 'platform/registry.js'), 'utf8');
const mods = [];
for (const d of fs.readdirSync(path.join(ROOT, 'modules'))) {
  if (registry.includes(`modules/${d}/manifest.js`)) mods.push((await import(pathToFileURL(path.join(ROOT, 'modules', d, 'manifest.js')).href)).default);
}
t(`${mods.length} 個模組、每一個分頁都有自己登記的圖示（不是退回預設）`, () => {
  assert.ok(mods.length >= 20);
  for (const m of mods) {
    assert.ok(Object.hasOwn(icons.ICONS, icons.MODULE_ICONS[m.id] || ''), `模組 ${m.id}`);
    for (const v of m.views) assert.ok(Object.hasOwn(icons.ICONS, icons.VIEW_ICONS[`${m.id}/${v.id}`] || ''), `${m.id}/${v.id}`);
  }
});
t('嵌入頁傳來的分頁也有圖示（營運系統、貨單辨識系統現有的分頁 id）', () => {
  const live = {
    storeops: 'home purchase cashbook transfer loss inventory board checklist vorder staffperm admin duty schedule',
    attendance: 'overview approve request summary auditlog qr device roster notice',
    schedule: 'board needs staff shifts locklog self approve hqstaff fixed fixedstaff go-store go-hq go-cf',
    purchase: 'review confirmed failed alerts price cost daily items users'
  };
  for (const [m, ids] of Object.entries(live)) for (const v of ids.split(' ')) assert.notEqual(icons.viewIcon(m, v), 'default', `${m}/${v}`);
});
t('沒登記的模組、分頁、怪名字 → 預設圖示，不會空白', () => {
  for (const [m, v] of [['zzz', 'yyy'], ['storeops', 'brand-new'], ['storeops', 'constructor'], ['__proto__', 'toString']]) assert.equal(icons.viewIcon(m, v), 'default');
  assert.equal(icons.moduleIcon('constructor'), 'default');
  assert.equal(icons.svgOf('nope'), icons.svgOf('default'));
  assert.ok(icons.ICONS.default.length > 20);
});
t('同一套畫法：全部 24×24 描邊、currentColor，單顆不自己指定顏色、線寬、填色；座標不超出畫布', () => {
  for (const [k, body] of Object.entries(icons.ICONS)) {
    assert.ok(!/fill=|stroke|style|#[0-9a-f]{3}/i.test(body), k);
    assert.ok(/^(<(path|circle|rect) [^<>]*\/>)+$/.test(body), k);
    for (const m of body.matchAll(/ (?:cx|cy|x|y|width|height)="([\d.]+)"/g)) assert.ok(Number(m[1]) <= 24, `${k} ${m[0]}`);
    assert.match(icons.svgOf(k), /viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"/);
  }
  for (const v of [...Object.values(icons.VIEW_ICONS), ...Object.values(icons.MODULE_ICONS)]) assert.ok(Object.hasOwn(icons.ICONS, v), v);
});

// ---- 首頁第一句 ----
const head = (o) => homeHeadline({ total: 0, overdue: 0, today: 0, loading: 0, failed: 0, ...o });
t('首頁第一句：件數、逾期、今天；沒有事、讀取中、讀不到都照實說', () => {
  assert.deepEqual(head({ total: 6, overdue: 1, today: 2 }), { title: '還有 6 件事要處理', sub: '1 件已逾期，2 件今天要完成' });
  assert.equal(head({ total: 2, overdue: 0, today: 2 }).sub, '2 件今天要完成');
  assert.match(head({ total: 2 }).sub, /沒有逾期/);
  assert.equal(head({}).title, '目前沒有你要處理的事');
  assert.equal(head({ loading: 3 }).title, '讀取中…');
  assert.equal(head({ failed: 2 }).title, '有功能暫時讀不到，其他沒有你要處理的事');
  assert.match(head({ failed: 2 }).sub, /2 個功能沒列進來/);
  assert.doesNotMatch(head({ failed: 2 }).sub, /讀不到/, '第一句已經講了讀不到，小字不重複');
  assert.notEqual(head({ failed: 2 }).title, head({}).title, '讀不到不能說成沒有事');
  assert.match(head({ total: 1, today: 1, loading: 2, failed: 1 }).sub, /還有 2 個功能讀取中；1 個功能暫時讀不到/);
});
t('首頁日期（台北）', () => {
  assert.equal(homeDateLong(new Date('2026-12-23T03:00:00Z')), '12 月 23 日 星期三');
  assert.equal(homeDateLong(new Date('2026-12-23T16:30:00Z')), '12 月 24 日 星期四');
});

// ---- 同類合併 ----
const row = (key, text, o) => ({ key, group: 'week', level: 'warn', text, target: `#/${key}/overview?store=S1`, ...o });
t('只差店名 → 合成一行，下面列店名，連結去掉參數', () => {
  const r = mergeTodos([row('audit-stock', '測試甲店：12 月還沒盤點'), row('audit-stock', '測試乙店：12 月還沒盤點'), row('audit-stock', '測試丙店：12 月還沒盤點')]);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].text, r[0].sub, r[0].target], ['3 家店 12 月還沒盤點', '測試甲店、測試乙店、測試丙店', '#/audit-stock/overview']);
});
t('件數不同（項、筆、張…）→ 加總；空格寫法的店名也認', () => {
  const r = mergeTodos([row('audit-ops', '測試甲店：追蹤清單還有 2 項未完成（7 月稽核）'), row('audit-ops', '測試乙店：追蹤清單還有 3 項未完成（7 月稽核）')]);
  assert.equal(r[0].text, '2 家店追蹤清單還有 5 項未完成（7 月稽核）');
  assert.equal(mergeTodos([row('cashbook', '測試甲店 11 月還沒月結'), row('cashbook', '測試乙店 11 月還沒月結')])[0].text, '2 家店 11 月還沒月結');
});
t('不是同一件事就不合併：月份不同、段落不同、功能不同、去的地方不同、已有副標、看不懂的句子', () => {
  const a = row('m', '測試甲店：12 月還沒盤點');
  for (const b of [row('m', '測試乙店：11 月還沒盤點'), row('m', '測試乙店：12 月還沒盤點', { group: 'overdue' }), row('n', '測試乙店：12 月還沒盤點', { target: a.target }),
    row('m', '測試乙店：12 月還沒盤點', { target: '#/m/other' }), row('m', '測試乙店：12 月還沒盤點', { sub: '有副標' }), row('m', '待我簽 2 張')]) {
    assert.equal(mergeTodos([a, b]).length, 2, b.text);
  }
  assert.equal(mergeTodos([row('m', '3 天工時還沒核定'), row('m', '2 天工時還沒核定')]).length, 2);
});
t('同一家店兩筆不算兩家店，也不合併；順序照原本；有一筆要緊整行就要緊；不改到傳進來的資料', () => {
  const src = [row('a', '第一件'), row('m', '測試甲店：12 月還沒盤點'), row('b', '第二件'), row('m', '測試乙店：12 月還沒盤點', { level: 'error' })];
  const keep = JSON.stringify(src);
  const r = mergeTodos(src);
  assert.deepEqual(r.map((x) => x.text), ['第一件', '2 家店 12 月還沒盤點', '第二件']);
  assert.equal(r[1].level, 'error');
  assert.equal(JSON.stringify(src), keep);
  assert.equal(mergeTodos([row('m', '測試甲店：12 月還沒盤點'), row('m', '測試甲店：12 月還沒盤點')]).length, 2);
  assert.equal(mergeTodos(Array.from({ length: 8 }, (_, i) => row('m', `測試${'甲乙丙丁戊己庚辛'[i]}店：12 月還沒盤點`)))[0].sub.endsWith('…等 8 家'), true);
});

// ---- CSS ----
const css = fs.readFileSync(path.join(ROOT, 'platform/css/mobile-a.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
t('mobile-a.css：全部在 860px 以內、只在登入後（data-ma）、字級都乘 --fz', () => {
  let depth = 0, inMobile = false, buf = '';
  for (const ch of css) {
    if (ch === '{') {
      const sel = buf.trim(); buf = '';
      if (depth === 0) { inMobile = sel === '@media (max-width: 860px)'; assert.ok(inMobile || /^@keyframes ma-/.test(sel) || sel === '@media (prefers-reduced-motion: reduce)', sel); }
      else if (depth === 1 && inMobile) for (const s of sel.split(',')) assert.ok(s.trim().startsWith('html:root[data-ma]'), s);
      depth++;
    } else if (ch === '}') { depth--; buf = ''; } else if (ch === ';') buf = ''; else buf += ch;
  }
  assert.equal(depth, 0);
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.match(m[1], /var\(--fz\)/, m[0]);
});
t('定案的樣式值', () => {
  for (const v of ['--ma-bg: #eef1f5', '--ma-text: #14243a', '--ma-sub: #566477', '--ma-line: #e0e5eb', '--ma-main: #1d4b80', '--ma-red: #c4281c', '--ma-soft: #e2e7ee', '--ma-top: #17345a', '--ma-r-card: 14px', '--ma-r-btn: 11px', '22px 22px 0 0', 'min-height: 104px', 'min-height: 62px']) assert.ok(css.includes(v), v);
});
t('index.html：mobile-a.css 排在 ui-new.css 後面', () => {
  const h = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(h.indexOf('platform/css/mobile-a.css') > h.indexOf('platform/css/ui-new.css') && h.indexOf('platform/css/ui-new.css') > 0);
});

console.log(`\n通過 ${passed}/${passed}`);
