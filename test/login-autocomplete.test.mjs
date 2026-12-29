// node test/login-autocomplete.test.mjs —— 登入前各畫面（登入、忘記密碼、第一次使用、申請、查申請進度、LINE 重設密碼）
// 帳號與密碼輸入框的 autocomplete 值（2026-12-24）：密碼管理器要靠這些值才認得「這是帳號欄／現有密碼／新密碼」。
// 純讀原始碼，不開瀏覽器；不改任何程式。
'use strict';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
let passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { failed++; console.error('FAIL: ' + name + '\n  ' + e.message); } }

const read = (rel) => fs.readFileSync(path.join(ROOT, 'platform', 'views', rel), 'utf8');

// 取出 id 對應的 <input ...> 標籤文字（可跨行）；找不到回 null
function htmlInputTag(src, id) {
  const re = new RegExp('<input\\b[^>]*\\bid="' + id + '"[^>]*>', 'm');
  const m = src.match(re);
  return m ? m[0] : null;
}
// 取出 h('input', { ... id: 'X' ... }) 的屬性物件文字；找不到回 null
function jsInputAttrs(src, id) {
  const re = new RegExp("h\\('input',\\s*\\{[^}]*\\bid:\\s*'" + id + "'[^}]*\\}", 'm');
  const m = src.match(re);
  return m ? m[0] : null;
}
function autocompleteOf(src, id) {
  const tag = htmlInputTag(src, id);
  if (tag) {
    const m = tag.match(/\bautocomplete="([^"]*)"/);
    return m ? m[1] : undefined;
  }
  const attrs = jsInputAttrs(src, id);
  assert.ok(attrs, '原始碼裡找不到 id=' + id + ' 的輸入框');
  const m = attrs.match(/\bautocomplete:\s*'([^']*)'/);
  return m ? m[1] : undefined;
}

// [檔案, 輸入框 id, 預期 autocomplete]
const EXPECT = [
  ['login.js', 'login-username', 'username'],
  ['login.js', 'login-password', 'current-password'],
  ['forgot.js', 'forgot-emp', 'username'],
  ['forgot.js', 'forgot-pw', 'new-password'],
  ['forgot.js', 'forgot-pw2', 'new-password'],
  ['claim.js', 'claim-name', 'name'],
  ['claim.js', 'claim-pw', 'new-password'],
  ['claim.js', 'claim-pw2', 'new-password'],
  ['apply.js', 'apply-name', 'name'],
  ['apply.js', 'apply-pw', 'new-password'],
  ['apply.js', 'apply-pw2', 'new-password'],
  ['apply-status.js', 'apst-name', 'name'],
  ['line-auth.js', 'line-pw', 'new-password'],
  ['line-auth.js', 'line-pw2', 'new-password'],
];

for (const [file, id, want] of EXPECT) {
  t(file + ' #' + id + ' autocomplete=' + want, () => {
    assert.equal(autocompleteOf(read(file), id), want);
  });
}

t('登入帳號欄是 type=text、密碼欄是 type=password（密碼管理器靠這個配對）', () => {
  const src = read('login.js');
  assert.match(htmlInputTag(src, 'login-username'), /\btype="text"/);
  assert.match(htmlInputTag(src, 'login-password'), /\btype="password"/);
});

t('各畫面所有密碼欄都有 autocomplete，且只會是 current-password 或 new-password（不是 off）', () => {
  for (const file of ['login.js', 'forgot.js', 'claim.js', 'apply.js', 'apply-status.js', 'line-auth.js']) {
    const src = read(file);
    const tags = [];
    for (const m of src.matchAll(/<input\b[^>]*\btype="password"[^>]*>/g)) tags.push(m[0]);
    for (const m of src.matchAll(/h\('input',\s*\{[^}]*\btype:\s*'password'[^}]*\}/g)) tags.push(m[0]);
    for (const tag of tags) {
      const m = tag.match(/\bautocomplete(?:="|:\s*')([^"']*)/);
      assert.ok(m, file + ' 有密碼欄沒設 autocomplete：' + tag.slice(0, 80));
      assert.ok(['current-password', 'new-password'].includes(m[1]), file + ' 密碼欄 autocomplete 不對：' + m[1]);
    }
  }
});

t('只有登入畫面用 current-password；其他畫面的密碼欄都是 new-password', () => {
  for (const file of ['forgot.js', 'claim.js', 'apply.js', 'line-auth.js']) {
    assert.ok(!/current-password/.test(read(file)), file + ' 不該出現 current-password');
  }
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
