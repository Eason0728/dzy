# 送單三種與匯款清單（2026-11-18 開工）

開工確認頁：https://claude.ai/artifact/TiyhSunB8NfWaVAhxvecpz （v2）
Eason 11-18：「2,一樣依照核決權限，會計不簽核只負責出帳作業，最後一關都是財務部主管。4,會計的個人代墊依照核決權限簽核。其他照推薦」→「開工，10B」。

## 確定的規則
- 送單三種：個人代墊 advance、單位請款 unitpay、人事異動 personnel（舊 expense／purchase 只顯示、不能新送）。
- 個人代墊、單位請款：核決權限那一關（原表不動、本人核准照舊）→ 財務部主管 fin_head（總部財務部總監或兼任財務部總監；不比職級）。
  - 第 10 題 B：送件人本人就是財務部主管 → 那一關送出即本人核准。
  - 核決權限那關的核准人同時是財務部主管 → 簽一次兩關都算。
  - 財務部沒有在職主管 → 往上執行長、總經理、董事長；都沒有 → 找不到簽核人。
- 會計不簽核，只負責出帳：通過後 status handling（承辦 fin）＝匯款清單「待出帳」；標記已匯款＝結案 done（照舊推損益）。可取消已匯款（要寫原因），回到待出帳；損益不重推。
- 匯款清單權限 platform.remit（不鎖碼，預設規則 hq/fin/*；正式環境要手動開）。單位會計設定：admin 或財務部主管能改；只能選財務部同仁（主要或兼任）。
- 廠商帳戶：同名（去前後空白、不分大小寫）一筆；送單人只看得到名稱；異動留紀錄。

## 決定紀錄
（綠黃燈寫在這裡）
- 綠：新單種類代碼 advance／unitpay；舊 expense 只剩退回再送（APV_SUBMIT_TYPES 不含 expense）。測試沙盒把 expense 放回可新送，用來測共用的核決權限引擎。
- 綠：財務部主管＝已開通的總部財務部總監，或兼任財務部總監；不比職級（董事長送的單也給財務部主管）。沒有在職主管 → 往上執行長、總經理、董事長。
- 綠：核決權限那關的核准人同時是財務部主管 → 下一關一併完成（路線標 dup，事件「同時是財務部主管，一併核准」）。正式資料：總經理就是兼任財務部總監，所以 10,001～30,000 元只會有一個人簽。
- 綠：單位請款標記已匯款前一定要有啟用中的廠商帳戶；已匯款存當時帳戶快照（之後改帳戶不影響舊紀錄）。
- 綠：單位請款推損益用「希望付款日」的月份（沒有支出日）。取消已匯款不撤損益，再標記也不重推。
- 綠：匯出用 CSV（Excel 直接開，帳號前加零寬字元保留開頭 0），不另外載入 xlsx 套件。
- 綠：會計調出財務部、離職、停用 → 那個單位視同沒設定會計；沒設定會計的單位，待出帳提醒給所有有匯款清單權限的人。
- 綠：選單圖示＝銀行（#1f6f8b），排在財務部門最後。

## 驗收紀錄
- node 單元測試：全部通過，只有 pnl-import（讀 MacBook 路徑）跟主線一樣失敗。新測試 apv-remit 91 項、remit-front 21 項；變異測試拿掉合併簽／承辦擋 → 5 項轉紅。
- 資料帶入（dd）三個種子：失敗清單與主線完全相同（fin_calc、fin_proxy_auth、home_approvals_random、hr2_backend、it_backend 在主線就紅）。
- 正式資料唯讀複本模擬（每個啟用單位 × 4 種金額 × 兩種單）：全部走到待出帳，沒有卡在找不到簽核人。結果含真名，只放在 mini 的 scratchpad，不進 repo。
- 本機瀏覽器點按 30 項全過（假後端＋前端複本，外網全擋）：設定帳戶、標記已匯款、已匯款分頁、明細收據、廠商帳戶、單位會計（主管可改／同仁只看）、首頁提醒、手機送單位請款、375／320 寬零橫向捲動、沒權限看不到選單。

---

# 例行款＋手動新增匯款（2026-12-08 開工，分支 feat/remit-recurring）

開工確認頁：`~/加盟名單平台/_brain_out/remit-recurring/kickoff.html`。主管定案：1＝A＋B 都做；2＝**該單位的會計可以自己設定**（財務部主管、admin 設任何單位；單位會計只能設自己負責的單位；沒設會計的單位只有財務部主管與 admin）；3＝每月產生後不簽核、直接進待出帳；4＝固定金額或每月填金額（待填金額不能標已匯款）；5＝每月 1 號整月排入、依付款日排序；6＝標記已匯款推損益，同單位請款（單位、科目必填）。

## 設計
- **資料不進 apv_forms**：新三張分頁（第一次寫入才建）
  - `apv_recur` 例行款設定：id（RC0001…）、unit、vendor_id、payee（廠商名稱快照）、category、amount_mode（fixed／monthly）、amount、pay_day（1～31）、start_month、end_month（空＝不結束）、desc、active、from_month（產生下限：新增或重新啟用的當月）、建立／修改人時、rev。
  - `apv_remit_extra` 每月那筆＋手動款：id（APV-YYMMDD-NNN）、kind（recur／manual）、recur_id＋month（例行款唯一鍵）、unit、vendor_id、payee、category、amount（空＝待填金額）、pay_date、desc、state（pending／paid／skipped／deleted）、paid_*、bank_json（匯款當下帳戶快照）、note、建立／修改人時、rev。
  - `apv_remit_extra_log` 異動紀錄：at、actor、target（RC… 或單號）、action（recur_add／recur_edit／recur_disable／recur_enable／add／edit／fill／skip／delete／paid／unpaid）、before_json、after_json、note（原因）。
- **每月那筆「讀的時候算、寫的時候落地」**：apvRemitList／apvRemitSummary／apvRecurList（讀取、不上鎖、試跑與 READONLY 也安全）把每筆啟用中的例行款，從 max(開始月, from_month) 到 min(結束月, 當月) 還沒落地的月份算成虛擬列（代號 `RC0001@2026-12`、rev 0）；任何寫入（標記已匯款、填金額、修改、跳過、改例行款、停用）在全域鎖內先把那筆例行款到當月為止的月份寫成實列（唯一鍵 recur_id＋month 已存在就不寫），再做動作。結果：每月 1 號 00:00 起就出現、重開機或重新整理不會多一筆、沒人碰的舊月份也不會不見（最多往回 24 個月）。
- **單號**：落地與手動新增給 `APV-YYMMDD-NNN`，跟表單共用流水號（`apvNextFormId_` 也看 apv_remit_extra），因為損益收單 expensePush 與 mini apv.js 只收這個格式；兩邊不撞號（測試 X8）。
- **權限**（後端每個寫入都擋，不只藏按鈕）：看、標記已匯款、取消已匯款＝platform.remit（照舊）；新增／修改／停用／重新啟用例行款、手動新增、修改／填金額／跳過／刪除單筆＝admin、財務部主管（任何單位）或該單位「有效」的單位會計（apv_accountants 名單內、仍是已開通財務部同仁）；單位會計改單位只能改成自己負責的單位。
- **損益**：同一張 apv_pnl、同一組 claim／mark／stat（mini apv.js 不用改）。推的欄位與單位請款完全相同：form_id、store_id（單位對照表）、spend_month＝付款日的月份、acc_id＝類別對照的「請款-」科目、amount、desc。單位不在損益對照表的照單位請款規則不推。取消已匯款不撤、再標記不重推。
- **畫面**：匯款清單多「＋ 新增匯款」（can_add＝能設定任一單位）、例行／手動標籤、待填金額、填金額／修改／本月跳過（例行）／刪除（手動）；新分頁「例行款」（使用中／已停用、新增、編輯、本月跳過、停用／重新啟用、紀錄）。

## 決定紀錄（2026-12-08 例行款）
- 綠：不另開排程，改成「讀時算虛擬列、寫時在鎖內落地」——比「讀的時候順手寫」安全（讀取不上鎖、READONLY／試跑時讀取不該寫）；看起來的行為跟開工確認頁一樣（1 號就出現、不重複、停機不漏）。
- 綠：小月沒有 31 號 → 排在該月最後一天（2/28、閏年 2/29）。
- 綠：例行款改金額只影響還沒排進來的月份：改之前先把到當月為止的月份落地（用舊值），已排進來的要改就在那筆上改。
- 綠：停用時這個月已排進來的那筆留著（要不付就按「本月跳過」）；重新啟用從當月起排，停用期間的月份不補。新增時開始月份早於當月，不補過去月份（從新增當月起排）。
- 綠：手動款「月份」欄＝付款日的月份；付款日在未來月份的已匯款先不推損益（損益不收未來月份），到那個月才推。
- 綠：已推進損益的那筆（取消已匯款後回到待出帳）不能再改金額／單位／科目／日期，也不能刪或跳過（避免損益與實付對不上）。
- 綠：「每月填金額」那筆，填金額算「修改」，限能設定該單位的人；標記已匯款仍是所有 platform.remit。
- 黃：手動新增的單次款，標已匯款前可刪（要寫原因、資料留著 state deleted）；標了只能「取消已匯款」。例行款那筆不能刪，用「本月跳過」。
- 黃：「同仁本人」當對象**沒做**：平台的同仁資料沒有銀行帳戶欄位（Staff.gs 沒有；個人代墊也只顯示「同仁代墊」），先只支援廠商帳戶。要做得先決定同仁帳戶放哪。
- 黃（要主管知道）：科目沿用單位請款的六類（設備維修、食材臨時採購、雜支、交通、文具耗材、其他），因為損益收單只收「請款-」開頭的科目；房租、水電要記到損益自己的「租金」「水電」科目，需要損益那邊加科目或放寬白名單（紅燈，沒動損益）。目前房租建議選「其他」。

## 驗收紀錄（2026-12-08 例行款）
- node：apv-remit 91／91、remit-front 21／21（分頁清單斷言從三個改四個）、新 apv-remit-recur 136／136、新 remit-recur-front 20／20；全部 107 支 node 測試與 origin/main 同結果（兩邊全綠）。
- 變異測試：拿掉「單位會計只能設自己單位」、「唯一鍵」、「待填金額不能標」、「單筆權限」、「月底」、「未來月份不推」各一，測試分別轉紅 6／8／當掉／6／3／1 項。
- dd 種子（E2E_SEED=20261208）：fin_calc、fin_proxy_auth、home_approvals_random、it_backend、hr2_backend、mgmt_random 失敗清單與 origin/main 逐條相同（3／1／13／6／2／0）。
- 正式資料唯讀副本（sqlite .backup 到 scratchpad）：舊、新後端算出的既有單據列、待出帳、首頁摘要、損益 claim 完全相同（目前正式 apv_forms 2 張、待出帳 0）；在副本記憶體上演練確認頁劇本（3 筆例行款＋手動 1 筆、12 月與 1 月各跑 3 次）15 項全過。結果只放 mini scratchpad，不進 repo。
- 真執行器（minikit gasshim＋SQLite，全新假資料、埠 0）：登入、權限、虛擬列落地、型別、待填金額擋、claim 13 項全過。
- e2e `test/e2e/e2e_remit_recur.py`（真 Approvals.gs 放 node vm 當後端，`remit_gas_bridge.mjs`）：手機 400 與電腦 1280 共 25 項全過、零流出；截圖在 mini scratchpad。

## 上線步驟（例行款；大腦做）
1. 合併 **dzy-minikit PR**（只帶 gas/ 四支 .gs＋SOURCE.sha256＋app.json readActions 加 apvRecurList＋手冊重產）。合併前確認 minikit `apps/dzy-platform/gas/` 其他 18 支與 dzy main 逐字相同。
2. `~/dzy-minikit/kit/bin/update-all.sh --only dzy-platform --dry-run` → 拿掉 `--dry-run`；另開指令確認 `/platform` health 與 8796 `/store/health` 200（照鐵律）。舊前端相容：新後端的 apvRemitList 只多欄位，正式沒有例行款時列與數字完全一樣。
3. 合併 **dzy PR**（前端＝GitHub Pages 發布）；輪詢 `modules/remit/views/recur.js?t=亂數` 回 200 再通知，同仁要等 10 分鐘快取或用無痕。
4. 合併後比對 `~/dzy-minikit/apps/dzy-platform/gas/*.gs` 與 dzy main `apps-script/platform/*.gs` 22 支雜湊相同。
5. 不預先建任何例行款（紅線）；第一筆由財務部主管自己建。小幫手正式題庫要在管理頁手動加兩題（種子已加）。
6. 退回：例行款資料在新分頁，退回後端版本（update-all 自動退回或再部署舊 minikit）舊程式不讀這三張分頁、不影響既有單據；已推進損益的例行／手動款留在損益明細（備註 `[APV-…]`）。
