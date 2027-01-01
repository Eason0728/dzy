// node test/apv-pdf-file.test.mjs —— 手機「匯出 PDF」：PDF 位元組組裝、分頁、分享判斷、電腦／手機走哪一條（2027-01-01）。全部假資料。
'use strict';

const { buildPdf, toBlocks, paginate, canShareFile, isLineInApp } = await import('../modules/approvals/pdf-file.js');
const { exportList, touchDevice } = await import('../modules/approvals/views/all.js');

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });

// ── PDF 位元組 ──
for (const n of [1, 3, 12]) {
  const jpeg = (i) => new Uint8Array([0xff, 0xd8, i, 0x0a, 0x00, 0xff, 0xd9]);   // 假的圖資料（含換行與 0，位移才不會剛好對）
  const bytes = buildPdf(Array.from({ length: n }, (_, i) => ({ jpeg: jpeg(i), width: 1376, height: 2033 })));
  const s = Buffer.from(bytes).toString('latin1');
  ok(s.startsWith('%PDF-1.4\n') && s.endsWith('%%EOF\n'), `${n} 頁：檔頭 %PDF、結尾 %%EOF`);
  const xref = Number(/startxref\n(\d+)\n/.exec(s)[1]);
  ok(s.slice(xref, xref + 5) === 'xref\n', `${n} 頁：startxref 指到 xref 表`);
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(xref));
  const count = Number(head[1]);
  const entries = s.slice(xref + head[0].length, xref + head[0].length + count * 20).match(/.{18} \n/gs) || [];
  ok(count === 3 + n * 3 && entries.length === count, `${n} 頁：xref 項數＝物件數＋1、每項 20 位元組`, { count, n: entries.length });
  const bad = entries.slice(1).map((e, i) => [i + 1, Number(e.slice(0, 10))]).filter(([id, at]) => !s.startsWith(`${id} 0 obj\n`, at));
  eq(bad, [], `${n} 頁：每個物件的位移都正確`);
  ok((s.match(/\/Type \/Page /g) || []).length === n && s.includes(`/Type /Pages /Count ${n} `), `${n} 頁：頁數正確`);
  ok((s.match(/\/DCTDecode/g) || []).length === n && (s.match(/\/MediaBox \[0 0 595\.276 841\.890\]/g) || []).length === n, `${n} 頁：每頁一張 JPEG、A4 直式`);
  const lengths = [...s.matchAll(/\/Length (\d+) >>\nstream\n/g)].filter((m) => s.slice(m.index + m[0].length + Number(m[1]), m.index + m[0].length + Number(m[1]) + 11) !== '\nendstream\n');
  eq(lengths.length, 0, `${n} 頁：每個 stream 的 Length 正確`);
}

// ── 分頁 ──
const HEAD = { y: 0, h: 40 };
const rows = (n, h = 30) => Array.from({ length: n }, (_, i) => (i === 0 ? { y: 0, h: 40 + h } : { y: 40 + i * h, h, head: HEAD }));
{
  const blocks = rows(100);
  const pages = paginate(blocks, 500);
  ok(pages.length > 1, '100 列要分多頁', pages.length);
  const body = pages.flat().filter((s) => !(s.y === 0 && s.h === 40));
  eq(body.map((s) => [s.y, s.h]), blocks.map((b) => [b.y, b.h]), '每一列剛好出現一次、整列不切開、順序不變');
  ok(pages.every((p) => p.every((s) => s.dy >= 0 && s.dy + s.h <= 500.01)), '沒有超出頁面');
  ok(pages.every((p) => p.every((s, i) => !i || s.dy >= p[i - 1].dy + p[i - 1].h - 0.01)), '同一頁的切片不重疊');
  ok(pages.slice(1).every((p) => p[0].y === 0 && p[0].h === 40 && p[0].dy === 0 && p[1].dy === 40), '跨頁的每一頁開頭都重印表頭');
}
{
  // 下一張表的第一塊（已含表頭）換頁時不重印別張表的表頭；區塊之間的間距保留，換頁就不留
  const pages = paginate([{ y: 0, h: 300 }, { y: 320, h: 300 }, { y: 640, h: 100 }], 500);
  eq(pages, [[{ y: 0, h: 300, dy: 0 }], [{ y: 320, h: 300, dy: 0 }, { y: 640, h: 100, dy: 320 }]], '放不下整塊換頁；同頁間距照版面');
}
{
  const tall = [{ y: 0, h: 70 }, { y: 70, h: 2600, head: HEAD }, { y: 2670, h: 30, head: HEAD }];
  const pages = paginate(tall, 500);
  const got = pages.flat().filter((s) => s.y >= 70 && s.y < 2670).reduce((a, s) => a + s.h, 0);
  ok(pages.length >= 6 && pages.length < 10 && got === 2600, '單列超過一頁：切成數頁、內容完整、不會卡死', { n: pages.length, got });
  ok(pages.every((p) => p.every((s) => s.h > 0 && s.dy + s.h <= 500.01)), '超長列的切片都在頁面內');
}
{
  // 超長列切在兩行字中間
  const lines = Array.from({ length: 60 }, (_, i) => [i * 20 + 5, i * 20 + 18]);
  const pages = paginate([{ y: 0, h: 1200, lines }], 500);
  ok(pages.flat().every((s) => lines.every(([t, b]) => !(t < s.y + s.h && b > s.y + s.h))), '超長列不把一行字切兩半', pages.flat());
}
{
  const pages = paginate([{ y: 0, h: 900, head: { y: 0, h: 800 } }], 500);
  ok(pages.length === 2, '表頭高過頁面：不重印表頭，也不卡死', pages);
  eq(paginate([], 500), [[]], '沒有內容＝一頁空白');
}

