/**
 * modules/pnl/views/entry-lib.js — 填數字共用的小函式：金額檢查、分攤提示、沿用內容、附件檢查與壓縮、附件 id 解析。
 */
'use strict';

export const PHOTO_MAX_DIM = 1600;
export const PHOTO_QUALITY = 0.82;
/** 代轉層與執行器整個 JSON body 上限 4MB → base64 長度上限 3,900,000 字元（約 2.9MB 檔案） */
export const ATTACH_MAX_BASE64 = 3900000;

export function fmtInt(n) {
  if (typeof n !== 'number' || !isFinite(n)) return '—';
  const r = Math.round(n);
  return (r < 0 ? '−' : '') + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 「沿用」送出的 addEntry 內容：帶 reuse:true、畫面上的月份與合計（後端比對，不符就不寫）；後端照上次輸入的原本各筆重填（金額以後端為準），同單位、同月份、同科目已有明細就不再寫 */
export function prefillEntry(store, month, acc, p) {
  return { store_id: store, month, acc_id: acc, amount: p.amount, split_months: p.split_months, note: '沿用 ' + p.month, attach_url: '', reuse: true, reuse_month: p.month, reuse_total: p.amount, reuse_split: p.split_months };
}

/** 「沿用」被後端擋下時的提示（畫面會同時換成最新的數字）；沒有被擋回空字串 */
export function prefillBlocked(data) {
  const s = data && data.skipped;
  if (!s) return '';
  if (s === 'ALREADY_EXISTS') return '這一格剛有人填過，沒有重複算';
  return s === 'NO_PREFILL' ? '上次填的數字已經不在了，請自己填' : '上次填的數字剛改過，請看過再按一次';
}

/** 這個科目已有薪資自動帶入（後端 payroll_fed）時，新增表單上方的提醒；沒有回空字串 */
export function payrollFedHint(accId, payrollFed) {
  return (payrollFed || []).indexOf(accId) === -1 ? '' : '薪酬計算已經帶入。你再填一筆，就改用你填的數字，不會相加。';
}

/** 「新增一筆」成功的提示：後端有作廢薪資帶入那筆（superseded）時說清楚 */
export function addResultToast(data) {
  return data && Array.isArray(data.superseded) && data.superseded.length ? '已存，原本帶入的薪資改用你填的' : '已存';
}

/** 新增表單驗證；回 {ok, error?, amount, split_months} */
export function validateAdd(amountStr, splitStr) {
  const amount = parseFloat(amountStr);
  const split = parseInt(splitStr, 10);
  if (!isFinite(amount) || amount < 0) return { ok: false, error: '請輸入金額' };
  if (!Number.isInteger(split) || split < 1) return { ok: false, error: '幾個月要填 1 以上的整數' };
  return { ok: true, amount, split_months: split };
}

/** 分攤月數 > 1 時的提示；否則空字串 */
export function splitHint(amountStr, splitStr) {
  const amount = parseFloat(amountStr);
  const months = parseInt(splitStr, 10);
  return isFinite(amount) && amount >= 0 && Number.isInteger(months) && months > 1 ? '這個月算 ' + fmtInt(amount / months) : '';
}

/** 縮到長邊 max 以內（不放大）；回 {w,h} */
export function fitSize(w, h, max) {
  const scale = Math.min(1, (max || PHOTO_MAX_DIM) / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/**
 * 選檔檢查：回 {kind:'image'|'pdf'} 或 {error}
 * HEIC／HEIF 擋下（後端也擋）；圖片前端壓縮成 JPEG；PDF 照傳（base64 超過上限 由 checkBase64 擋）
 */
export function classifyFile(file) {
  const name = String((file && file.name) || '').toLowerCase();
  const type = String((file && file.type) || '').toLowerCase();
  if (/heic|heif/.test(type) || /\.(heic|heif)$/.test(name)) return { error: 'HEIC 格式請先轉成 JPEG／PNG 再上傳' };
  if (type === 'application/pdf' || /\.pdf$/.test(name)) return { kind: 'pdf' };
  if (/^image\//.test(type) || /\.(jpe?g|png|webp)$/.test(name)) return { kind: 'image' };
  return { error: '只能上傳圖片（JPEG／PNG／WebP）或 PDF' };
}

export function checkBase64(b64) {
  return typeof b64 === 'string' && b64.length > 0 && b64.length <= ATTACH_MAX_BASE64 ? null : '檔案太大（上限約 2.9MB），請縮小或分開上傳';
}

/** 附件網址 → getAttachment 的 file_id：本機 pnlfile:… 整串；舊的 drive 網址取檔案 ID；其他回 null */
export function attachFileId(url) {
  const u = String(url || '');
  if (/^pnlfile:\S+$/.test(u)) return u;
  const m = /^https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)\/\S*$/.exec(u);
  return m ? m[1] : null;
}

/** getAttachment 回的 mime → 顯示方式 */
export function attachKind(mime) {
  if (/^image\/(jpeg|png|webp)$/.test(mime)) return 'image';
  return mime === 'application/pdf' ? 'pdf' : 'none';
}

/** base64 → Blob URL（瀏覽器環境） */
export function base64ToObjectUrl(base64, mime) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

/** 圖檔 → 長邊 1600px 的 JPEG base64（無前綴）；解不開（多半是 HEIC）丟帶 friendly 的錯 */
export function compressImageToJpeg(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const s = fitSize(img.naturalWidth, img.naturalHeight, PHOTO_MAX_DIM);
        const canvas = document.createElement('canvas');
        canvas.width = s.w; canvas.height = s.h;
        canvas.getContext('2d').drawImage(img, 0, 0, s.w, s.h);
        const dataUrl = canvas.toDataURL('image/jpeg', PHOTO_QUALITY);
        URL.revokeObjectURL(url);
        resolve(dataUrl.split(',')[1]);
      } catch (e) { URL.revokeObjectURL(url); reject(e); }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      const e = new Error('圖片格式無法讀取（可能是 HEIC），請改用 JPEG／PNG');
      e.friendly = true;
      reject(e);
    };
    img.src = url;
  });
}

/** 檔案 → 要送的 {mime, base64}（圖片壓縮、PDF 直接讀）；失敗丟帶 friendly 的錯 */
export async function prepareUpload(file) {
  const c = classifyFile(file);
  if (c.error) { const e = new Error(c.error); e.friendly = true; throw e; }
  let base64, mime;
  if (c.kind === 'image') { base64 = await compressImageToJpeg(file); mime = 'image/jpeg'; } else {
    const buf = new Uint8Array(await file.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    base64 = btoa(s); mime = 'application/pdf';
  }
  const bad = checkBase64(base64);
  if (bad) { const e = new Error(bad); e.friendly = true; throw e; }
  return { mime, base64 };
}
