// node test/ai-help-ui.test.mjs —— 小幫手管理改外觀（2026-12-23，只改畫面）的守門：AI 擬答只在按鈕裡呼叫、狀態列只在第一個分頁、每日長條補零。⚠ 全部是假資料。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
let passed = 0, failed = 0;
const ok = (c, label, extra) => { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); } };

// 1. 會呼叫 AI 的 svc op（draft／ask）：整個模組只有「AI 擬答」按鈕的 click 裡呼叫一次 client.draft，沒有任何地方 ask
{
  const files = ['index.js', 'lib.js', 'editor.js', 'views/pending.js', 'views/kb.js', 'views/usage.js'].map((f) => [f, read('modules/ai-help/' + f)]);
  const drafts = files.map(([f, s]) => [f, (s.match(/\.draft\(/g) || []).length]).filter(([, n]) => n);
  ok(drafts.length === 1 && drafts[0][0] === 'views/pending.js' && drafts[0][1] === 1, 'client.draft 整個模組只出現一次（pending.js）', drafts);
  ok(files.every(([, s]) => !/\.ask\(/.test(s)), '管理模組沒有任何地方呼叫 client.ask');
  const p = files.find(([f]) => f === 'views/pending.js')[1];
  const at = p.indexOf('.draft(');
  const before = p.slice(0, at);
  ok(/draftBtn\.addEventListener\('click', async \(\) => \{/.test(before.slice(before.lastIndexOf('draftBtn.addEventListener') )), '那一次呼叫在「AI 擬答」按鈕的 click 處理裡');
}
// 2. 狀態列（aihUsage、暫停、匯入）只在第一個分頁掛
{
  const i = read('modules/ai-help/index.js');
  ok(/const first = !ctx\.viewId \|\| ctx\.viewId === 'pending'/.test(i) && /if \(top\) mountTop/.test(i), '狀態列只在第一個分頁（pending）掛');
  ok(/dotsMenu\('小幫手更多動作'/.test(i) && /act: 'pause'/.test(i) && /act: 'import'/.test(i), '暫停、匯入在狀態列的「⋯」裡');
}
// 3. 每日題數補零：只補沒人問的日子，當月補到今天
{
  const { fillDays } = await import('../modules/ai-help/views/usage.js');
  const r = fillDays([{ day: '2026-10-02', count: 3 }, { day: '2026-10-05', count: 1 }], '2026-10');
  ok(r.length === 31 && r[0].count === 0 && r[1].count === 3 && r[1].real && !r[0].real && r[4].count === 1, '過去的月份：補滿 31 天、有資料的日子 real', r.slice(0, 5));
  const t = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const c = fillDays([{ day: t.slice(0, 8) + '01', count: 2 }], t.slice(0, 7));
  ok(c.length === Number(t.slice(8, 10)) && c[c.length - 1].day === t, '當月：只補到今天', [c.length, t]);
}
console.log(`\n${passed} 項通過、${failed} 項失敗`);
process.exit(failed ? 1 : 0);
