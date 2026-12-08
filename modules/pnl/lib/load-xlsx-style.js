/**
 * modules/pnl/lib/load-xlsx-style.js — 按「下載 Excel」時才載入 xlsx-js-style（0.4 MB；能寫儲存格樣式，只用來「寫」損益 Excel，不用來讀檔）。
 * 檔案在 modules/pnl/vendor/xlsx-js-style.min.js（來源、版本、授權見 vendor/README.md）；載入失敗回 Error('XLSX_MISSING')。
 * 它和匯入頁用的 SheetJS 0.20.3 全域都叫 window.XLSX：載入後把 window.XLSX 還原成載入前的那一份，匯入頁不會誤用到這個舊底層。
 */
'use strict';

let pending = null;
let lib = null;

export function loadXlsxStyle() {
  if (lib) return Promise.resolve(lib);
  if (pending) return pending;
  pending = new Promise((resolve, reject) => {
    const prev = window.XLSX;
    const s = document.createElement('script');
    s.src = new URL('../vendor/xlsx-js-style.min.js', import.meta.url).href;
    s.async = true;
    s.onload = () => {
      const got = window.XLSX;
      try { window.XLSX = prev; } catch (e) { /* 還原不了就算了 */ }
      if (got && got !== prev && got.write && got.utils && got.style_version) { lib = got; resolve(got); } else reject(new Error('XLSX_MISSING'));
    };
    s.onerror = () => reject(new Error('XLSX_MISSING'));
    document.head.appendChild(s);
  }).catch((e) => { pending = null; throw e; });
  return pending;
}
