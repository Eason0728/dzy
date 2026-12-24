/**
 * 分頁列（2026-12-19，營運工具改外觀第 1～3 點）：
 *  - 手機原本「一排最多 4 個、其餘收進⋯」2026-12-23 起改成：三項以上＝圖示頁、兩項＝上方切換（platform/mobile-nav.js；畫面行為在 test/shell.test.mjs）
 *  - tabLinkOf／manifest-check：分頁列最右邊的連結（營運工具「在新分頁開啟」）只收 https
 *  - 營運工具：灰字「用管理系統帳號自動登入…」不存在；連結網址＝embed.js 的 STORE_BASE
 *  - 三份 embed.js（storeops／attendance／schedule）逐字相同（test/storeops-module.test.mjs 也有同一個比對，這裡再守一次）
 *  - CSS：「⋯」的樣式全部拿掉；手機兩項切換每顆 ≥44px、不橫向捲動
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as tabs from '../platform/tabs.js';
import { needsMenu, needsSwitch } from '../platform/mobile-nav.js';
import { validateManifest } from '../platform/manifest-check.js';
import storeops from '../modules/storeops/manifest.js';
import attendance from '../modules/attendance/manifest.js';
import schedule from '../modules/schedule/manifest.js';
import purchase from '../modules/purchase/manifest.js';
import { STORE_BASE } from '../modules/storeops/embed.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const { tabLinkOf } = tabs;

for (const k of [0, 1, 2, 3, 4, 5, 6, 8, 14]) {
  t(`手機 ${k} 個分頁 → ${k >= 3 ? '圖示頁（全部都在上面，不再收進「⋯」）' : k === 2 ? '上方切換' : '直接進，沒有分頁列'}`, () => {
    assert.deepEqual([needsMenu(k), needsSwitch(k)], [k >= 3, k === 2]);
  });
}
t('「⋯」的計算已經拿掉（splitTabs、MOBILE_TABS_MAX）', () => assert.deepEqual([tabs.splitTabs, tabs.MOBILE_TABS_MAX], [undefined, undefined]));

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

t('CSS：手機分頁列（兩項切換）不橫向捲動、每顆 ≥44px；沒有「⋯」的樣式', () => {
  const a = read('platform/css/mobile-a.css');
  assert.match(a, /\[data-role="view-nav"\] \{ display: flex; flex-wrap: wrap;/);
  assert.match(a, /\[data-role="view-nav"\] \.nav-item \{[^}]*min-height: 44px/);
  assert.match(a, /\[data-role="view-nav"\] \.vt-link \{[^}]*min-height: 44px/);
  for (const f of ['components', 'ui-new', 'mobile-a']) assert.ok(!/vt-(over|more|menu|dot)/.test(read(`platform/css/${f}.css`)), f);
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
  assert.deepEqual(hits.sort(), ['platform/css/components.css', 'platform/css/mobile-a.css', 'platform/css/ui-new.css', 'platform/shell.js']);
});

console.log(`\n通過 ${n}/${n}`);
