/**
 * 分頁列（2026-12-19，營運工具改外觀第 1～3 點）：
 *  - platform/tabs.js splitTabs：手機一排最多 4 個，其餘收進「⋯」（純計算；畫面行為在 test/shell.test.mjs「分頁列」各段）
 *  - tabLinkOf／manifest-check：分頁列最右邊的連結（營運工具「在新分頁開啟」）只收 https
 *  - 營運工具：灰字「用管理系統帳號自動登入…」不存在；連結網址＝embed.js 的 STORE_BASE
 *  - 三份 embed.js（storeops／attendance／schedule）逐字相同（test/storeops-module.test.mjs 也有同一個比對，這裡再守一次）
 *  - 手機 CSS：components.css 的 ≤860px 區塊有把分頁列改成「不橫向捲動」＋隱藏 .vt-over／.vt-link、顯示「⋯」
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitTabs, tabLinkOf, MOBILE_TABS_MAX } from '../platform/tabs.js';
import { validateManifest } from '../platform/manifest-check.js';
import storeops from '../modules/storeops/manifest.js';
import attendance from '../modules/attendance/manifest.js';
import schedule from '../modules/schedule/manifest.js';
import purchase from '../modules/purchase/manifest.js';
import { STORE_BASE } from '../modules/storeops/embed.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const mk = (k) => Array.from({ length: k }, (_, i) => ({ id: 't' + (i + 1), name: '分頁' + (i + 1) }));

t('MOBILE_TABS_MAX＝4', () => assert.equal(MOBILE_TABS_MAX, 4));

for (const k of [0, 1, 2, 3, 4]) {
  t(`splitTabs：${k} 個分頁（≤4）→ 一個都不收`, () => {
    const r = splitTabs(mk(k), 't1');
    assert.deepEqual(r, { over: [], overActive: false, overBadge: false, overErr: false });
  });
}
for (const k of [5, 6, 8, 14]) {
  t(`splitTabs：${k} 個分頁（>4）→ 前 4 個留著，第 5 個起共 ${k - 4} 個收進「⋯」，順序不變`, () => {
    const r = splitTabs(mk(k), 't1');
    assert.deepEqual(r.over.map((x) => x.id), mk(k).slice(4).map((x) => x.id));
    assert.equal(r.overActive, false);
  });
}
t('splitTabs：選中分頁在被收起的那幾個裡 → overActive；在前 4 個 → 不是', () => {
  const list = mk(8);
  for (let i = 1; i <= 8; i++) assert.equal(splitTabs(list, 't' + i).overActive, i > 4, 't' + i);
  assert.equal(splitTabs(list, 'nope').overActive, false, '選中的 id 不在清單裡 → 不算');
});
t('splitTabs：被收起的分頁有待辦數字／紅色數字 → overBadge／overErr；前 4 個的數字不算', () => {
  const list = mk(7);
  list[1].badge = 9; list[1].err = true;
  assert.equal(splitTabs(list, 't1').overBadge, false);
  list[5].badge = 2;
  assert.deepEqual([splitTabs(list, 't1').overBadge, splitTabs(list, 't1').overErr], [true, false]);
  list[6].badge = 1; list[6].err = true;
  assert.equal(splitTabs(list, 't1').overErr, true);
  list[6].badge = 0;
  assert.equal(splitTabs(list, 't1').overErr, false, 'badge 0 的 err 不算');
});
t('splitTabs：壞輸入不拋錯', () => {
  assert.deepEqual(splitTabs(null, 'x').over, []);
  assert.deepEqual(splitTabs(undefined, 'x').over, []);
  assert.doesNotThrow(() => splitTabs([null, undefined, {}, 5, 'x', {}, {}], 'x'));
});

t('tabLinkOf：只收 https、文字 1~12 字；其餘 null', () => {
  const ok = { tabLink: { text: '在新分頁開啟', href: 'https://dzy-bulletin.github.io/dzy-store/' } };
  assert.deepEqual(tabLinkOf(ok), { text: '在新分頁開啟', href: 'https://dzy-bulletin.github.io/dzy-store/' });
  const bad = [null, {}, { tabLink: null }, { tabLink: 'x' },
    { tabLink: { text: 'x', href: 'http://example.com/' } }, { tabLink: { text: 'x', href: 'javascript:alert(1)' } },
    { tabLink: { text: 'x', href: 'https://user:pw@example.com/' } }, { tabLink: { text: 'x', href: 'https://exa mple.com/' } },
    { tabLink: { text: 'x', href: '//example.com/' } }, { tabLink: { text: 'x', href: 'https://example.com\\@evil.com/' } },
    { tabLink: { text: '', href: 'https://example.com/' } }, { tabLink: { text: '一二三四五六七八九十甲乙丙', href: 'https://example.com/' } },
    { tabLink: { text: 'x' } }, { tabLink: { href: 'https://example.com/' } }];
  for (const m of bad) assert.equal(tabLinkOf(m), null, JSON.stringify(m));
});
t('manifest-check：tabLink 是已知欄位、不合格就報錯；營運工具 manifest 過驗證', () => {
  const r = validateManifest(storeops);
  assert.equal(r.ok, true, r.errors.join(';'));
  assert.deepEqual(r.warnings, []);
  const bad = validateManifest({ ...storeops, tabLink: { text: 'x', href: 'http://example.com/' } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /tabLink/.test(e)));
});
t('營運工具 manifest.tabLink：文字「在新分頁開啟」、網址＝embed.js STORE_BASE（不帶 embed=dzy）', () => {
  assert.equal(storeops.tabLink.text, '在新分頁開啟');
  assert.equal(storeops.tabLink.href, STORE_BASE);
  assert.ok(!/embed=/.test(storeops.tabLink.href));
});
t('其他模組沒有 tabLink（只有營運工具）', () => {
  for (const m of [attendance, schedule, purchase]) assert.equal(m.tabLink, undefined);
});

t('三份 embed.js（storeops／attendance／schedule）逐字相同', () => {
  const a = read('modules/storeops/embed.js');
  assert.equal(read('modules/attendance/embed.js'), a);
  assert.equal(read('modules/schedule/embed.js'), a);
});
t('灰字「用管理系統帳號自動登入…」在營運工具（index.js、embed.js、manifest.js）都不存在；index.js 用 slim', () => {
  for (const f of ['modules/storeops/index.js', 'modules/storeops/embed.js', 'modules/storeops/manifest.js']) {
    assert.ok(!/用管理系統帳號自動登入/.test(read(f)), f);
    assert.ok(!/店長與有權限的同仁會看到對應功能/.test(read(f)), f);
  }
  assert.ok(/slim:\s*true/.test(read('modules/storeops/index.js')));
  assert.ok(!/\btip:/.test(read('modules/storeops/index.js')));
});

t('CSS（components.css）：≤860px 分頁列不橫向捲動、第 5 個起與連結藏起來、「⋯」顯示；電腦版「⋯」不顯示', () => {
  const css = read('platform/css/components.css');
  const mobile = css.slice(css.indexOf('手機版外框（2026-11-06'));
  assert.ok(/\[data-role="view-nav"\] \{ overflow: visible; \}/.test(mobile), '手機分頁列 overflow:visible（選單才不會被切掉，也不橫向捲）');
  assert.ok(/\.vt-over,\s*\n\s*\[data-role="view-nav"\] \.vt-link \{ display: none; \}/.test(mobile));
  assert.ok(/\.vt-more-wrap \{ display: block; flex: none; \}/.test(mobile));
  assert.ok(/\[data-role="view-nav"\] \.vt-more-wrap \{ display: none; \}/.test(css.slice(0, css.indexOf('手機版外框（2026-11-06'))), '電腦版預設藏起來');
  assert.ok(/\.vt-menu-item \{[^}]*min-height: 44px/.test(mobile), '選單項目觸控高度 ≥44px');
});
t('CSS：新 class 名（vt-*）不與別處撞名（只出現在分頁列相關檔案）', () => {
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(new URL('../' + dir, import.meta.url), { withFileTypes: true })) {
      const p = dir + '/' + e.name;
      if (e.isDirectory()) { if (!['node_modules', '.git', 'test', 'docs', 'apps-script'].includes(e.name)) walk(p); continue; }
      if (!/\.(js|css|html)$/.test(e.name)) continue;
      if (/[\s"'.]vt-(over|link|more|menu|dot)\b/.test(read(p))) hits.push(p);
    }
  };
  walk('platform'); walk('modules'); walk('assets');
  assert.deepEqual(hits.sort(), ['platform/css/components.css', 'platform/css/ui-new.css', 'platform/shell.js']);
});

console.log(`\n通過 ${n}/${n}`);
