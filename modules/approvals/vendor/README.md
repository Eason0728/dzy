# 第三方函式庫

## pdfjs/

pdf.js 6.5.438（npm `pdfjs-dist@6.5.438`，原檔未改）：`legacy/build/` 的 `pdf.min.mjs`（約 0.54 MB）與 `pdf.worker.min.mjs`（約 1.33 MB），
加 `cmaps/`（沒內嵌中文字型的 PDF 要用，1.6 MB）、`standard_fonts/`（0.8 MB）、`wasm/`（掃描檔的 JBIG2／JPEG2000 影像解碼與色彩轉換，約 0.45 MB）。
後三者只有那份 PDF 用得到才會下載。沒帶 `quickjs`（PDF 內嵌腳本，我們不執行）。
來源：<https://www.npmjs.com/package/pdfjs-dist/v/6.5.438>
授權：Apache License 2.0（`pdfjs/LICENSE.txt`；`cmaps/`、`standard_fonts/`、`wasm/` 各自的授權檔在該資料夾）。
官方支援下限：Chrome／Edge 125、Safari 18（更舊的瀏覽器會顯示「PDF 打不開，請改用拍照或截圖」）。

只在選到檔頭是 `%PDF-` 的檔時由 `../photo.js` 載入。升級時：整個資料夾換掉、改版本號，跑 `python3 test/e2e/e2e_t36_apv_upload.py`。

## libheif-bundle.mjs

libheif 1.23.7 的 WebAssembly 版（npm `libheif-js@1.23.7` 的 `libheif-wasm/libheif-bundle.mjs`，原檔未改；wasm 內嵌在檔內，約 2.0 MB，gzip 約 0.72 MB）。
來源：<https://www.npmjs.com/package/libheif-js/v/1.23.7>
SHA-256：`14edb3c35672a4d535e53ec0335863d83f206fe7ed32ce10fdd73c397ab5fec0`
授權：GNU LGPL v3（`libheif.LICENSE.txt`）。獨立檔案、未修改，可直接換成別的版本。

只在「選到的照片瀏覽器自己解不開、而且檔頭是 HEIC／HEIF」時，由 `../heic-worker.js` 載入（電腦的 Chrome／Edge、Android）。平常上傳不會下載它。
沒有 eval、不向外連線。網站目前沒有設 CSP；日後要加時，這支需要 `'wasm-unsafe-eval'`。
升級時：直接換檔、改版本號與 SHA-256，跑 `python3 test/e2e/e2e_t36_apv_upload.py`。
