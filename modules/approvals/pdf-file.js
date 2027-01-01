/**
 * 手機、平板的「匯出 PDF」：在前端直接做出 PDF 檔，再讓使用者分享或下載（2027-01-01）。
 * 原因：iPhone「加入主畫面」開的網頁 App 裡 window.print() 沒有任何反應、也不丟錯。
 * 做法：把列印版面（listPrintHtml）放進畫面外、固定 A4 內容寬的節點量版面 → 逐行畫字、畫框線到 canvas → JPEG → 組成最小 PDF（每頁一張圖）。
 * 字用裝置本身的中文字型畫，不內嵌字型、不用第三方套件。不用 SVG foreignObject（Safari 會汙染 canvas、匯不出圖）。
 * 由 views/all.js 用到時才 import()（只有手機要用；也不必進 platform 的預載清單）。
 */
'use strict';

// A4 直式、四邊 14mm（同列印版面的 @page）
const MM_PX = 96 / 25.4;
const MM_PT = 72 / 25.4;
const PAGE_PT = [210 * MM_PT, 297 * MM_PT];
const MARGIN_PT = 14 * MM_PT;
const CONTENT_W = 182 * MM_PX;
const CONTENT_H = 269 * MM_PX;
const EDGE = 1;      // 內容四周留 1px，最外圈框線才不會被裁掉一半
const SCALE = 2;     // 約 192dpi
const FONT = '-apple-system, BlinkMacSystemFont, "PingFang TC", "Heiti TC", "Microsoft JhengHei", "Noto Sans TC", "Segoe UI", sans-serif';

// 列印版面在網頁上沿用到的全站基礎樣式（platform/css/base.css）；畫面外節點在 shadow DOM 裡，深色模式與字體大小設定影響不到
const baseCss = `.sheet{width:${CONTENT_W - EDGE * 2}px;font-family:${FONT};text-align:left;background:#fff;-webkit-text-size-adjust:100%;text-size-adjust:100%}
.sheet *{box-sizing:border-box}
.sheet p{margin:0 0 12px}
.sheet p:last-child{margin-bottom:0}
.sheet h1{line-height:1.25}`;

/**
 * 分頁（純函式）。blocks＝由上到下、不可切開的區塊 [{y, h, head?: {y, h}, lines?: [[上, 下]]}]：
 * head＝換頁時要重印的表頭。回傳每頁要畫的切片 [[{y, h, dy}]]（y＝版面上的位置，dy＝頁面上的位置）。
 * 比一整頁還高的區塊只好切開（盡量切在兩行字中間）。
 */
export function paginate(blocks, pageH) {
  const pages = [[]];
  let used = 0, prevBottom = null;
  const newPage = () => { pages.push([]); used = 0; };
  const putHead = (b) => {
    // 表頭高到超過半頁就不重印，內容才放得下去
    if (b.head && b.head.h < pageH / 2) { pages[pages.length - 1].push({ y: b.head.y, h: b.head.h, dy: 0 }); used = b.head.h; }
  };
  blocks.forEach((b) => {
    let gap = used && prevBottom !== null ? Math.max(0, b.y - prevBottom) : 0;
    if (used && used + gap + b.h > pageH) { newPage(); gap = 0; }
    if (!used && b.head && b.head.h + b.h <= pageH) putHead(b);
    let y = b.y, left = b.h;
    while (used + gap + left > pageH + 0.01) {
      const room = pageH - used - gap;
      let cut = room;
      (b.lines || []).forEach(([top, bottom]) => { if (top < y + cut && bottom > y + cut && top - y > room / 2) cut = top - y; });
      pages[pages.length - 1].push({ y, h: cut, dy: used + gap });
      y += cut;
      left -= cut;
      newPage();
      gap = 0;
      putHead(b);
    }
    pages[pages.length - 1].push({ y, h: left, dy: used + gap });
    used += gap + left;
    prevBottom = b.y + b.h;
  });
  return pages;
}

/**
 * 版面上由上到下的東西 → paginate 的區塊（純函式）。parts＝[{y, h} 段落 | {head: {y, h}, rows: [{y, h}]} 表格（最後一列是小計）]。
 * 表格一列一塊、第一列連表頭；小計跟最後一張單綁在一起；最後一張表後面的合計與附註也綁進最後一塊，才不會單獨掉到下一頁。
 */
