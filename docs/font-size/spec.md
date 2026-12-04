# 字體大小設定：管理系統端（2026-12-04）

主管（Eason）2026-12-04 開工確認：1A 2A 3A 4A 5A 6B 7A，做法 A（每個寫死的字級改成「原本 px × 倍率」）。
確認頁與完工預覽：`~/加盟名單平台/_brain_out/fontsize-1204/kickoff.html`（Artifact https://claude.ai/artifact/DmGMUNabkNLC87DSyehsF3）。營運系統端（排班管理、考勤管理、門市營運）在 mala-store-ops 另一條分支，這份只講管理系統端。

## 約定（兩邊共用）
- 代號 `fz`＝1 標準／2 大／3 特大；CSS 倍率 `--fz`＝1／1.15／1.3；密集表格 `--fz-tbl`＝標準 1、大 1.15、特大 1.15（第 6 題 B：表格最多到「大」）。
- 嵌入頁網址帶 `fz=<1|2|3>`（各模組 `uiParam()`，跟 `ui=new` 同一處，標準也帶 `fz=1`）；已開著的嵌入頁收 `postMessage({type:'dzy-fz', fz})`，targetOrigin 用嵌入頁自己的網域。
- 存放：帳號（`user_prefs` 的 `font_size`）＋ 本機快取（`dzy.fz`＝這台上次用的值；`dzy.u.<id>.fz`＝各帳號自己的；`dzy.u.<id>.fz_dirty`＝上次沒存進帳號）。沒值＝1。列印一律 1。

## 做法
- `platform/css/tokens.css`：七級字級 `--fs-*` 改成 `calc(原本px * var(--fz))`；`:root[data-fz="2"|"3"]` 設 `--fz`；`@media print` 設回 1。標準段 `--fz:1`，算出來跟改之前同一個像素值。
- 其餘寫死 px 的字級（components／ui-new／helper 樣式檔、各功能 JS 裡的樣式字串、損益圖表的 SVG 文字）一律 `calc(原本px * var(--fz))`；`.table`（框內左右滑的密集表格）用 `--fz-tbl`。行高寫死 px 的也一起乘。em／% 本來就跟著上一層，不動。
- `platform/font-size.js`：代號清洗（非法值當 1）、`<html data-fz>`、本機快取、換人（各帳號各自的快取，沒有＝標準）、試跑模式不寫快取、dirty、訂閱、`fzParam()`／`fzMessage()`／`bindFrameFz()`（嵌入模組用）。`index.html` 開頭有一小段行內程式，畫面出來前先套 `dzy.fz`（登入頁也用）。
- `platform/shell.js`：登入後 `fontSize.loadFor(uid)` 換成該帳號自己的快取、`myPrefsGet` 背景讀（有 `font_size` 才以後端為準；舊後端沒有這個鍵＝不動）；點了立刻換、背景 `myPrefsSave {font_size}`（連點依序存、換人不替別人存、失敗標 dirty 下次補存）。三處 UI：我的資料 → 設定最上面一張卡（`ctx.fontSize`）、電腦左下帳號區「字體」鈕＋小視窗、手機「我」分頁帳號區最上面一列。新元件都標 `data-fz-ui`（改前改後截圖比對時整個拿掉）。
- 後端 `apps-script/platform/Prefs.gs`（minikit 的 `apps/dzy-platform/gas/Prefs.gs` 同一份）：`myPrefsGet` 多回 `font_size`（沒設過 `null`）；`myPrefsSave` 的 `alerts_off`、`font_size` 各自獨立，只帶哪個就只改哪個、另一個原樣保留；兩個都沒帶＝格式錯（跟改動前一樣）；`font_size` 只收 1／2／3。沒有新 action、沒有改權限。
- 7 個嵌入點（營運系統 ×3、佈告欄、貨單、薪酬、調撥）：`uiParam()` 多帶 `&fz=`；`bindFrameFz(frame, origin)` 在切換字體時 postMessage（含切走保留 30 分鐘的，因為保留中的模組沒卸載、訂閱還在）；載入期間又換了大小，載入完成補送一次。

## 部署順序（大腦安排）
1. 先 minikit（後端多收 `font_size`；舊前端不受影響）→ 重啟平台後端；2. 再 dzy 前端（GitHub Pages 合併即上）；3. 營運系統端（乙）。前端先上也行：舊後端會拒絕存檔（畫面照換、標 dirty、下次補存），不會壞。

## 測試與驗收工具
- `test/font-size.test.mjs`（預設＝1、非法值當 1、存取／換人／試跑／dirty、網址帶 fz=、postMessage、tokens 倍率與列印、掃描 0）；`test/alert-prefs.mock.test.mjs` 第 10 節（後端 font_size）；minikit `test/runner/dzy-platform-prefs.test.js`。
- `node tools/fz-scan.mjs`：掃出剩下寫死、不會跟著變的字級，要 0（`@media print` 內的另列、不算漏）。
- `test/e2e/e2e_t29_font_size.py`（埠 9318）：三處 UI、立刻生效、存帳號、換瀏覽器、換人、試跑、存檔失敗、嵌入 iframe 通知、列印、抽 20 個字量大小、手機 390／375 三段不橫捲。
- `test/e2e/fz_shots.py`＋`fz_compare.py`：改前（origin/main 工作樹）改後截圖逐像素比對、整頁左右捲量測。
