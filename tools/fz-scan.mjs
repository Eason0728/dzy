// node tools/fz-scan.mjs [--list] —— 字體大小設定（2026-12-04）：掃出「不會跟著字體設定變大」的寫死字級。要 0 處。
//
// 管理系統的字級一律寫成「原本 px × var(--fz)」（密集表格 × var(--fz-tbl)）或 var(--fs-*)（tokens.css 已乘 --fz）。
// 這支掃描列出剩下的：
//   ‧ font-size: <數字>px 或字級關鍵字（small／large／x-large…）、calc() 裡有 px 但沒乘 --fz／--fz-tbl
//   ‧ line-height: <數字>px（字變大、行高固定會壓字）
//   ‧ font: 簡寫裡寫死 px
//   ‧ SVG 的 font-size="11" 屬性、JS 的 fontSize／.font = '…px' 設定
// 不算：em／rem／%（相對上一層，上一層會變大）、inherit／0、註解。
// @media print 區塊裡的寫死字級＝列印專用（--fz 在列印時固定 1），另外列清單、不算漏。
// 掃描範圍：platform／modules（排除 vendor）／index.html／line.html。docs、test、preview、tools、apps-script 不是上線畫面，不掃。
// 退出碼：有漏＝1；--list 另外把「列印專用」清單也印出來。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DEFAULT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIR = new Set(['node_modules', 'vendor', '.git']);
const EXT = new Set(['.css', '.js', '.mjs', '.html']);

function walk(dir, out) {
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    if (name.isDirectory()) { if (!SKIP_DIR.has(name.name)) walk(path.join(dir, name.name), out); continue; }
    if (EXT.has(path.extname(name.name))) out.push(path.join(dir, name.name));
  }
}

export function targets(root) {
  const files = [];
  for (const d of ['platform', 'modules']) { const p = path.join(root, d); if (fs.existsSync(p)) walk(p, files); }
  for (const f of ['index.html', 'line.html']) { const p = path.join(root, f); if (fs.existsSync(p)) files.push(p); }
  return files.sort();
}

/** 註解換成同樣行數的空白（行號不變）：/* … *\/ 與 JS 行尾 // …（前面是空白或行首，避開網址的 //） */
function stripComments(text) {
  let s = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  s = s.replace(/(^|[ \t])\/\/[^\n]*/g, (m, p) => p + ' '.repeat(m.length - p.length));
  return s;
}

/** @media print { … } 的範圍（用大括號配對） */
function printRanges(s) {
  const out = [];
  const re = /@media\s+print\b[^{]*\{/g;
  let m;
  while ((m = re.exec(s))) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < s.length && depth > 0) { if (s[i] === '{') depth++; else if (s[i] === '}') depth--; i++; }
    out.push([m.index, i]);
    re.lastIndex = i;
  }
  return out;
}

const REL_OK = /^(inherit|initial|unset|revert|0|[0-9.]+(em|rem|%)|var\(--fs-[a-z0-9]+(,\s*[0-9.]+px)?\)|smaller|larger)$/;   // var(--fs-xx, 13px)：token 本身已乘 --fz，後面的 px 只是 token 沒載入時的備用值
// 值裡有 px 或字級關鍵字、而且沒乘 --fz／--fz-tbl＝漏
function badFontSize(val) {
  const v = val.trim().replace(/\s*!important$/, '');
  if (REL_OK.test(v)) return false;
  if (/var\(--fz(-tbl)?\)/.test(v)) return false;
  return /[0-9.]+px|^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large)$|^calc\(/.test(v) || /^[0-9.]+(pt|vw|vh|ch|ex)$/.test(v);
}

const PATTERNS = [
  { kind: 'font-size', re: /font-size\s*:\s*([^;}\n"'`]+)/g, bad: (m) => badFontSize(m[1]) },
  { kind: 'line-height', re: /line-height\s*:\s*([^;}\n"'`]+)/g, bad: (m) => /[0-9.]+px/.test(m[1]) && !/var\(--fz(-tbl)?\)/.test(m[1]) },
  { kind: 'font 簡寫', re: /(?:^|[;{\s"'`])font\s*:\s*([^;}\n"'`]*[0-9.]+px[^;}\n"'`]*)/g, bad: (m) => !/var\(--fz(-tbl)?\)/.test(m[1]) },
  { kind: 'SVG font-size 屬性', re: /\bfont-size\s*=\s*["']?[0-9.]+/g, bad: () => true },
  { kind: 'JS fontSize', re: /\.fontSize\s*=|style\.font\s*=|ctx\.font\s*=|\.font\s*=\s*['"`][^'"`]*[0-9]px/g, bad: () => true },
  { kind: 'font-size 屬性（element.style）', re: /setProperty\(\s*['"]font-size['"]/g, bad: () => true }
];

function lineOf(text, idx) { let n = 1; for (let i = 0; i < idx; i++) if (text.charCodeAt(i) === 10) n++; return n; }

export function scan(root = ROOT_DEFAULT) {
  const leftover = [];
  const printOnly = [];
  let converted = 0;
  for (const file of targets(root)) {
    const raw = fs.readFileSync(file, 'utf8');
    const text = stripComments(raw);
    const rel = path.relative(root, file);
    converted += (text.match(/var\(--fz(-tbl)?\)/g) || []).length;
    const pr = printRanges(text);
    const inPrint = (i) => pr.some(([a, b]) => i >= a && i < b);
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(text))) {
        if (!p.bad(m)) continue;
        const rec = { file: rel, line: lineOf(text, m.index), kind: p.kind, text: m[0].trim().slice(0, 100) };
        (inPrint(m.index) ? printOnly : leftover).push(rec);
      }
    }
  }
  return { leftover, printOnly, converted };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = scan(process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1] : ROOT_DEFAULT);
  console.log(`已乘倍率（var(--fz)／var(--fz-tbl)）：${r.converted} 處`);
  console.log(`列印專用（@media print，固定標準，不算漏）：${r.printOnly.length} 處`);
  if (process.argv.includes('--list') || r.printOnly.length) for (const x of r.printOnly) console.log(`  [print] ${x.file}:${x.line} ${x.text}`);
  console.log(`剩下寫死、不會跟著變的字級：${r.leftover.length} 處`);
  for (const x of r.leftover) console.log(`  ${x.file}:${x.line} [${x.kind}] ${x.text}`);
  process.exit(r.leftover.length ? 1 : 0);
}
