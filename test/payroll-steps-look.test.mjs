/**
 * 薪酬頁新版選單（steps）開啟時 iframe 不要外框（2026-12-16 第二輪）：只有 data-steps="1" 的 iframe 才拿掉外框線與圓角；
 * 舊薪酬頁（沒有 data-steps）選擇器碰不到，維持 .bulletin-frame 原本的框。不動 platform/。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../modules/payroll/index.js', import.meta.url), 'utf8');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

t('STEPS_CSS 帶一條只對 data-steps="1" 的外框規則：border 0、border-radius 0、背景用殼的 --bg', () => {
  assert.match(src, /const STEPS_LOOK_CSS = ':root ' \+ F \+ ' \{ border: 0; border-radius: 0; background: var\(--bg\); \}';/);
  assert.match(src, /const STEPS_CSS = STEPS_NAV_CSS \+ '\\n' \+ STEPS_SIZE_CSS \+ '\\n' \+ STEPS_LOOK_CSS;/);
  assert.match(src, /const F = '\[data-role="payroll-frame"\]\[data-steps="1"\]';/);
});
t('樣式只在薪酬模組掛載時放進模組自己的容器（卸載時一起清掉）；沒開 steps 時 iframe 不帶 data-steps，所以不受影響', () => {
  assert.match(src, /el\.appendChild\(styleEl\)/);
  assert.match(src, /frame\.setAttribute\('data-steps', '1'\); else state\.frame\.removeAttribute\('data-steps'\)/);
});
t('沒有去改 platform 的共用 .bulletin-frame（其他嵌入頁照舊有框）', () => {
  const css = fs.readFileSync(new URL('../platform/css/components.css', import.meta.url), 'utf8');
  assert.match(css, /\.bulletin-frame \{\s*display: block;[\s\S]*?border: 1px solid var\(--line\);\s*border-radius: 12px;/);
});
console.log('OK ' + n);
