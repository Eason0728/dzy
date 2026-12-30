# 第三方函式庫

## libheif-bundle.mjs

libheif 1.23.7 的 WebAssembly 版（npm `libheif-js@1.23.7` 的 `libheif-wasm/libheif-bundle.mjs`，原檔未改；wasm 內嵌在檔內，約 2.0 MB，gzip 約 0.72 MB）。
來源：<https://www.npmjs.com/package/libheif-js/v/1.23.7>
SHA-256：`14edb3c35672a4d535e53ec0335863d83f206fe7ed32ce10fdd73c397ab5fec0`
授權：GNU LGPL v3（`libheif.LICENSE.txt`）。獨立檔案、未修改，可直接換成別的版本。

只在「選到的照片瀏覽器自己解不開、而且檔頭是 HEIC／HEIF」時，由 `../heic-worker.js` 載入（電腦的 Chrome／Edge、Android）。平常上傳不會下載它。
沒有 eval、不向外連線。網站目前沒有設 CSP；日後要加時，這支需要 `'wasm-unsafe-eval'`。
升級時：直接換檔、改版本號與 SHA-256，跑 `python3 test/e2e/e2e_t36_apv_upload.py`。