// ── 分頁區塊：小計跟最後一張單、合計跟小計綁在一起 ──
{
  // 抬頭、兩張表（3 張單＋小計、1 張單＋小計）、合計、附註
  const parts = [{ y: 0, h: 50 },
    { head: { y: 60, h: 40 }, rows: [{ y: 100, h: 30 }, { y: 130, h: 30 }, { y: 160, h: 30 }, { y: 190, h: 20 }] },
    { head: { y: 230, h: 40 }, rows: [{ y: 270, h: 30 }, { y: 300, h: 20 }] },
    { y: 340, h: 25 }, { y: 370, h: 20 }];
  eq(toBlocks(parts), [{ y: 0, h: 50 }, { y: 60, h: 70 }, { y: 130, h: 30, head: { y: 60, h: 40 } }, { y: 160, h: 50, head: { y: 60, h: 40 } }, { y: 230, h: 160 }], '第一列連表頭、小計併最後一張、合計與附註併最後一塊');
  const pages = paginate(toBlocks(parts), 330);   // 合計若單獨放會掉到第 2 頁：要連小計、最後一張單一起過去
  eq(pages[1], [{ y: 230, h: 160, dy: 0 }], '合計不會單獨在下一頁', pages);
}

// ── 分享判斷 ──
const file = { name: 'a.pdf' };
eq(canShareFile({ share() {}, canShare: (d) => d.files[0] === file }, file), true, '有 share 且 canShare(files) 為真');
eq(canShareFile({ share() {}, canShare: () => false }, file), false, 'canShare 為假');
eq(canShareFile({ share() {} }, file), false, '沒有 canShare');
eq(canShareFile({ canShare: () => true }, file), false, '沒有 share');
eq(canShareFile({ share() {}, canShare: () => { throw new Error('x'); } }, file), false, 'canShare 丟錯');
eq(canShareFile({ share() {}, canShare: () => true }, null), false, '建不出 File');
eq([isLineInApp('Mozilla/5.0 (iPhone) Safari Line/14.1.0'), isLineInApp('Mozilla/5.0 (iPhone) Safari/604.1'), isLineInApp('')], [true, false, false], 'LINE 內建瀏覽器判斷');

// ── 電腦照舊列印；手機不叫 window.print ──
for (const [name, coarse] of [['電腦', false], ['手機', true]]) {
  let printed = 0;
  globalThis.window = { print: () => { printed++; }, matchMedia: (q) => ({ matches: coarse && q === '(pointer: coarse)' }), addEventListener() {}, removeEventListener() {} };
  globalThis.document = { createElement: () => ({ remove() {}, setAttribute() {}, style: {}, attachShadow: () => { throw new Error('測試環境沒有版面'); } }), getElementById: () => null, body: { appendChild() {}, classList: { add() {}, remove() {} } } };
  const toasts = [], labels = [];
  const btn = { disabled: false, set textContent(v) { labels.push(v); } };
  const realError = console.error;
  if (coarse) console.error = () => {};   // 預期中的產檔失敗，不洗版
  eq(touchDevice(), coarse, `${name}：touchDevice`);
  const shown = exportList({ ui: { toast: (m) => toasts.push(m) } }, { ready: () => true, shown: () => [1] }, () => '<p>x</p>', { btn, name: 'x.pdf' });
  eq(shown, [1], `${name}：回傳匯出的那批`);
  if (coarse) {
    eq([btn.disabled, labels], [true, ['產生中…']], '手機：按鈕鎖住顯示「產生中…」');
    await new Promise((r) => setTimeout(r, 300));
    console.error = realError;
    eq(printed, 0, '手機：不叫 window.print');
    eq([btn.disabled, labels[labels.length - 1], toasts], [false, '匯出 PDF', ['PDF 產生失敗，請重新整理後再試一次']], '手機產檔失敗：按鈕恢復、明確提示');
  } else {
    eq([printed, toasts, labels], [1, [], []], '電腦：叫 window.print 一次，按鈕不動');
  }
  delete globalThis.window; delete globalThis.document;
}

globalThis.window = { navigator: { standalone: true }, matchMedia: () => ({ matches: false }) };
eq(touchDevice(), true, 'iPad 接鍵盤、從主畫面 App 開：一樣產生檔案');
globalThis.window = { navigator: { standalone: false }, matchMedia: () => ({ matches: false }) };
eq(touchDevice(), false, 'standalone 是 false 的電腦：照舊列印');
delete globalThis.window;

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
