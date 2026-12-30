/**
 * modules/approvals/heic-worker.js — HEIC／HEIF → ImageBitmap（只給 photo.js 用）
 * 放在 worker：解碼時畫面不卡；一張一個 worker，用完關掉，手機記憶體整塊還回去。
 * shortcut: libheif 不做色彩描述檔轉換，iPhone 的 Display P3 照片顏色會略淡；收據看得清楚即可，要顏色準才需要處理 ICC。
 */
import factory from './vendor/libheif-bundle.mjs';

// libheif 遇到沒傳完的檔不會報錯，缺的區塊解成整片綠色 → 先看 mdat（影像資料）宣告的長度有沒有超過檔案
// shortcut: 只抓「檔案被截斷」；長度完整但中間內容損毀的照樣解得出花掉的圖（送出前有縮圖可看）
function cutShort(buf) {
  const v = new DataView(buf);
  for (let at = 0; at + 8 <= v.byteLength;) {
    let size = v.getUint32(at);
    if (size === 1 && at + 16 <= v.byteLength) size = Number(v.getBigUint64(at + 8));
    if (size < 8) return false;   // 0＝一路到檔尾
    if (v.getUint32(at + 4) === 0x6d646174 && at + size > v.byteLength) return true;
    at += size;
  }
  return false;
}

self.onmessage = async ({ data: { file, maxEdge } }) => {
  try {
    const buf = await file.arrayBuffer();
    if (cutShort(buf)) throw new Error('truncated');
    const libheif = await factory();
    const images = new libheif.HeifDecoder().decode(new Uint8Array(buf));
    const image = images.find((x) => x.is_primary()) || images[0];
    if (!image) throw new Error('no image');
    const pixels = new ImageData(image.get_width(), image.get_height());
    await new Promise((resolve, reject) => image.display(pixels, (out) => (out ? resolve() : reject(new Error('decode failed')))));
    const s = Math.min(1, maxEdge / Math.max(pixels.width, pixels.height));
    const bmp = await createImageBitmap(pixels, {
      resizeWidth: Math.max(1, Math.round(pixels.width * s)),
      resizeHeight: Math.max(1, Math.round(pixels.height * s)),
      resizeQuality: 'high'
    });
    self.postMessage({ bmp }, [bmp]);
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
