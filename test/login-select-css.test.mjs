// node test/login-select-css.test.mjs —— 登入前卡片裡的下拉選單樣式（2026-12-25）
// 背景：登入前畫面（第一次使用第 2 步、申請帳號）的 select.input 在 WebKit（iPhone Safari）只有 23px 高；
// 改成 appearance none、自畫箭頭、高度跟同頁輸入框一樣。這支測試用純讀原始碼釘住「只動登入前卡片、不動全域」：
//   1) 新增的下拉規則（有畫箭頭的）選擇器每一個都限定在 .login-card 之內；
//   2) 全域 select.input（登入後各畫面共用）那段規則維持原狀；
//   3) 箭頭用 CSS 漸層畫、不引用外部檔案（沒有 url(...)）；appearance 與 -webkit-appearance 都設 none；
//   4) 字級寫法一律 calc(Npx * var(--fz))、手機不小於 16px；高度不低於輸入框（48px，特大字跟著放大）。
// 不開瀏覽器；實際高度、箭頭、橫向捲動由 test/e2e/shots_login_ui.py（兩個引擎）量。
'use strict';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
function t(name, fn) { try { fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.error('FAIL: ' + name + '\n  ' + e.message); } }

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const rd = (f) => strip(fs.readFileSync(path.join(ROOT, 'platform', 'css', f), 'utf8'));
// 取出所有最內層規則：[{ sels: [選擇器…], body }]
function rules(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) out.push({ sels: m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')), body: m[2] });
  return out;
}
const COMP = rd('components.css');
const NEW = rd('ui-new.css');
const arrowRules = (css) => rules(css).filter((r) => /linear-gradient\(\s*45deg/.test(r.body));

t('components.css：有一組登入卡片內 select 規則（畫箭頭）', () => {
  assert.ok(arrowRules(COMP).length >= 1);
});
t('ui-new.css：有一組登入卡片內 select 規則（畫箭頭＋撐高）', () => {
  assert.ok(arrowRules(NEW).length >= 1);
});
for (const [file, css] of [['components.css', COMP], ['ui-new.css', NEW]]) {
  t(file + '：畫箭頭的規則選擇器每一個都限定在 .login-card 裡（不波及登入後畫面）', () => {
    for (const r of arrowRules(css)) {
      for (const s of r.sels) assert.match(s, /\.login-card\b.*select\.input/, '選擇器沒限定在登入卡片：' + s);
    }
  });
  t(file + '：appearance 與 -webkit-appearance 都設 none，箭頭不引用外部檔案（沒有 url）', () => {
    for (const r of arrowRules(css)) {
      assert.match(r.body, /(^|[;\s])appearance:\s*none/);
      assert.match(r.body, /-webkit-appearance:\s*none/);
      assert.ok(!/url\(/.test(r.body), '箭頭規則裡出現 url(…)');
      assert.match(r.body, /padding-right:\s*\d+px/, '要留右內距，文字才不會被箭頭蓋住');
      assert.match(r.body, /background-repeat:\s*no-repeat/);
    }
  });
}

t('全域 select.input 維持原狀（appearance:auto／-webkit-appearance:menulist），登入後畫面不受影響', () => {
  const g = rules(COMP).find((r) => r.sels.length === 1 && r.sels[0] === 'select.input');
  assert.ok(g, '找不到全域 select.input 規則');
  assert.equal(g.body.replace(/\s+/g, ' ').trim(), 'appearance: auto; -webkit-appearance: menulist;');
});
t('components.css：所有講到 select 的規則裡，appearance:none 只出現在 .login-card 之內或原有的 .input 共用規則', () => {
  for (const r of rules(COMP)) {
    if (!/appearance:\s*none/.test(r.body)) continue;
    const bad = r.sels.filter((s) => /select/.test(s) && !/\.login-card/.test(s));
    // 原有共用規則 ".input, select.input, textarea.input"（盒子規則，下一段 select.input 再改回 auto）不算
    if (r.sels.includes('select.input') && r.sels.includes('.input')) continue;
    assert.deepEqual(bad, [], '登入卡片以外的 select 被設成 appearance:none：' + bad.join(' | '));
  }
});

t('ui-new.css：下拉高度不低於同頁輸入框（48px），特大字用 --fz 放大', () => {
  const r = arrowRules(NEW).find((x) => /min-height/.test(x.body));
  assert.ok(r, '找不到下拉選單的 min-height');
  assert.match(r.body, /min-height:\s*max\(48px,\s*calc\(16px \* var\(--fz\) \* 1\.4 \+ 22px\)\)/);
});
t('字級一律 calc(Npx * var(--fz))；手機登入卡片 select 字級不小於 16px', () => {
  for (const css of [COMP, NEW]) {
    for (const r of arrowRules(css)) {
      for (const m of r.body.matchAll(/font-size:\s*([^;]+);?/g)) assert.match(m[1].trim(), /^calc\(\d+(\.\d+)?px \* var\(--fz\)\)$/, m[0]);
    }
  }
  const base = rules(NEW).find((r) => r.sels.includes(':root[data-ui="new"] .login-card select.input') && /font-size/.test(r.body));
  assert.ok(base, '找不到登入卡片 select 的字級規則');
  const px = Number(base.body.match(/font-size:\s*calc\((\d+(?:\.\d+)?)px \* var\(--fz\)\)/)[1]);
  assert.ok(px >= 16, '字級 ' + px + 'px < 16px，iPhone 點了會自動放大');
});
t('停用狀態：停用的下拉規則排在畫箭頭規則之前或同組，箭頭停用時仍在', () => {
  const r = arrowRules(NEW).find((x) => x.sels.some((s) => /:disabled/.test(s)));
  assert.ok(r, '畫箭頭的規則要連 :disabled 一起寫，不然停用時箭頭被 background 簡寫洗掉');
});

t('矮橫放（高 341–400）：登入卡片只收上下內距，不動輸入框／按鈕／連結的點擊高度', () => {
  const css = fs.readFileSync(path.join(ROOT, 'platform', 'css', 'ui-new.css'), 'utf8');
  const m = css.match(/@media \(min-width: 480px\) and \(max-width: 860px\) and \(min-height: 341px\) and \(max-height: 400px\) and \(orientation: landscape\) \{([\s\S]*?)\n\}/);
  assert.ok(m, '找不到高 341–400 的橫放規則');
  const body = strip(m[1]);
  assert.match(body, /\.login-card-form \{ padding-top: 10px; padding-bottom: calc\(10px \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
  assert.ok(!/min-height|height:|\.btn|\.input|\.login-links/.test(body), '不可動點擊範圍相關規則');
});

if (failed) { console.error('\n' + failed + ' 項失敗'); process.exit(1); }
console.log('\n全部通過');
