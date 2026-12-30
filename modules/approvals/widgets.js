/**
 * modules/approvals/widgets.js — 會碰 DOM 的小零件：照片挑選器、圖片補載、大圖、對話框輔助
 */
'use strict';

import { pickAndUpload, fetchPhoto, MAX_PHOTOS, MAX_BYTES } from './photo.js';
import { errText } from './lib.js';

export function domOf(html) {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d;
}

/** 把 root 底下所有 <img data-file> 補上 src（抓不到就留空白）。回 Promise。 */
export async function hydrateImages(root, fetchFn) {
  const imgs = Array.from(root.querySelectorAll('img[data-file]'));
  for (const im of imgs) {
    if (im.getAttribute('src')) continue;
    const d = await fetchPhoto(im.getAttribute('data-file'), fetchFn);
    if (d) im.setAttribute('src', d);
  }
}

/** 點縮圖看大圖 */
export function showBig(ctx, src) {
  if (!src) return;
  const img = document.createElement('img');
  img.src = src;
  img.alt = '照片';
  img.style.cssText = 'max-width:100%;max-height:70vh;display:block;margin:0 auto';
  ctx.ui.dialog({ title: '照片', body: img, actions: [{ label: '關閉', value: null, variant: 'secondary' }] });
}

/**
 * 照片挑選器。initial: [{id, previewUrl?}]（改完再送時帶入舊的）。
 * 回 {el, ids(), busy(), count(), destroy()}；onChange(ids) 在張數變動時呼叫。
 * hint：框裡按鈕旁的一行小字（例「至少 1 張」）；框的外觀（淺底虛線）由 views/submit-style.js 的 .apv-photo 管，只在送單頁底下生效。
 * 不支援拖曳上傳，所以任何文字都不可以寫「拖曳」。
 */
export function createPhotoPicker(ctx, { max = MAX_PHOTOS, initial = [], onChange, label = '拍照／選照片', hint = '', fetchFn } = {}) {
  const items = initial.map((x) => ({ id: x.id, previewUrl: x.previewUrl || '' }));
  let busy = false;
  const wrap = document.createElement('div');
  wrap.className = 'stack apv-photo';
  wrap.setAttribute('data-role', 'photo-picker');
  // 兩個入口分開：主按鈕的 accept 只能是 image/*（混進非圖片類型，部分 Android 的選檔窗會拿掉「拍照」）；
  // PDF 與電腦選檔窗看不到的 HEIC 走第二個。兩邊走同一個 onFiles，張數合併算。
  const rule = max === 1 ? `JPG、PNG、HEIC 或 ${max} 頁 PDF，自動縮小`
    : `可上傳 JPG、PNG、HEIC 照片或 PDF，最多 ${max} 張（PDF 一頁算一張）。不限原始檔案大小，系統會自動縮小（每張約 ${MAX_BYTES / 1024}KB 以內），不用自己壓縮。不收影片。`;
  wrap.innerHTML = `
    <div class="apv-photo-list" data-role="photo-list"></div>
    <div class="apv-photo-bar">
      <button type="button" class="btn btn-secondary" data-act="add">${ctx.fmt.esc(label)}</button>
      <button type="button" class="btn btn-secondary" data-act="add-doc">選 PDF／HEIC 檔</button>
      <span class="apv-photo-count" data-role="photo-count"></span>
      ${hint ? `<span class="apv-photo-hint">${ctx.fmt.esc(hint)}</span>` : ''}
    </div>
    <p class="field-hint" data-role="photo-rule">${rule}</p>
    <input type="file" accept="image/*" multiple hidden data-role="photo-file">
    <input type="file" accept="application/pdf,.pdf,.heic,.heif" multiple hidden data-role="doc-file">`;
  const list = wrap.querySelector('[data-role="photo-list"]');
  const countEl = wrap.querySelector('[data-role="photo-count"]');
  const input = wrap.querySelector('[data-role="photo-file"]');
  const docInput = wrap.querySelector('[data-role="doc-file"]');

  function draw() {
    list.innerHTML = items.map((it, i) => `
      <span class="apv-thumb">
        <img ${it.previewUrl ? `src="${ctx.fmt.esc(it.previewUrl)}"` : `data-file="${ctx.fmt.esc(it.id)}"`} alt="照片 ${i + 1}" data-big="1">
        <button type="button" class="btn btn-danger" data-remove="${i}" aria-label="移除第 ${i + 1} 張">移除</button>
      </span>`).join('');
    countEl.textContent = busy ? '處理中…' : `${items.length}/${max} 張`;
    hydrateImages(list, fetchFn);
  }
  const changed = () => { if (typeof onChange === 'function') onChange(items.map((x) => x.id)); };

  async function onFiles(e) {
    const from = e.target;
    const files = Array.from(from.files || []);
    from.value = '';
    if (!files.length) return;
    if (items.length >= max) { ctx.ui.toast(`最多 ${max} 張`, 'warn'); return; }
    busy = true;
    draw();
    const onConvert = () => { countEl.textContent = '轉檔中…'; };
    let over = false;
    for (const f of files) {
      if (items.length >= max) { over = true; break; }
      let r;
      try { r = await pickAndUpload(f, { fetchFn, onConvert, room: max - items.length }); } catch (e) { r = { ok: false, error: e.apvError || 'file_invalid', data: e.apvData }; }
      if (!r.ok) { ctx.ui.toast(r.error === 'forbidden' ? '這個帳號不能上傳收據：要用 DZY 開頭的同仁帳號登入' : errText(r), 'danger'); continue; }
      items.push(...r.items.map((x) => ({ id: x.id, previewUrl: x.previewUrl })));
      draw();
    }
    if (over) ctx.ui.toast(`最多 ${max} 張，多的沒收`, 'warn');
    busy = false;
    draw();
    changed();
  }
  function onClick(e) {
    const rm = e.target && e.target.closest ? e.target.closest('[data-remove]') : null;
    if (rm) { items.splice(Number(rm.getAttribute('data-remove')), 1); draw(); changed(); return; }
    const big = e.target && e.target.closest ? e.target.closest('img[data-big]') : null;
    if (big) { showBig(ctx, big.getAttribute('src')); return; }
    const add = e.target && e.target.closest ? e.target.closest('[data-act="add"], [data-act="add-doc"]') : null;
    if (add) {
      if (busy) return;
      if (items.length >= max) { ctx.ui.toast(`最多 ${max} 張`, 'warn'); return; }
      (add.getAttribute('data-act') === 'add' ? input : docInput).click();
    }
  }
  input.addEventListener('change', onFiles);
  docInput.addEventListener('change', onFiles);
  wrap.addEventListener('click', onClick);
  draw();
  return {
    el: wrap,
    ids: () => items.map((x) => x.id),
    busy: () => busy,
    count: () => items.length,
    destroy() { input.removeEventListener('change', onFiles); docInput.removeEventListener('change', onFiles); wrap.removeEventListener('click', onClick); }
  };
}