export function toBlocks(parts) {
  const blocks = [];
  let lastRow = null;
  parts.forEach((p) => {
    if (!p.rows) {
      if (lastRow) lastRow.h = p.y + p.h - lastRow.y;
      else blocks.push({ y: p.y, h: p.h });
      return;
    }
    const ends = p.rows.length > 1 ? p.rows.length - 1 : p.rows.length;
    for (let i = 0; i < ends; i++) {
      const top = i === 0 ? p.head.y : p.rows[i].y;
      const end = i === ends - 1 ? p.rows[p.rows.length - 1] : p.rows[i];
      lastRow = { y: top, h: end.y + end.h - top };
      if (i > 0) lastRow.head = { y: p.head.y, h: p.head.h };
      blocks.push(lastRow);
    }
  });
  return blocks;
}

/** pages＝[{jpeg: Uint8Array, width, height（圖的像素）}] → PDF 檔的位元組。每頁一張 JPEG，放在 14mm 邊界內 */
export function buildPdf(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let size = 0;
  const push = (data) => { const bytes = typeof data === 'string' ? enc.encode(data) : data; chunks.push(bytes); size += bytes.length; };
  const obj = (id, head, stream) => {
    offsets[id] = size;
    push(`${id} 0 obj\n${head}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  const num = (v) => v.toFixed(3);
  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));   // 告訴傳檔程式這是二進位檔
  const first = (i) => 3 + i * 3;   // 每頁三個物件：頁、畫圖指令、圖
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first(i)} 0 R`).join(' ')}] >>`);
  const w = PAGE_PT[0] - MARGIN_PT * 2;
  pages.forEach((p, i) => {
    const id = first(i);
    const h = w * p.height / p.width;
    const draw = enc.encode(`q ${num(w)} 0 0 ${num(h)} ${num(MARGIN_PT)} ${num(PAGE_PT[1] - MARGIN_PT - h)} cm /Im0 Do Q`);
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE_PT[0])} ${num(PAGE_PT[1])}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    obj(id + 1, `<< /Length ${draw.length} >>`, draw);
    obj(id + 2, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
  });
  const xref = size;
  const count = offsets.length;   // 物件編號從 1 起，0 號是固定的空項
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  chunks.forEach((c) => { out.set(c, at); at += c.length; });
  return out;
}

/** 量畫面外的版面：要畫的字（一行一段）、儲存格框、分頁用的區塊。座標都相對於版面左上角 */
function measure(sheet) {
  const base = sheet.getBoundingClientRect();
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height }; };
  const cells = Array.from(sheet.querySelectorAll('th,td'), box);

  const texts = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue;
    if (!value.trim()) continue;
    const css = getComputedStyle(node.parentElement);
    const font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    const color = css.color;
    let run = null, offset = 0;
    for (const ch of value) {
      range.setStart(node, offset);
      offset += ch.length;
      range.setEnd(node, offset);
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
      const r = rects[rects.length - 1];
      if (!r) continue;   // 被收合掉的空白
      const x = r.left - base.left, mid = r.top - base.top + r.height / 2;
      if (run && Math.abs(mid - run.mid) < r.height / 2 && Math.abs(x - run.x - run.w) < 2) {
        run.text += ch;
        run.w = x + r.width - run.x;
      } else {
        run = { text: ch, x, w: r.width, mid, h: r.height, font, color };
        texts.push(run);
      }
    }
  }

  const blocks = toBlocks(Array.from(sheet.children, (el) => (el.tagName === 'TABLE' ? { head: box(el.tHead), rows: Array.from(el.tBodies[0].rows, box) } : box(el))));
  blocks.forEach((b) => { b.lines = texts.filter((t) => t.mid > b.y && t.mid < b.y + b.h).map((t) => [t.mid - t.h / 2, t.mid + t.h / 2]); });
  return { cells, texts, blocks };
}

const jpegOf = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob((blob) => {
    if (!blob) { reject(new Error('canvas toBlob failed')); return; }
    blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
  }, 'image/jpeg', 0.88);
});

/**
 * html＝列印版面、css＝以 .sheet 開頭的版面樣式（views/all.js 的 sheetCss，跟列印共用）→ {bytes, pages}
 */
export async function renderPdf(html, css) {
  await new Promise((r) => setTimeout(r, 30));   // 先讓「產生中…」畫出來
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.setAttribute('data-role', 'apv-pdf-layout');
  host.style.cssText = 'all:initial;position:fixed;left:-10000px;top:0;pointer-events:none';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${baseCss}\n${css}</style><div class="sheet">${html}</div>`;
  document.body.appendChild(host);
  let layout;
  try { layout = measure(root.querySelector('.sheet')); } finally { host.remove(); }

  const pageH = CONTENT_H - EDGE * 2;
  const canvas = document.createElement('canvas');   // 全程只用這一張（iOS 的 canvas 記憶體有上限）
  const out = [];
  try {
    for (const slices of paginate(layout.blocks, pageH)) {
      canvas.width = Math.round(CONTENT_W * SCALE);
      canvas.height = Math.round(CONTENT_H * SCALE);
      const g = canvas.getContext('2d');
      if (!g) throw new Error('no canvas context');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      slices.forEach((s) => {
        g.save();
        g.setTransform(SCALE, 0, 0, SCALE, SCALE * EDGE, SCALE * (EDGE + s.dy - s.y));
        g.beginPath();
        g.rect(-EDGE, s.y - EDGE, CONTENT_W, s.h + EDGE * 2);
        g.clip();
        g.strokeStyle = '#999';
        g.lineWidth = 1;
        layout.cells.forEach((c) => { if (c.y < s.y + s.h && c.y + c.h > s.y) g.strokeRect(c.x, c.y, c.w, c.h); });
        g.textBaseline = 'middle';
        layout.texts.forEach((t) => {
          if (t.mid < s.y || t.mid >= s.y + s.h) return;
          g.font = t.font;
          g.fillStyle = t.color;
          g.fillText(t.text, t.x, t.mid, t.w + 1);   // 最寬只到版面量到的寬度，不會壓到隔壁格
        });
        g.restore();
      });
      out.push({ jpeg: await jpegOf(canvas), width: canvas.width, height: canvas.height });
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
  return { bytes: buildPdf(out), pages: out.length };
}

// ── 分享／下載（判斷同 modules/dorm/views/handover.js；模組之間不互相 import） ──

export function canShareFile(nav, file) {
  if (!nav || !file || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
  try { return !!nav.canShare({ files: [file] }); } catch (e) { return false; }
}

/** LINE 內建瀏覽器多半不能分享也不能存檔，要提醒改用瀏覽器開 */
export function isLineInApp(ua) {
  return / Line\//i.test(String(ua || ''));
}

/**
 * 「PDF 已準備好」面板。分享一定要使用者在這裡再按一次：產完檔已經不算「按下當下」，iOS 會擋。
 * 回傳 {close()}：離開頁面時呼叫，面板與暫存網址一起清掉。
 */
export function showPdfPanel(ctx, pdf, filename) {
  const blob = new Blob([pdf.bytes], { type: 'application/pdf' });
  let file = null;
  try { file = new File([blob], filename, { type: 'application/pdf' }); } catch (e) { file = null; }
  const share = canShareFile(navigator, file);

  const body = document.createElement('div');
  body.setAttribute('data-role', 'apv-pdf-panel');
  const add = (tag, text, attrs) => {
    const node = document.createElement(tag);
    node.textContent = text;
    Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, attrs[k]));
    body.appendChild(node);
    return node;
  };
  add('p', `${filename}（${pdf.pages} 頁）`);
  const button = (text, role, cls) => add('button', text, { type: 'button', class: `btn ${cls} btn-block`, 'data-role': role, style: 'min-height:48px;margin-top:8px' });
  const shareBtn = share ? button('分享／儲存', 'apv-pdf-share', 'btn-primary') : null;
  const dlBtn = button('直接下載', 'apv-pdf-download', share ? 'btn-secondary' : 'btn-primary');
  const hint = add('p', '', { 'data-role': 'apv-pdf-hint', role: 'status' });
  if (isLineInApp(navigator.userAgent)) add('p', '你現在是在 LINE 裡開的頁面，可能無法分享或下載：請點右上角「⋯」→「用瀏覽器開啟」，再匯出一次。', { 'data-role': 'apv-pdf-line' });

  let url = '';
  const revoke = () => { if (url) URL.revokeObjectURL(url); url = ''; };
  let timer = 0;
  dlBtn.addEventListener('click', () => {
    if (!url) url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // 按完就關面板的話，下載的確認框還在用這個網址：晚一點再收
    clearTimeout(timer);
    timer = setTimeout(revoke, 60000);
  });
  if (shareBtn) {
    shareBtn.addEventListener('click', () => {
      const failed = (err) => {
        if (err && err.name === 'AbortError') return;   // 使用者自己關掉分享選單
        hint.textContent = '這台沒辦法用分享傳檔，請按「直接下載」。';
      };
      try { Promise.resolve(navigator.share({ files: [file] })).catch(failed); } catch (err) { failed(err); }
    });
  }

  const dlg = ctx.ui.dialog({ title: 'PDF 已準備好', body, actions: [{ label: '關閉', value: null, variant: 'secondary' }] });
  const close = () => { clearTimeout(timer); revoke(); dlg.close(); };
  window.addEventListener('hashchange', close);
  dlg.then(() => window.removeEventListener('hashchange', close));
  return { close };
}
