# 第三方函式庫

## xlsx.full.min.js

SheetJS Community Edition 0.20.3（`xlsx.full.min.js`，含 codepage 表），與損益舊網站 `gas/xlsxLib.html` 內嵌的是同一份（只去掉 HTML 包裝）。
來源：<https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js>
授權：Apache License 2.0（檔頭版權聲明保留）。0.20.3 已修 CVE-2023-30533（prototype pollution）、CVE-2024-22363（ReDoS）。

只在「匯入」頁選檔時由 `lib/load-xlsx.js` 載入；用來**讀**使用者自己選的 POS／薪資匯出檔（`XLSX.read`、`utils.sheet_to_json`），檔案只在瀏覽器解析，不上傳原檔。
升級時：直接換檔、改上面版本號，跑 `node test/pnl-import.test.mjs` 與 e2e t22 pnl import。

## xlsx-js-style.min.js

xlsx-js-style 1.2.0（SheetJS 0.18.5 的相容 fork，加了儲存格樣式：底色、字型、框線、對齊、數字格式）。約 0.4 MB。
來源：<https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.min.js>（npm `xlsx-js-style@1.2.0`，2022-04-05 發布；內容與套件相同，只在檔頭加來源說明、去掉最後一行 sourceMappingURL）
授權：Apache License 2.0（`xlsx-js-style.LICENSE.txt`）。

**只用來「寫」損益 Excel**（設定頁「匯出 Excel」、比較走勢頁「下載損益表 Excel」），按下載才由 `lib/load-xlsx-style.js` 載入；**不用來讀使用者選的檔**（它底層是 SheetJS 0.18.5，沒有 0.20.3 修掉的 CVE-2023-30533／CVE-2024-22363，所以匯入頁仍用上面的 `xlsx.full.min.js`）。
兩個函式庫都叫 `XLSX`：`load-xlsx-style.js` 載入後會把 `window.XLSX` 還原成原本的，不會蓋掉匯入頁用的那一份。
凍結窗格、A4 列印設定、重複列印表頭它不支援，由 `views/export-xlsx-lib.js` 的 `workbookBytes` 寫完後在 xlsx（zip）裡補。
選它不選 ExcelJS 4.4.0 的理由：API 與 SheetJS 幾乎一樣（匯出程式只加 `s:` 樣式欄位）、檔案不到一半（0.4 MB 對 0.9 MB）、同步寫檔；ExcelJS 是全新 API＋非同步，整個匯出流程與 PR #174 的測試都得重寫。
升級時：直接換檔、改版本號，跑 `node test/pnl-export-xlsx.test.mjs`。
