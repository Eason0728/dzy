# 工程部門第二～四批（報修派工＋廠商、加盟店費用與對帳單、設備與保養）規格 v1.0（2026-12-26）

依據：方案頁 `eng-needs-survey/Plan.html`（報修 152–160、加盟店費用 162–172、設備 174–179、廠商 181–186、文件圖面連到報修 191、既有系統對照 196–211、誰看得到 213–227、做的順序 229–239、工程主管 12/24 確認 242–261）、問卷 `Questions.js`（報修 28–34、費用 35–43、設備 50–54、廠商 55–58、費用統計 59–62）、`PlanQs.js` 15–23、第一批交辦 `handoff-mini-batch1.md`（第 1、5、6、11 節照用）、第一批規格 `docs/eng/spec.md`（以下稱「一批規格」）與程式。
**本文件公開：例子全是假資料**（示範竹北店、示範水電行、0900-000-00x 這類）。名詞同一批規格：工＝`platform.eng-edit`、營＝`platform.eng-ops`、財＝`platform.eng-fin`、管＝role admin（perms `*`）。
標「〔設計補充〕」＝需求資料沒寫、本規格自己補的；矛盾或有洞的在第 11 節「疑點」。

---

## 1. 已定／不做／等主管定

### 1.1 已定（照做，不再問）

| # | 題目 | 決定 | 出處 |
|---|---|---|---|
| D1 | 權限 | 四個功能只給工，沿用 `platform.eng-edit`；**不新增權限碼**。營、財對四個功能完全看不到、打不到：後端每支新 action 先過 `engEnter_(token,'edit')`（營、財＝forbidden），前端 manifest 只認工 | 大腦 |
| D2 | 先只有管看得到 | 每一批各自一個開關：`eng_settings` 的 `live_repair`／`live_fee`／`live_equip`。開關沒開＝只有管用得到（後端擋，見 3.0）；管試過、清測試資料、按該功能的「開始正式使用」後，工程部同仁才用得到。**不影響第一批**（第一批的 `live`、`ENG_PURGE_TABLES` 一個字都不動）。前端怎麼藏卡片見 6.1 與疑點 Q1 | 大腦；`Eng.gs:197,1787-1866` |
| D3 | 對帳單 | 系統只產生、給工確認、提供列印／存 PDF／下載 CSV，**不傳給加盟主**。每月 1 日自動產生上個月草稿＋「產生上月對帳單」按鈕（兩者都有）；首頁提醒 5 號前確認；確認後鎖定，要改只能作廢重開並留紀錄；付款未付／已付（付款日、備註）由工手動登錄 | 大腦；方案 168–169、252 |
| D4 | 金額 | 系統不內建任何價格；單價表在畫面維護（品項、單位、單價、生效日；改價不回溯）。每筆費用都要上傳加盟主簽回的報價單，沒上傳不能列入對帳單（後端擋，比照變更單 `not_signed`）。整數新台幣、後端算、前端不算 | 大腦；方案 166–167、251 |
| D5 | 報修 | 門市照舊 LINE 報修，工登入建單（門市端不開入口）。至少一張照片；五站：待處理→已派廠商→廠商處理中→完工待確認→結案；每站記日期、時間與操作人；可補處理紀錄（文字＋照片）；可退回上一站要寫原因；結案後只能加備註；派工必選廠商；店＝平台門市或「尚未對應門市的新店工程專案」 | 大腦；方案 154–158、249 |
| D6 | 廠商 | 資料卡（名稱、聯絡人、電話、專長類別、備註、停用）＋歷次報價（可附檔）＋自動統計派工次數、平均完工天數。停用的不能再被選，舊單照樣顯示。變更單廠商欄改成「可挑也可手打」排在第二批最後、可不做。**2026-12-26 已做（2E，只改前端）**：變更單（開單與修改）的「哪個廠商」仍是 ≤40 字的文字欄（後端 `Eng.gs` 不動、資料格式不變、不存 `vendor_id`），文字框旁多一顆「從廠商名單挑」，點了展開使用中廠商的名稱格，挑一家就把名稱（超過 40 字截到 40 字）填進文字框，還可以再手改；只有「工程部＋報修派工已正式使用（engExtMe `features.repair.live`）＋廠商名單讀得到且至少一家使用中」才出現，其餘（試用期、未初始化、讀取失敗、名單空）表單與以前一字不差、不顯示錯誤；營運部看不到廠商欄、財務部只看得到廠商文字，兩者都進不了這張表單，畫面不變 | 大腦；方案 184 |
| D7 | 設備 | 每店清冊（類別、品項、廠牌型號、裝設日、保養週期、下次保養日、負責廠商選填、備註、照片）；到期前 N 天（預設 14，可改）與逾期上首頁；登錄保養自動算下一次；報修單可選填連到設備，設備卡看得到報修與保養歷史；先消防、濾水兩類，類別可擴充 | 大腦；方案 177 |
| D8 | 檔案 | 一律走既有檔案庫（`EngFiles.gs`＋kit `eng-files.js` 的 `eng-file-put`／`eng-file-get`），不另建儲存 | 大腦；一批規格 H |
| D9 | 資料表 | 新表一律 `eng_` 開頭（03:40 試算表備份以 `eng_*` 整批排除）；表數能少就少 → 共 **7 張** | 大腦；一批規格 I |
| D10 | 公開 repo | 真名、真電話、真廠商名、真價格不進程式與測試 | 一批交辦 §11 |

### 1.2 不做

| 項目 | 理由／去哪 |
|---|---|
| 出差與請假 | 已有排班、考勤、費用請款（方案 204–205） |
| 舊「工程待辦 App」資料搬移、連它的資料庫 | 工程主管確認不搬（方案 255） |
| 加盟主股東、資金、貸款、租金 | 屬加盟部（方案 206） |
| 把圖面傳給外面的師傅 | 大腦定 |
| 系統對外發送（LINE、email、公開連結、把對帳單寄給加盟主） | 大腦定；對帳單由工列印／存 PDF 後自己給 |
| 門市店長查自己店的報修進度 | 大腦定「門市端不開入口」；方案 158、222 有寫，見疑點 Q2 |
| 財務部看對帳單 | 大腦定「財看不到」；方案 221 有寫，見疑點 Q3 |
| 費用統計報表（問卷 59–62） | 不在四功能範圍；資料欄位已足夠之後做 |
| 伺服器端 PDF | 瀏覽器列印即可 |

### 1.3 等主管定（每項都有預設，先照預設做）

| # | 問題 | 預設做法 | 改起來動哪裡 |
|---|---|---|---|
| M1 | 加盟店費用要不要另外加稅？ | **不另計稅，金額即含稅總額**；對帳單印「金額均含稅」 | `EngFee.gs` 的 `engFeeTotal_`（加稅額列）＋對帳單版面 `modules/eng-fees/print.js`；已確認的對帳單不重算 |
| M2 | 對帳單確認後幾天內要付款（超過算逾期）？ | **確認日起 15 天**，可在「單價表」頁的設定改（`fee_due_days`，1～90） | 只改設定值；已確認的對帳單期限不跟著變 |
| M3 | 單價表誰能改？（方案寫「工程主管維護」） | **工程部每個人都能改**，每次改價留紀錄（誰、何時、前後單價） | 只限主管：`eng_settings` 加 `price_editors`（員工編號清單）＋`EngFee.gs` 三支單價寫入加擋點（錯誤碼 forbidden），畫面多一格名單 |
| M4 | 下次保養日以哪天為基準？ | **實際保養日＋週期**（提早保養，下次也提早；延後保養，下次也延後） | `EngEquip.gs` 的 `engNextDue_` 一處；若要「原訂到期日＋週期」改成以 `next_due` 為基準 |
| M5 | 報修要不要收影片？ | **收**，單檔 ≤20MB（同現有檔案庫文件上限），超過擋下並提示「請改傳照片或剪短」。手機錄多長會超過未實測 | 不收＝不做 2D 包、`EngFiles.gs` 不加 video 規則；報修表單拿掉影片格。**2026-12-26 已做（2D 包）**：只有「新增報修」表單收影片（mp4／mov、每支 ≤20MB、最多 3 支、不壓縮不轉檔）；前端白話「影片太大（上限 20MB），請剪短一點再傳」；實作見 2D 列 |
| M6 | 已付款的對帳單發現有錯怎麼辦？ | **先「撤回付款」（要寫原因）→ 作廢 → 重開**，三步都留紀錄 | `EngFee.gs engStmtGate_` 放寬「已付可直接作廢」 |
| M7 | 直營店能不能開「加盟店費用」？ | 系統分不出門市是不是加盟店（門市資料沒有這個欄位）。**不擋**；選到新店工程裡標「直營店」的專案時提示一句 | 要擋：`eng_settings` 加 `fee_direct_units`（直營門市代號清單）＋`engFeeGate_` 擋 `bad_site` |
| M8 | 報修派出去幾天還沒修好要上首頁提醒？ | **7 天**（`repair_slow_days`，1～60，畫面可改） | 只改設定值 |
| M9 | 消防、濾水各多久保養一次？ | **不預設**，每台設備自己填週期（月）；消防的法定檢修頻率未確認，系統不寫死 | 若要類別預設週期：`equip_cats` 每項加 `cycle`，新增設備時帶入 |

---

## 2. 資料結構

### 2.0 為什麼不加進 `ENG_SHEET_ORDER`（重要）

`engReady_()`（`Eng.gs:106-109`）要 `ENG_SHEET_ORDER` 每一張都在才算初始化好，第一批**每一支** action 都先過它。新表若加進去，部署到「管按初始化」之間第一批（已正式使用）全部回 `not_inited`；退回時也會壞。所以：
- `ENG_SHEET_ORDER`、`ENG_PURGE_TABLES`、`engSetup`：**一律不動**（`test/eng-backup-sheets.test.mjs` 的 15 張也不動）。
- 新表的清單、建表、清測試資料、上線開關全部放新檔 `EngExt.gs` 的 `ENG_EXT_FEATURES`（2.3）。
- `ENG_H`、`ENG_KEYCOL`、`ENG_NUMCOLS`、`ENG_JSONCOLS`、`ENG_ID_PREFIXES` 要**一次加齊 7 張表**（第二批 2A 包做，第三、四批不再碰 `Eng.gs`）：`engStore_()` 直接查這幾個物件（`Eng.gs:141,157,163`），表還沒建時宣告著也無害（只有被讀才會去找分頁）。

### 2.1 共通規則（同一批規格 A 節）

- 尾欄 **C**＝`ENG_C`（`test, state, ver, last_req, created_by, created_at, updated_by, updated_at, purged`），沿用 `engStampUpd_`、`engVerCheck_`（`EngCalc.gs:409`）、`engWithLock_`。
- 新增時 **test 依該功能的開關**：`engExtStamp_(c, st, o, state, feat)`＝先 `engStampNew_` 再設 `o.test = !engExtLive_(st, feat)`。**不可直接用 `engStampNew_`**（它看第一批的 `live`，現在已是 TRUE，測試資料會被標成正式）。
- 文字欄 `JSON.stringify` 後存、金額與天數存整數、日期台北 `YYYY-MM-DD`、時間 ISO；不刪列（作廢＝`state='void'`＋`void_reason`；清測試＝只填 `purged`）。
- **欄名與型別是跨表共用的**（`ENG_NUMCOLS`／`ENG_JSONCOLS` 以欄名為鍵）：新欄名不得與第一批同名但不同型。所以對帳單版次用 `rev` 不用 `no`（`eng_changes.no` 是文字）。
- 編號（前端產生、重送同號＝回原筆 `{dup:true}`）：`<字首>-<6～12 位 base36>-<4 位>`。新字首：**ER** 報修單、**EW** 廠商、**EN** 事件（處理紀錄、報價、保養）、**EI** 單價表、**EF** 費用、**ES** 對帳單（後端產生）、**EQ** 設備；清測試批次 **FB**。與第一批 EP ET EK EC EB ED EH EX EV EG PB 不撞。
- 「店」一律存 **site**＝`U:<門市代號>` 或 `P:<新店專案 id>`（同 `eng_docs.folder`）。顯示名與歸戶用 `engSiteKey_(st, site)`：`P:` 專案已對應門市（`unit` 非空）→ 當成 `U:<unit>`；專案作廢或不存在 → 原字串、名稱顯示「（已作廢的專案）」。

### 2.2 七張新表

**eng_vendors 廠商**（第二批；主鍵 id）

| 欄 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | 文字 EW-… | ✓ | |
| name | 文字 1–40 | ✓ | 去空白、轉小寫後在 active＋off 裡不可重複（`dup_name`） |
| contact | 文字 0–20 | | 聯絡人 |
| phone | 文字 0–20 | | 同 `engPhoneOk_`（`Eng.gs:683`）；空可 |
| skills | JSON 陣列 | | 專長類別代號（`skills` 清單），0–10 個 |
| note | 文字 0–500 | | |
| off_reason | 文字 0–200 | | 停用原因 |
| C | | | state＝active／off（廠商不作廢，只停用） |

**eng_repairs 報修單**（第二批；主鍵 id）

| 欄 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | ER-… | ✓ | |
| site | 文字 | ✓ | 見 2.1；`P:` 只收 state≠void 的專案 |
| title | 文字 1–60 | ✓ | 狀況一句話（例「冷藏櫃不冷」） |
| detail | 文字 0–1000 | | 說明 |
| skill | 文字 | | 類別代號（同 `skills` 清單，可空）；派工時用它篩廠商〔設計補充〕 |
| urgent | 文字 '1'／'' | | '1'＝影響營業（問卷 34 提示「急不急、能不能營業」）〔設計補充〕 |
| reported_on | 日期 | ✓ | 門市在 LINE 報修那天；≤今天 |
| reporter | 文字 0–20 | | 誰報的（選填） |
| equip_id | 文字 EQ-… | | 第四批才可填（見 5.4）；第二、三批一律空 |
| vendor_id | 文字 EW-… | | 目前派給誰；退回待處理時清空 |
| photos | JSON | ✓ | 建單附的檔號（照片 ≥1，影片 0–3），綁成 `repair` |
| sent_on, doing_on, check_on, closed_on | 日期 | | 各站「目前這一次」的日期（退回時清掉被退的那站以後） |
| void_reason | 文字 | | |
| C | | | state＝wait／sent／doing／check／closed／void |

**eng_events 事件**（第二批建；主鍵 id；只增不改，作廢＝state void）

| 欄 | 型別 | 說明 |
|---|---|---|
| id | EN-…（前端給；系統自動記的站點事件由後端產生） | |
| type | 文字 | `repair_step`（換站、退回、作廢）／`repair_note`（處理紀錄）／`vendor_quote`（廠商報價）／`maint`（保養紀錄，第四批） |
| parent_id | 文字 | 報修單 ER／廠商 EW／設備 EQ |
| on | 日期 | 業務日期（換站日、報價日、保養日） |
| from_state, to_state | 文字 | 只有 repair_step |
| vendor_id | 文字 | repair_step 的 to=sent 記派給誰；maint 記哪家保養 |
| text | 文字 0–500 | 處理紀錄內容、退回原因、報價標題、保養內容 |
| amount | 整數 | 只有 vendor_quote（選填，0～99,999,999） |
| files | JSON | 檔號；綁成 `repair_note`／`vendor_quote`／`maint` |
| ref_id | 文字 | vendor_quote 可連報修單 ER（選填） |
| next_before, next_after | 日期 | 只有 maint：這次保養前後的下次保養日（作廢時算下次保養日用，規則見 4.5） |
| void_reason | 文字 | |
| C | | state＝active／void |

**eng_prices 單價表**（第三批；主鍵 id；一個「價格版本」一列）

| 欄 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | EI-… | ✓ | 版本列編號 |
| item_id | EI-… | ✓ | 品項編號＝該品項第一個版本的 id；同品項各版本共用 |
| cat | 文字 0–20 | | 分類（例「冷氣」「水電」），只供篩選 |
| name | 文字 1–40 | ✓ | 品項名稱；同 item_id 各版本一致（改名＝每個版本一起改） |
| unit | 文字 1–10 | ✓ | 單位（台、式、次、米…） |
| price | 整數 0–9,999,999 | ✓ | 單價（元） |
| eff_from | 日期 | ✓ | 生效日；同 item_id 不可兩列同一天（`price_dup_date`） |
| note | 文字 0–200 | | 調價原因 |
| void_reason | 文字 | | |
| C | | | state＝active／void |

**eng_fees 加盟店費用**（第三批；主鍵 id）

| 欄 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | EF-… | ✓ | |
| site | 文字 | ✓ | 哪家店（2.1） |
| title | 文字 1–60 | ✓ | 例「冷藏櫃壓縮機更換」 |
| fee_on | 日期 | ✓ | 費用日期（施工或完工日）；決定預設單價與列入哪個月；≤今天+60 天 |
| repair_id | 文字 ER-… | | 連到報修單（選填，要同一家店） |
| lines | JSON | ✓ | 1–50 列：`{item_id, name, unit, qty, price, amount, table_price}`；item_id 空＝自由品項；amount、table_price 由後端填 |
| total | 整數 | ✓ | 後端算（4.1） |
| quote_files | JSON | | 廠商原始報價單（選填），綁成 `fee_quote` |
| signed_files | JSON | | 加盟主簽回的報價單，綁成 `fee_signed` |
| signed_on | 日期 | | 簽回日 |
| stmt_id | 文字 ES-… | | 目前在哪張「未作廢」的對帳單（草稿或已確認） |
| note | 文字 0–500 | | |
| void_reason | 文字 | | |
| C | | | state＝draft 等簽回／signed 已簽回／billed 已列入對帳單／void |

**eng_stmts 對帳單**（第三批；主鍵 id；一家店一個月可有多個版本，最多一張未作廢）

| 欄 | 型別 | 說明 |
|---|---|---|
| id | ES-…（後端產生） | |
| site_key | 文字 | `engSiteKey_` 歸戶後的店 |
| site_name | 文字 | 產生當下的店名（列印用） |
| month | 文字 `YYYY-MM` | 對帳月份 |
| rev | 整數 ≥1 | 同店同月第幾版（作廢重開 +1） |
| fee_ids | JSON | 收了哪些費用 |
| snap | JSON | 確認當下的快照 `[{fee_id, fee_on, title, lines[], total, signed_on, signed_files[]}]`；草稿時空 |
| total | 整數 | Σ 費用 total |
| gen_by | 文字 | auto（排程）／manual（按鈕） |
| due_on | 日期 | 付款期限＝確認日＋`fee_due_days` |
| confirmed_on, confirmed_by | 日期、員編 | |
| paid_on, pay_note | 日期、文字 0–200 | |
| replaces | 文字 ES-… | 重開時記被作廢的上一版 |
| void_reason | 文字 | |
| C | | state＝draft／confirmed／paid／void |

**eng_equip 設備**（第四批；主鍵 id）

| 欄 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | EQ-… | ✓ | |
| site | 文字 | ✓ | |
| cat | 文字 | ✓ | `equip_cats` 代號（預設 fire 消防設備、water 濾水設備） |
| name | 文字 1–40 | ✓ | 品項（例「滅火器」「RO 濾水器」） |
| brand_model | 文字 0–60 | | 廠牌型號 |
| installed_on | 日期 | | 裝設日，≤今天 |
| cycle_months | 整數 1–60 | | 保養週期（月）；空＝不定期（不提醒） |
| next_due | 日期 | cycle 有值時必填 | 下次保養日 |
| last_maint_on | 日期 | | 最近一次保養日（後端維護） |
| vendor_id | 文字 EW-… | | 負責廠商（選填；只能挑 active） |
| photos | JSON | | 0–12 張，綁成 `equip` |
| note | 文字 0–500 | | |
| retire_reason, void_reason | 文字 | | |
| C | | | state＝active／retired（停用、報廢，留歷史）／void（建錯） |

### 2.3 `Eng.gs` 要加的常數（2A 包一次加齊）

```js
// ENG_H 另加（尾端都是 .concat(ENG_C)）
eng_vendors: ['id','name','contact','phone','skills','note','off_reason'],
eng_repairs: ['id','site','title','detail','skill','urgent','reported_on','reporter','equip_id','vendor_id','photos','sent_on','doing_on','check_on','closed_on','void_reason'],
eng_events:  ['id','type','parent_id','on','from_state','to_state','vendor_id','text','amount','files','ref_id','next_before','next_after','void_reason'],
eng_prices:  ['id','item_id','cat','name','unit','price','eff_from','note','void_reason'],
eng_fees:    ['id','site','title','fee_on','repair_id','lines','total','quote_files','signed_files','signed_on','stmt_id','note','void_reason'],
eng_stmts:   ['id','site_key','site_name','month','rev','fee_ids','snap','total','gen_by','due_on','confirmed_on','confirmed_by','paid_on','pay_note','replaces','void_reason'],
eng_equip:   ['id','site','cat','name','brand_model','installed_on','cycle_months','next_due','last_maint_on','vendor_id','photos','note','retire_reason','void_reason']
// ENG_KEYCOL 另加：七張都是 'id'
// ENG_NUMCOLS 另加：price, total, rev, cycle_months（amount 已有）
// ENG_JSONCOLS 另加：skills, files, lines, fee_ids, snap（photos、signed_files、quote_files 已有）
// ENG_ID_PREFIXES 另加：'ER','EW','EN','EI','EF','ES','EQ'
```

另 `EngFiles.gs:30 ENG_FILE_BOUND_TYPES` 加 7 個：`repair`、`repair_note`、`vendor_quote`、`fee_quote`、`fee_signed`、`equip`、`maint`；`engFilesRule_`（`EngFiles.gs:97`）加 `video`（M5；mp4／mov，≤20,971,520 bytes）。
`engFileReadable_`（`Eng.gs:1887-1888`）在 `if (table === '') return false;` **前**加一行：`if (table === '' && typeof engExtFileReadable_ === 'function') return engExtFileReadable_(c, r, st, fileRow);`（新綁定類型的讀取規則在 `EngExt.gs`，見 5.1）。新類型綁定時 `project_id` 一律傳空字串（不掛新店專案，第一批那段專案檢查自然跳過）。

### 2.4 `eng_settings` 新 key（`EngExt.gs` 建表時補，只補不覆蓋）

| key | 值 | 說明 |
|---|---|---|
| `live_repair`／`live_fee`／`live_equip` | 'TRUE' 或沒有 | 各批開關；與第一批 `live` 無關 |
| `live_repair_at`／`live_fee_at`／`live_equip_at` | YYYY-MM-DD | 按「開始正式使用」那天 |
| `skills` | JSON `[{code,name,off}]` | 專長／報修類別；預設：水電、空調、冷凍冷藏、排煙、瓦斯、消防、濾水、木作、油漆、泥作、招牌、設備、其他（代號 s01…s13） |
| `repair_slow_days` | '7' | M8 |
| `fee_due_days` | '15' | M2 |
| `fee_gen:YYYY-MM` | ISO 時間 | 該月對帳單已自動產生過（排程用，見 7） |
| `equip_cats` | JSON `[{code,name,off}]` | 預設 `fire` 消防設備、`water` 濾水設備 |
| `equip_remind_days` | '14' | 到期前幾天提醒（1～90） |
| `fpurge:<feat>:<FB批次>`（＋`:f<n>` 檔號分段、`:undone`） | JSON | 各功能清測試批次紀錄；字首與第一批 `purge:` 分開，互不干擾 |

清單類（skills、equip_cats）：代號由後端產生、**不可刪只可停用**（`off:true`），因為舊資料還指著它；停用的不出現在選單，舊資料照樣顯示名稱。

### 2.5 `ENG_EXT_FEATURES`（`EngExt.gs`，第二批就定好三個功能，之後不用改）

| feat | 表（建表只補不覆蓋） | 清測試的範圍 | 綁定類型 | 設定種子 |
|---|---|---|---|---|
| repair | eng_vendors、eng_repairs、eng_events | eng_vendors、eng_repairs 全部 test 列；eng_events 中 type ∈ {repair_step, repair_note, vendor_quote} 的 test 列 | repair、repair_note、vendor_quote | skills、repair_slow_days |
| fee | eng_prices、eng_fees、eng_stmts | 三張的 test 列 | fee_quote、fee_signed | fee_due_days |
| equip | eng_equip、eng_events | eng_equip；eng_events 中 type＝maint 的 test 列 | equip、maint | equip_cats、equip_remind_days |

「已初始化」＝該功能的表全在。第一批 15 張表**不在**任何一個功能的清單裡。

---

## 3. 狀態機與擋點

### 3.0 共通進門（每一支新 action 第一步）

`engExtEnter_(token, feat)`：
1. `engEnter_(token, 'edit')`：沒登入 unauthorized；營、財、無權限者一律 **forbidden**「這個操作只有工程部可以做」（不回任何資料）。
2. 該功能表沒建 → `not_inited`「報修派工還沒初始化，請系統管理者先打開一次」（前端：管自動呼叫 `engExtSetup`，同第一批 `store.js boot`）。
3. 不是管、且該功能開關沒開 → **`not_open`**「這個功能還在由系統管理者試用，開放後就能用」。
4. 回 c（另帶 `c.feat`、`c.st`）。寫入接著 `engWithLock_`，所有檢查都在第一個寫入之前（同一批規格 N13①）。

錯誤一律 `{ok:false, error, message, field?}`；`field`＝哪一格（前端紅框）。共通碼沿用第一批：unauthorized、forbidden、not_inited、bad_request、not_found、conflict（附 current）、busy、reason_required、bad_date、bad_state、amount_invalid、file_invalid、file_too_large、quota、disk_full、test_rows_left、already_live。**新碼**：`not_open`、`dup_name`、`vendor_off`、`need_vendor`、`need_photo`、`bad_qty`、`bad_amount`、`bad_item`、`price_dup_date`、`bad_month`、`no_fees`、`not_signed`、`need_signed_file`。

### 3.1 報修單（五站）

```
wait 待處理 ─派廠商→ sent 已派廠商 ─→ doing 廠商處理中 ─→ check 完工待確認 ─→ closed 結案
   ↑______退回(原因)______|  ↑____退回____|      ↑______退回______|
wait／sent／doing／check ─作廢(原因)→ void
```

| 呼叫 | 從 → 到 | 前置條件（不符就擋） | 錯誤碼 |
|---|---|---|---|
| engRepairCreate | — → wait | site 有效；title 1–60；reported_on ≤今天；photos 中照片 ≥1、影片 ≤3、總數 ≤12，每個檔 owner＝本人、uploaded、未綁；skill 在清單內或空；equip_id 見 5.4 | bad_request＋field；`need_photo`（沒照片）；file_invalid；bad_date |
| engRepairSave | 狀態不變 | state ∈ {wait,sent,doing,check}；改 site 只限 wait（派了廠商就不能換店） | bad_state「已結案，只能補備註」；bad_state「已派廠商，不能改店，要先退回待處理」 |
| engRepairStep to=sent | wait → sent | vendor_id 必填、廠商 state＝active；on（預設今天）≥reported_on 且 ≤今天 | `need_vendor`；`vendor_off`「這家廠商已停用，請挑別家」；bad_date |
| engRepairStep to=doing／check／closed | 往後跳到指定站 | 只能往後；**可以一次跳多站**（例 sent 直接到 check），中間的站記同一天、事件標 `skip:true`〔設計補充：廠商當天來當天修好〕；目前沒有廠商時要一起給 vendor_id（同 sent 規則）；on ≥目前這一站的日期且 ≤今天；to=check 可附完工照片（選填，≤12） | bad_state（往前或同站）；need_vendor；bad_date |
| engRepairBack | 退一站 | state ∈ {sent,doing,check}；reason 去空白 1–200 | reason_required；bad_state（wait／closed／void） |
| engRepairNote | 不變 | state≠void（**結案後也可以**）；text 1–500 或 files ≥1（至少其一） | bad_request＋field text；bad_state（void） |
| engRepairVoid | → void | state ∈ {wait,sent,doing,check}；reason 1–200 | reason_required；bad_state（closed：「已結案不能作廢」） |

每次換站、退回、作廢都寫一列 `eng_events(type=repair_step)`：`from_state, to_state, on, vendor_id, text(原因), created_by, created_at`（＝操作人與系統時間）。退回時：`sent→wait` 清 vendor_id、sent_on；`doing→sent` 清 doing_on；`check→doing` 清 check_on。結案後：Save／Step／Back／Void 一律 bad_state，只有 Note 可以。

### 3.2 廠商

| 呼叫 | 條件 | 錯誤碼 |
|---|---|---|
| engVendorSave（新增或改） | name 1–40、不重複；phone 合法或空；skills 每個在清單內；改既有要 ver | dup_name＋field name；bad_request＋field |
| engVendorOff off:true | state＝active；reason 0–200（選填） | bad_state |
| engVendorOff off:false | state＝off | bad_state |
| 被挑（派工、設備負責廠商、保養廠商） | state＝active | vendor_off |
| engVendorQuoteAdd | 廠商存在（停用的也可以補報價）；on ≤今天；title 1–60；amount 整數 0～99,999,999 或不填；files 0–5（photo／doc）；ref_id 是存在的報修單或空 | amount_invalid；bad_date；file_invalid |
| engVendorQuoteVoid | state＝active；reason 1–200 | reason_required |

### 3.3 加盟店費用

```
draft 等簽回 ─簽回(檔≥1)→ signed 已簽回 ─所屬對帳單確認→ billed 已列入對帳單
draft／signed ─作廢→ void           billed ─(對帳單作廢)→ signed
```

| 呼叫 | 條件 | 錯誤碼 |
|---|---|---|
| engFeeSave（新增或改） | 只限 draft；site 有效；title 1–60；fee_on 合法且 ≤今天+60；lines 1–50，每列見 4.1；repair_id 要同店（`engSiteKey_` 相同）的報修單；quote_files 選填 | bad_state「已簽回，金額以簽回的報價單為準」；bad_qty／amount_invalid＋field `lines[i].qty`／`lines[i].price`；`bad_item`（item_id 作廢或不存在）；`bad_amount`（合計 0 或 >99,999,999） |
| engFeeSign | state＝draft；files ≥1（photo 或 doc，owner＝本人、uploaded、未綁）；signed_on ≤今天；掛在專案上的，專案沒作廢（2026-12-28） | `need_signed_file`；file_invalid；bad_date；bad_state；`project_void`「這筆費用的專案已作廢，不能簽回，要先把這筆費用作廢」 |
| engFeeVoid | state ∈ {draft, signed}；reason 1–200。signed 且在草稿對帳單裡 → 同一個鎖內從那張草稿拿掉、重算 total；草稿因此變空 → 草稿自動作廢（void_reason「裡面的費用都作廢了」） | reason_required；bad_state（billed：「已列入確認過的對帳單，要先作廢那張對帳單」） |

### 3.4 對帳單

```
draft 草稿 ─確認→ confirmed 已確認（鎖定）─登錄付款→ paid 已付
   │                 │   ↑______撤回付款(原因)______|
   └──作廢(原因)──→ void ←─作廢(原因)─┘          （paid 不能直接作廢：M6）
```

| 呼叫 | 條件 | 錯誤碼 |
|---|---|---|
| engStmtGenerate | month 合法且 ≤上個月（台灣日期）；規則見 4.2 | `bad_month`「只能產生已經過完的月份」 |
| engStmtConfirm | state＝draft；fee_ids ≥1；每筆費用仍是 signed、signed_files 至少一張仍是 bound 且未清；每筆費用現在的歸戶鍵＝對帳單的歸戶鍵（B1，2026-12-28） | `no_fees`；`not_signed`（附 hits[{id,title}]）；`site_changed`（附 hits[{id,title,store}]）；bad_state |
| engStmtVoid | state ∈ {draft, confirmed}；reason 1–200 | reason_required；bad_state（paid：「已登錄付款，要先撤回付款」） |
| engStmtPay paid:true | state＝confirmed；paid_on ≥confirmed_on 且 ≤今天；note 0–200 | bad_state；bad_date |
| engStmtPay paid:false | state＝paid；reason 1–200（寫進 eng_log） | reason_required；bad_state |

確認後：費用全部 → billed、寫 snap、due_on。作廢：費用全部 → signed、stmt_id 清空；之後按「產生上月對帳單」（或指定月份）＝重開，rev+1、replaces＝被作廢那張。**確認過的對帳單沒有任何 action 能改內容**（只有付款與作廢）。

### 3.5 設備與保養

| 呼叫 | 條件 | 錯誤碼 |
|---|---|---|
| engEquipSave（新增或改） | state＝active；cat 在清單且未停用（改既有時保留原本已停用的類別可以）；cycle_months 1–60 或空；cycle 有值 → next_due 必填（沒週期但填了 next_due ＝存得下來、只是不提醒）；installed_on ≤今天；vendor_id 空或 active 廠商（設備功能已正式使用時，試用期的測試廠商 `v.test===true` 一律不准挑，回 vendor_off、field vendor_id，白話訊息說明這家是測試資料；沒換廠商的修改不重驗）；photos ≤12，只收照片（kind photo） | bad_request＋field next_due「有保養週期就要填下次保養日」；vendor_off；bad_date |
| engEquipRetire back:false | state＝active；reason 1–200 → retired（不再提醒） | reason_required；bad_state |
| engEquipRetire back:true | state＝retired → active | bad_state |
| engMaintAdd | 設備 state＝active；on ≤今天（台北）；vendor_id 空或 active，且設備功能已正式使用時不是測試廠商（同 engEquipSave）；note 0–500；photos ≤12，只收照片；next_due（選填覆寫）> on；**補登較早的保養（on 早於 last_maint_on）同時指定 next_due → bad_request field next_due**（只記歷史，不改下次保養日） | bad_date；vendor_off；bad_state（停用的設備）；bad_request |
| engMaintVoid | 該筆 state＝active；reason 1–200；只有「最新一筆」保養能作廢。作廢後 next_due、last_maint_on 照 4.5 的新規則（剩下最新一筆保養日＋週期；沒有其他才退回 next_before；有週期的設備不會沒有下次保養日） | reason_required；bad_state「只能作廢最近一次保養」 |

---

## 4. 計算規則（後端純函式；每條附算例，直接寫成單元測試）

共用小函式放 `EngCalc2.gs`（2A 包，第二批一次寫齊，第三、四批只呼叫）：`engMonthEnd_(ym)`、`engAddMonths_(date, n)`、`engPrevMonth_(today)`、`engRound1_(x)`、`engQty100_(v)`、`engLineAmount_(qty100, price)`。日期差沿用 `engDays_`（`EngCalc.gs:172`）。**今天＝`engToday_()`（台北）**。

### 4.1 費用小計與合計

- qty：number，0 < qty ≤ 9,999.99、最多兩位小數 → `q100 = Math.round(qty*100)`，且 `|qty*100 − q100| < 1e-6`，否則 `bad_qty`。字串、`"1,5"` 一律 bad_qty。
- price：number 整數 0～9,999,999；否則 amount_invalid。前端可帶單價表的價，也可改（報價單為準）。
- 每列 `amount = Math.floor((q100 × price + 50) / 100)`（四捨五入到元，整數運算）。每列 ≤99,999,999。
- `table_price`＝該 item_id 在 **fee_on 當天**生效的單價（4.3）；自由品項＝null。前端顯示「與單價表不同（單價表 1,200）」用。
- `total = Σ amount`；1 ≤ total ≤ 99,999,999，否則 bad_amount。稅：M1 預設不另計。
- **已定的業務規則（3F 回寫）**：①數量最多兩位小數；每一列先四捨五入到元（`amount`），再把各列的整數加總，不是先加再四捨五入。②**不可開負數列**（qty 要 > 0、price 要 ≥ 0），沒有折讓列；要扣款就不要開那一列、或請廠商重開報價。③費用**歸屬月份＝費用日期（`fee_on`），不看簽回日**；費用日期落在已確認過的月份、之後才簽回的，收進下一張對帳單（見 4.2）。

| # | 輸入 | 預期 |
|---|---|---|
| C1 | 冷氣清洗 qty 2 × 1,500；管線 qty 1.5 × 999 | 3,000；1,499（1,498.5 進位）；total 4,499 |
| C2 | qty 0.33 × 100；qty 2.25 × 333 | 33；749（749.25） |
| C3 | qty 1.234；qty 0；qty "2"；price 1.5；price "1,500" | bad_qty、bad_qty、bad_qty、amount_invalid、amount_invalid；都不寫 |
| C4 | 一列 qty 1 × 0（保固免費） | total 0 → bad_amount「合計是 0 元不用開費用」 |

### 4.2 對帳單產生、總額、作廢重開

`engStmtPlan_(fees, stmts, month, siteKeyOf, onlySite)` 純函式，回 `{create:[{siteKey, feeIds, rev, replaces}], refresh:[{stmtId, addIds}], skipped:[{siteKey, reason}]}`：
1. 可列入的費用＝state signed、stmt_id 空、未清、`fee_on ≤ engMonthEnd_(month)`（**較早月份漏掉的也收**，避免漏收；明細照實印原本日期）。
2. 依 `siteKey` 分組；有給 onlySite 只做那一家。
3. 每組看同店同月「未作廢」的對帳單：有草稿 → 補進草稿（refresh）；有 confirmed／paid → 這組這次不收、等下個月（skipped reason `locked`）；都沒有 → 開新草稿，`rev = 1 + 同店同月所有版本（含作廢）的最大 rev`，`replaces`＝同店同月最新一張作廢的 id。
4. 總額 `total = Σ fee.total`（草稿每次補進或拿掉都重算；確認後不再變）。
5. **多張草稿合併（開放前修正 F7；手動「產生」與排程都一樣）**：歸戶後同店同月若有 2 張以上**草稿**（新店專案對應門市前後各開過一張、或兩個專案對應到同一家門市）且沒有已確認／已付的單 → **留最早建立（`created_at`，相同看編號）的那張當主單**：其餘草稿裡仍指著它們的費用改指主單、併進主單的 `fee_ids`，新的可列入費用也補進主單，主單合計重算、歸戶鍵更新；被併的草稿 `state=void`、`void_reason`＝「已併入 <主單編號>」（費用清單 `fee_ids` 留著當歷史）、寫 eng_log（engStmtVoid）。plan 的 refresh 項多一個 `mergeIds`（沒有要併的就沒有這個欄位）；就算這次沒有新費用也會併。有已確認／已付的單 → 草稿一律不動（同店同月已有鎖定單的現況）。已確認／已付款的單任何欄位都不動；版次規則照舊（主單保留自己的 rev；日後作廢重開仍是 1＋最大 rev）。`engStmtGenerate`／`engFeeMonthJob_` 的回傳多 `merged[{id（被併的）, into（主單）, siteKey, store, moved（搬了幾筆）, total, feeN（主單合計與筆數）}]`（沒有＝空陣列）；只併、沒有新費用時 `refreshed` 不列。

**已定的規則（3F 回寫，程式與測試都照這樣）**：
- **同店同月最多一張有效（未作廢）對帳單，一律用「重新歸戶後的鍵」比**：對帳單存的 `site_key` 是產生當時的歸戶鍵；新店專案（`P:<專案>`）後來對應到門市（`U:<門市>`）後，舊單存的還是 `P:`、新費用歸成 `U:`，比對時**兩邊都要再經 `siteKeyOf` 歸戶**才會認出是同一家。`engStmtPlan_` 的「找同店同月的單」是全檔唯一做這件事的地方（產生、重新整理、排程 `engFeeMonthJob_` 都經過 `engStmtRun_` → `engStmtPlan_`；確認、作廢、付款是用 id 找單，不比店）。
- **只有草稿會被改歸戶鍵**：補進草稿（refresh）時，順手把草稿的 `site_key` 寫成最新歸戶鍵（`site_name` 也重取）；**已確認、已付款、已作廢的單任何欄位都不動**。舊鍵的單已確認時，同店同月不再開第二張（skipped `locked`），新簽回的費用留到下一個月那張。
- **版次含自動作廢的草稿**：`rev = 1 + 同店同月所有版本（包含因費用全作廢而自動作廢的草稿）的最大 rev`。
- **沒有可列入的費用就不開單**（不開零元單）：三個陣列都是空的、`ok`，畫面講「N 月沒有要對帳的費用」。
- **只有「產生全部店」才記這個月做過**（`fee_gen:<月份>`）；只做某一家（帶 `site_key`）不記，所以按鈕補做單一店不會害排程跳過其他店。排程（全部店）跑完一次就記，同一個月第二次起 `skipped:'done'`。
- 試用期（`test`）建的費用、對帳單、**單價表**，在「清測試資料」時一起清掉（含綁在它們身上的檔案）；正式上線之後新建的才是正式資料。
- **專案改對應門市（B1 修正，2026-12-28；`engProjectSave` 改 `unit`）**：掛在專案上（`site`＝`P:專案`）的費用跟著換店，已列入對帳單的當場處理，不留給下一次產生：
  1. 有任何一筆在**已確認／已付款**的對帳單 → 整個擋下 `stmt_locked`（field `unit`，附 hits[{id,store,month,rev,state}]；訊息寫店名、月份、版次、狀態、單號與要先做什麼），一格都不寫（同次送的店名等也不存）。
     唯一例外：專案**第一次**對應門市（原本沒對應），且那張單是用專案自己的名義開的（`site_key`＝`P:專案`）→ 可以對應，那張單逐欄不動（同一家新店從專案變成門市，見上面「舊鍵的單已確認」）。
  2. 在**草稿** → 專案存好後，費用離開原草稿、原草稿重算合計（拿光了自動作廢，原因「專案改對應門市，費用改歸到「新的店」」），再照 `engStmtRun_` 同一套規則列到新的店同一個月：有草稿補進去、沒有就開新草稿、有已確認／已付的先留著等下個月。只搬這幾筆，不順便收別的費用。用專案名義開的草稿第一次對應門市 → 整張換店（編號不變），同店同月另有草稿就照第 5 點併成一張。回傳多 `feeMoves[{month,feeN,total,from,to}]`。
  3. 確認時再逐筆核對一次（`site_changed`）：中途故障、或資料被別的方式改過造成歸戶不同時，這裡擋。做法＝作廢那張、再按「產生」。
- **作廢專案（2026-12-28；`engProjectVoid`）**：掛在專案上的費用還在有效（草稿、已確認、已付）對帳單裡 → 擋下 `stmt_active`（附 hits[{id,store,month,rev,state}]；訊息寫店、月份、版次、狀態、單號與先做什麼，不帶金額），一格都不寫。費用已簽回、還沒列入任何有效對帳單 → 擋下 `fee_open`（附 feeN；訊息寫有幾筆、要先作廢費用）。沒掛費用、只有等簽回或已作廢的費用 → 照舊可以作廢。

| # | 專案改門市的手算對照（11 月；費用都已簽回） | 改完後 |
|---|---|---|
| M1 | 專案對應甲店，F1 100 在甲店草稿；改成乙店；乙店另有 F2 200，再產生 | 甲 0（草稿自動作廢）、乙 300 |
| M2 | 甲店草稿＝專案 100＋甲店自己 50；改成乙店 | 甲草稿 50、乙新草稿 100；總和 150 不變 |
| M3 | 甲店草稿＝專案 100；乙店已有草稿 200；改成乙店 | 甲 0、乙那張草稿 300（編號不變） |
| M4 | 甲店草稿＝專案 100＋甲 50；乙店 11 月已確認 200；改成乙店 | 甲草稿 50、乙 11 月仍 200 不動；100 先留著，產生 12 月時列進乙 12 月 |
| M5 | 甲店 11 月已確認（或已付）100；改成乙店 | 擋下 `stmt_locked`；作廢那張後可以改，再產生 → 乙 100 |
| M6 | 10 月草稿 30、11 月草稿 100 都在甲；改成乙店 | 乙 10 月 30、乙 11 月 100；甲兩張都作廢 |
| M7 | 專案沒對應門市，專案草稿 100、甲店草稿 40（較早建立）；第一次對應甲店 | 併成甲店那張 140 |

| # | 情境（示範竹北店） | 預期 |
|---|---|---|
| S1 | F1 1/5 簽回 2,000；F2 1/20 還沒簽回 3,000；F3 12/28（12 月已確認後才簽回）500。2/1 產生 1 月 | 新草稿 rev 1，收 F1、F3，total 2,500；F2 不收 |
| S2 | 接 S1，F2 於 2/3 簽回，2/3 再按「產生上月對帳單」 | refresh：補 F2，total 5,500 |
| S3 | 接 S1 已確認，F2 於 2/10 簽回，再產生 1 月 | skipped locked；F2 等 2 月對帳單（3/1 產生，fee_on 1/20 照印） |
| S4 | 接 S1 已確認 → 作廢（原因「F3 金額打錯」）→ 作廢 F3 → 新開 F3′ 450 並簽回 → 產生 1 月 | 新草稿 rev 2、replaces＝rev 1、收 F1、F3′，total 2,450；F1 由 billed 回 signed 再被收進 rev 2 |
| S5 | 今天 2/1，要產生 2 月 | bad_month |
| S6 | 1 月沒有任何可列入的費用 | `{created:[], refreshed:[], skipped:[]}`，ok（不是錯誤），畫面「1 月沒有要對帳的費用」 |
| S7 | 示範新店專案 P:X 已對應門市 U:demo-zb；F4 掛 P:X、F5 掛 U:demo-zb | 同一張對帳單（siteKey U:demo-zb） |
| S8 | （開放前修正 F7）門市 U:demo-zb 的 1 月已有草稿 A（1,000，最早建立）、專案 P:X 也有 1 月草稿 B（2,000）；專案對應到 U:demo-zb 後，U:demo-zb 又簽回 8,000；按「產生」或排程跑 1 月 | A 是主單：B 的費用併進 A、補進 8,000，A 合計 11,000；B 作廢、原因「已併入 <A 的編號>」；只剩一張有效草稿。三張草稿同理（留最早的）。再按一次什麼都不變 |
| S9 | 接 S8，但 A、B 其中一張已確認（或已付款） | 完全照現況：不併、草稿不作廢、已確認的單逐欄不變，新費用 skipped locked 等下個月 |

付款期限與逾期：`due_on = engAddDays_(confirmed_on, fee_due_days)`；逾期天數 `= engDays_(due_on, 今天)`，>0 且未付＝逾期。例：2/3 確認、15 天 → 2/18 到期；2/18 不算逾期；2/19 逾期 1 天；設定改成 30 天後，2/3 那張仍是 2/18。

### 4.3 單價表：生效日與改價不回溯

- 某品項在日期 d 的單價＝同 item_id、state active、`eff_from ≤ d` 中 eff_from 最大的那列；沒有 → null（品項還沒生效：前端選單標「2/1 起才有」，可照打單價）。
- 費用存檔時把 `price` 寫進 lines（快照）；之後改價、作廢價格版本，**已開立的費用一律不變**。
- 單價表頁另給每個品項「最近 3 次實際成交價」（來自 signed／billed 費用中同 item_id 的列：fee_on、price），回應方案 167「單價表越用越準」〔設計補充〕。

| # | 情境（品項「冷氣清洗」） | 預期 |
|---|---|---|
| P1 | 版本 A 1,200 生效 2026-01-01；版本 B 1,500 生效 2027-02-01 | fee_on 2027-01-31 → 1,200；2027-02-01 → 1,500；2025-12-31 → null |
| P2 | 1/20 開的費用用 1,200，2/1 起改 1,500 | 那筆費用仍 1,200（快照） |
| P3 | 再新增一個 2027-02-01 的版本 | price_dup_date |
| P4 | 作廢版本 B | 2/1 以後回到 1,200；已用 1,500 開的費用不變 |

### 4.4 廠商派工次數與平均完工天數（`engRepairStats_(repairs, events)`，放 `EngRepair.gs`）

只看未清（purged 空）、未作廢的報修單。
- **派工次數 dispatchN**＝曾經派給這家（有任何一筆 to=sent 且 vendor_id＝這家的事件）的報修單**張數**（同一張派兩次算 1）。後來被退回換別家的也算。
- **完工天數**（每張已結案的單算一個數，只算給「結案時的廠商」）＝`engDays_(起算日, 完工日)`，日曆天、含假日、同一天＝0。**起算日＝這張單最後一筆 `from_state==='wait' && to_state==='sent'` 的事件的 on**（待處理→已派廠商；跳站時寫的那一筆也算；「處理中退回已派廠商」那筆 to 也是 sent，但 from 不是 wait，**不重算起點**）；**完工日＝最後一筆 `to_state==='check'` 的 on**。開始用「派工日」不用報修日（門市報修到派工的等待不算在廠商身上）；結束用「完工待確認」不用結案日（工程部確認慢不算在廠商身上）；退回重修（check→doing→check）用最後一次完工，重修的時間算在廠商身上。缺起算或完工事件、日期不合法、或算出來小於 0（舊資料補登較早的完工日）的單**不計入平均**、不讓整個統計丟例外；廠商資料卡裡每張單的天數用同一個函式，同樣不會出現負數。
- 換站的日期下限（`engRepairStep` 的 `on`）＝「目前這一站的日期」與「這張單最後一筆換站／退回事件（repair_step）的日期」取較晚者；早於下限回 `bad_date`（field `on`），白話訊息是一句話：「日期不能早於 12/20（目前這一站的日期）」或「日期不能早於 12/24（上一次換站或退回的日期）」（開放前修正 F10）。所以新資料不會出現「12/20 退回、接著 12/5 完工」的倒序時間線（下面 A10 只防舊資料）。
- **平均完工天數 avgDays**＝`engRound1_(Σ天數 / 張數)`（四捨五入到小數一位）；沒有已結案的單＝null（顯示「—」）。**未結案的不算**，另外給 openN（目前 sent／doing／check 且派給這家）與 doneN（算進平均的張數）。

| # | 情境 | 預期 |
|---|---|---|
| A1 | 示範水電行：單 1 派 12/1、完工 12/5、結案 12/6 | 4 天 |
| A2 | 單 2 派 12/1、當天完工 | 0 天 |
| A3 | 單 3 派 12/1 給甲、12/2 退回待處理、12/3 派給乙、12/10 完工、結案 | 乙 7 天（乙 dispatchN+1、doneN+1）；甲 dispatchN+1、不進平均 |
| A4 | 單 4 派 12/1、完工 12/4、12/5 退回處理中、完工 12/9、結案 | 8 天 |
| A5 | 單 5 派 11/20、還在處理中 | 不進平均；openN 1 |
| A6 | 示範水電行有 A1、A2、A4 → 4、0、8 | dispatchN 3（加 A5 則 4）、doneN 3、avgDays 4.0 |
| A7 | 天數 1、1、2；2、2、1；1、2 | 1.3；1.7；1.5 |
| A8 | 單 6 派 12/1 完工 12/3 但後來作廢（3.1 不准結案後作廢，這是 check 時作廢） | 不算任何次數 |
| A9 | 12/1 派、12/2 處理中、12/8 退回已派廠商、12/8 處理中、12/10 完工、結案 | **9 天**（12/1 到 12/10；退回已派廠商那筆 from 不是 wait，不重算起點） |
| A10 | 12/2 派、12/3 處理中、12/20 退回已派廠商、補登 12/5 完工、12/6 結案（舊資料；新資料因換站日期下限已不可能發生，純函式仍要算對） | **3 天**（12/2 到 12/5；不得算成負數） |

### 4.5 下次保養日（`engNextDue_(on, cycleMonths, override)`，放 `EngEquip.gs`）

- `engAddMonths_(d, n)`：加 n 個月，日子超過該月天數就用該月最後一天（月底、閏年照日曆）。
- 登錄一次保養（on）：override 有給（> on）就用 override；否則 cycle 有值 → `engAddMonths_(on, cycle)`（M4 預設以**實際保養日**為基準）；cycle 空 → next_due 不變。
- 補登較早的保養（on < last_maint_on）：只記歷史，next_due、last_maint_on 都不動。
- 作廢最新一筆（4G 改，取代原本「next_due 一律退回該筆 next_before」）：last_maint_on ← **剩下最新一筆**有效保養的 on（沒有＝空）；next_due 依序：①還有其他有效保養、設備有週期 → 剩下最新一筆的 on ＋週期（`engNextDue_`）；**但那一筆若當初是人工指定下次保養日（開放前修正 F1：它的 next_after 不等於 next_before、也不等於「它的 on ＋現在的週期」）→ 用它的 next_after**（補登的那筆 next_before＝next_after，算「自動算的」；紀錄沒存當時的週期，登記後又改過週期的視同指定、沿用當時存的日期）；②**已經沒有任何有效保養 → 退回「這台設備最早建立的那筆保養紀錄（含已作廢）」的 next_before＝登任何保養之前的原始值**（F1 改；原本是被作廢那筆的 next_before、沒改過就維持現在的值）；③算出來是空字串、但設備有週期 → 保留作廢前的 next_due（有週期的設備不可以沒有下次保養日）；④還有其他有效保養、但設備沒有週期 → 退回被作廢那筆的 next_before（可為空；沒改過 next_due 就不動）。engEquipGet 的最新一筆保養另帶 `voidNextDue`、`voidLastOn`（作廢之後的樣子，畫面二次確認用）。
- 手動改過 next_due（engEquipSave）之後再作廢：照上面規則重算，手改的日期會被取代（①剩下那筆＋週期或它指定的日期；②最早一筆保養的 next_before）。

| # | 輸入 | 預期 |
|---|---|---|
| N1 | on 2026-08-31、週期 6 | 2027-02-28 |
| N2 | on 2027-08-31、週期 6 | 2028-02-29（閏年） |
| N3 | on 2028-02-29、週期 12 | 2029-02-28 |
| N4 | on 2027-01-31、週期 1；on 2026-11-30、週期 3；on 2027-03-31、週期 6 | 2027-02-28；2027-02-28；2027-09-30 |
| N5 | 原訂 2027-03-15，提早 3/1 保養，週期 6 | 2027-09-01 |
| N6 | 原訂 2027-03-15，延後 4/10 保養，週期 6 | 2027-10-10 |
| N7 | 週期 6，on 3/1，override 2027-08-15 | 2027-08-15；override 2027-03-01（≤on）→ bad_date |
| N8 | last_maint_on 2027-03-01，補登 2026-09-01 | next_due、last_maint_on 不變 |
| N9 | 週期 6；登 12/10（next 2027-06-10）、補登 12/05；作廢 12/10 那筆 | next_due＝12/05＋6 個月＝2027-06-05、last_maint_on＝12/05（規則①；修正前會退回 12/10 之前的舊值） |
| N10 | 不定期的設備登保養 12/10 並指定下次 2027-01-05，之後改成每 6 個月；作廢那一筆 | next_due 保留 2027-01-05（規則③：算出空字串但有週期）、last_maint_on 空；設備仍在提醒裡、改備註不被擋 |
| N11 | 週期 6；只有一筆保養（12/10，作廢前 next_due 是 2026-12-01）；作廢它；另：設備沒週期、登保養時指定 2027-03-01 再作廢 | 2026-12-01（規則②）；空字串（沒週期、最早一筆的 next_before 為空，可為空） |
| N12 | 週期 6；12/10 保養並指定下次 2027-03-01、12/20 保養（自動算 2027-06-20）；作廢 12/20 那筆 | next_due＝**2027-03-01**（規則①：前一筆是人工指定的，沿用；不是 12/10＋6 個月）、last_maint_on＝12/10；若 12/10 那筆是自動算的則＝2027-06-10 |
| N13 | 週期 6；登 12/10（作廢前 next_due 2026-12-01）、補登 12/05；作廢 12/10 → 2027-06-05；再作廢 12/05 | **2026-12-01**（規則②：已沒有有效保養，退回最早一筆的 next_before；修正前會停在 2027-06-05） |

### 4.6 提醒的判斷（全部用台灣今天）

- **設備**：`left = engDays_(今天, next_due)`；只看 state active、cycle 有值的。left<0＝逾期（error）；left=0＝今天到期（warn）；1 ≤ left ≤ N（`equip_remind_days`）＝快到期（info，left ≤7 時 when=week）。同一家店同一類合成一則（首頁件數＝行數，spec.md §4.6）。
- **報修**：wait 每張一則（urgent＝error，否則 warn），第幾天＝`max(1, engDays_(reported_on, 今天))`；sent／doing 且 `engDays_(sent_on, 今天) > repair_slow_days` 每張 warn；check 每張 warn「等你確認」。
- **對帳單**：月份 M 的草稿確認期限＝M 的下個月 5 日；今天 ≤ 期限 → 一則 warn（when today）；> 期限 → 一則 error（when overdue）。已確認未付且逾期 → 每張 warn。等簽回的費用（draft）→ 每筆 warn，第幾天＝`max(1, engDays_(created_at 的台北日期, 今天))`。
- **已簽回、還沒列入任何有效對帳單的費用**（state signed、`stmt_id` 空、費用月份早於本月；上個月那份則要 `fee_gen:<上個月>` 已記過才算，沒做過是「還沒到」不是「漏了」）→ 合成**一則 info**「有 N 筆已簽回的費用還沒列入對帳單」，sub 寫「最早是 2027 年 1 月的」（年份一律寫全，照資料；開放前修正 F8），**但該店該月已有已確認／已付款的對帳單、而下個月的對帳單還沒產生（沒有 `fee_gen:<下個月>`）的費用不算**（那是「要等下個月自動列入」，不是漏掉；F8 選擇「不進提醒、也不另列一則」），點了到對帳單清單（`view stmts`、`params.month`＝最早那個月）。情境：上個月的單已產生、排程已記做過，之後才補登並簽回該月費用，要有人手動按「產生」。info 不算 badge、不是紅字。
- badge＝error＋warn 的則數（info 不算）。

| # | 情境（N=14） | 預期 |
|---|---|---|
| T1 | 今天 2027-03-01，next_due 3/15 | info「14 天後到期」；3/16 不出現 |
| T2 | next_due 3/1；2/27 | warn「今天到期」；error「逾期 2 天」 |
| T3 | 主機時間 2027-02-28T17:00Z（台北 3/1 01:00） | 今天＝3/1 |
| T4 | 示範竹北店消防 3 台，2 台逾期（3、5 天）、1 台 10 天後 | 兩則：error「示範竹北店：消防設備 2 台保養逾期（最久 5 天）」＋info「…1 台 10 天內到期」 |
| T5 | 今天 2/4，1 月草稿 3 張；今天 2/6 | warn「1 月對帳單還有 3 張沒確認（請在 2/5 前）」；error「已過 2/5，1 月對帳單還有 3 張沒確認」 |
| T6 | 報修 wait，報修日 12/20，今天 12/24；設定 7 天，sent_on 12/16 今天 12/24 | 「…還沒派廠商（第 4 天）」；「派給示範水電行 8 天還沒修好」 |
| T7 | 今天 12/24；11 月的單已產生並記做過（`fee_gen:2026-11`），之後才簽回一筆 11/12 的費用，沒列入任何單 | info「有 1 筆已簽回的費用還沒列入對帳單」→ 對帳單清單 2026-11；badge 不加；產生 12 月單把它收進去後提醒消失。上個月還沒記做過時不提醒 |

---

## 5. 後端 action 清單

### 5.0 檔案與登記

| 新檔（`apps-script/platform/`） | 內容 | 哪一批 |
|---|---|---|
| `EngCalc2.gs` | 4 節共用純函式（日期、月份、數量、四捨五入） | 二 |
| `EngExt.gs` | `ENG_EXT_FEATURES`、`engExtEnter_`、`engExtLive_`、`engExtStamp_`、`engExtSiteKey_`／`engSites_`、`engExtFileReadable_`、engExtMe、engExtAlerts、engExtSetup、engExtGoLive、engExtPurge、engExtSettingSave | 二 |
| `EngVendor.gs` | 廠商 6 支 | 二 |
| `EngRepair.gs` | 報修 8 支＋`engRepairStats_`＋`engRepairAlerts_` | 二 |
| `EngFee.gs` | 單價、費用、對帳單 15 支＋`engFeeAlerts_`＋排程函式 `engFeeMonthJob_` | 三 |
| `EngEquip.gs` | 設備 6 支＋`engNextDue_`＋`engEquipAlerts_`＋`engEquipCheck_` | 四 |

- 掛鉤一律 `typeof fn === 'function'` 才呼叫（`engExtAlerts` 呼叫 `engRepairAlerts_`／`engFeeAlerts_`／`engEquipAlerts_`；報修驗 equip_id 呼叫 `engEquipCheck_`），所以第三、四批**不用改** `EngExt.gs`、`EngRepair.gs`。
- `Code.gs`：`CODE_ALLOWED_ACTIONS`（`Code.gs:88-96` 那段後面另起一段註解）加該批所有 action；`switch`（`Code.gs:403` 起第一批那段後面）各加 `case`；`CODE_BATCH_READ_ACTIONS`（`Code.gs:110`）加 `engExtAlerts`（第二批一次）。寫入一律自己 `engWithLock_`，**不列** MUTATING_ACTIONS；`engFeeMonthJob_`、`engExtFileReadable_` 等底線函式**絕不進白名單**（測試掃 Code.gs 全文）。
- `platform/dryrun.js`：`READ_ACTIONS.platform`（`:52-53` 後）加該批讀取；`BATCH_READ_ACTIONS`（`:94`）加 `engExtAlerts`。
- dzy-minikit `apps/dzy-platform/app.json`：`gas` 與 `gasSource` 在 `gas/Eng.gs` 之後、`gas/Code.gs` 之前依序插 `EngCalc2.gs, EngExt.gs, EngVendor.gs, EngRepair.gs`（第二批）、`EngFee.gs`（第三批）、`EngEquip.gs`（第四批）；`readActions` 加該批讀取（5.5）；`backupExclude` 已有 `eng_*`，不動。`gas/SOURCE.sha256` **不手寫**：用 minikit `kit/bin/sync-gas.sh` 產生，行序＝gas 陣列順序（新檔在 `gas/Eng.gs` 那行之後）。
- 每支讀取回 `{ok:true,data:{…}}`；每支寫入回 `{ok:true,data:{id, ver, <物件名>: 該物件最新的完整樣子}}`（前端直接換掉手上那份），重送同號回 `{dup:true}`。修改類 ver 必填、req_id 重送判斷同一批規格 I 節。

**後端實際形狀（2F 回寫，行為以 `.gs` 為準；以下補上上面表格沒寫的細節）：**
- 報修寫入（engRepairCreate／Save／Step／Back／Note／Void）回 `{id, ver, repair, stations, timeline, vendor, docsLink}`（＝engRepairGet 的整包，前端整份換掉）；重送同號另帶 `dup:true`；conflict 的 `current` 也是這一整包。
- 廠商寫入（engVendorSave／Off）回 `{id, ver, vendor, quotes, repairs}`（＝engVendorGet 的整包）。報價寫入（engVendorQuoteAdd／Void）的 `id`／`ver` 是**報價那一筆**的，另帶 `quote`，同時帶 `vendor, quotes, repairs`。
- 檔案物件一律 `{id, kind, type, bytes}`；`type` 值域：`pdf`（PDF 文件）／`doc`（其他文件，例：拍成 JPG、PNG 的報價單）／`photo`／`video`。
- 時間線每筆的 `vendor` 是**廠商名字字串**（廠商被清掉＝「（找不到這家廠商）」），另附 `vendorId`；一次跳多站時，中間站的 `skip:true`（存在 `eng_events.ref_id='skip'`，eng_events 沒有 skip 欄）。
- 報價備註沒有獨立欄位：併在 `text` 欄存成「標題＋換行＋備註」，輸出時拆成 `title`／`note`。
- `engRepairList` 的 `all` 最多 500 筆（`closed` 最近 200 筆）。
- engRepairStep：已派廠商的單換站時帶了不同的 `vendor_id` → `bad_state`（field `vendor_id`，要換廠商先退回待處理）；換站日期下限見 4.4。
- `engExtMe` 另回 `settingsAt{key: updated_at}`（設定存檔的 `expected_at` 用它）。
- `engExtAlerts` 掛鉤（`engRepairAlerts_`／`engFeeAlerts_`／`engEquipAlerts_`）各回 `{badge, items[]}`，`badge`＝error＋warn 的則數；`items` 每則 `{level, when, text, sub, view, params}`。

### 5.1 共用（EngExt.gs；第二批）

| action | 讀寫 | 權限 | 參數 | 回傳 data | 寫哪些表 | 特有錯誤 |
|---|---|---|---|---|---|---|
| engExtMe | 讀 | 工（**不看開關**，要告訴非管「還沒開放」） | — | `today, isAdmin, features{repair,fee,equip:{inited,live,liveAt,open}}`（open＝isAdmin‖live）、`sites[{site,name,brand,kind:'store'|'project',projKind?}]`、`skills[]`、`equipCats[]`、`settings{repairSlowDays,feeDueDays,equipRemindDays}`、`limits{partBytes,photoMax,docMax,videoMax}` | — | — |
| engExtAlerts | 讀（batchRead） | 工 | — | `{repair?:{badge,items[]}, fee?:…, equip?:…}`：只含「已初始化且 open」的功能；每則 `{level,when,text,sub,view,params}` | — | — |
| engExtSetup | 寫 | 管 | feature | `{feature, created[], seeded[]}` | 該功能的表、eng_settings | bad_request（feature 不對） |
| engExtGoLive | 寫 | 管 | feature, confirm:'開始正式使用' | `{feature, live:true, liveAt}`（已開過＝`already:true`） | eng_settings、eng_log | test_rows_left（附 tables{表:筆數}） |
| engExtPurge | 寫 | 管 | feature, confirm:'清除測試資料'；或 feature, undo_batch | `{feature, batch, purged{表:筆數}}`／`{restored{…}}` | 該功能範圍（2.5）的 purged 欄、eng_files.purged、eng_settings | already_live；not_found（批次） |
| engExtSettingSave | 寫 | 工（依 key 對應的功能過 `engExtEnter_`） | key ∈ {skills, repair_slow_days, fee_due_days, equip_cats, equip_remind_days}, value, expected_at（上次讀到的 updated_at） | `{key, value, updatedAt}` | eng_settings、eng_log | conflict（expected_at 不符）；bad_request＋field |

`engExtPurge` 做法＝第一批 `handleEngPurgeTest_`（`Eng.gs:1820-1866`）照抄，差別只有：表與 events type 只取該功能（2.5）；檔案只清 `bound_type` 屬該功能且 `bound_id` 在這批被清的 id 裡的；設定 key 用 `fpurge:<feat>:`；批次字首 FB。**絕不碰** `ENG_PURGE_TABLES` 與第一批的 `purge:` 紀錄。
`engExtFileReadable_(c, roles, st, fileRow)`：只有工（`roles.edit`）；該功能對此人 open；`bound_type` → 表（repair→eng_repairs、repair_note／vendor_quote／maint→eng_events、fee_quote／fee_signed→eng_fees、equip→eng_equip）；目標列 `st.find` 找得到（被清＝讀不到）；作廢的單照樣讀得到（證據）。財的「只讀 change_signed」規則在 `engFileReadable_` 前段已擋掉，營更早就擋。

### 5.2 廠商（EngVendor.gs；第二批）——全部過 `engExtEnter_(token,'repair')`

| action | 讀寫 | 參數 | 回傳 data | 寫哪些表 | 特有錯誤 |
|---|---|---|---|---|---|
| engVendorList | 讀 | include_off?, skill? | `rows[{id,name,contact,phone,skills[{code,name}],state,note,ver,stats{dispatchN,doneN,avgDays,openN,lastSentOn}}]`（active 在前、依名稱） | — | — |
| engVendorGet | 讀 | id | `vendor{…同上＋offReason}`、`quotes[{id,on,title,amount,files[{id,type,bytes}],repairId,ver}]`、`repairs[{id,store,title,state,sentOn,checkOn,days}]`（最近 50 張） | — | not_found |
| engVendorSave | 寫 | id, ver?, req_id, name, contact?, phone?, skills[], note? | `{id, ver, vendor}` | eng_vendors、eng_log | dup_name |
| engVendorOff | 寫 | id, ver, req_id, off, reason? | 同上 | eng_vendors、eng_log | bad_state |
| engVendorQuoteAdd | 寫 | id(EN), vendor_id, on, title, amount?, files[], ref_id?, note? | `{id, ver, quote}` | eng_events、eng_files（綁 vendor_quote）、eng_log | amount_invalid、file_invalid |
| engVendorQuoteVoid | 寫 | id, ver, reason | 同上 | eng_events、eng_log | reason_required |

### 5.3 報修（EngRepair.gs；第二批）——全部過 `engExtEnter_(token,'repair')`

| action | 讀寫 | 參數 | 回傳 data | 寫哪些表 | 特有錯誤 |
|---|---|---|---|---|---|
| engRepairList | 讀 | filter: open（預設，wait～check）／closed（最近 200）／void／all，site?, vendor_id?, q?（店名或標題） | `counts{wait,sent,doing,check,closed}`、`rows[{id,site,store,title,skill,urgent,state,stateName,reportedOn,ageDays,stepOn,stepDays,vendor{id,name}|null,photoN,ver}]` | — | — |
| engRepairGet | 讀 | id | `repair{…列欄位＋detail,reporter,photos[{id,kind,bytes}],equip{id,name}|null,voidReason}`、`stations[5{key,name,on,at,by}]`、`timeline[{id,type,on,at,by,from,to,vendor,text,files[],skip}]`（新的在上）、`vendor{id,name,contact,phone,state}|null`、`docsLink`（見 6.3） | — | not_found |
| engRepairCreate | 寫 | id, site, title, detail?, skill?, urgent?, reported_on, reporter?, photos[], equip_id? | `{id, ver, repair}`（同 Get 形狀） | eng_repairs、eng_files（repair）、eng_log | need_photo、file_invalid、bad_date |
| engRepairSave | 寫 | id, ver, req_id, 任選 site／title／detail／skill／urgent／reported_on／reporter／equip_id | 同上 | eng_repairs、eng_log | bad_state |
| engRepairStep | 寫 | id, ver, req_id, to, on?, vendor_id?, note?, photos? | 同上 | eng_repairs、eng_events（每跨一站一列）、eng_files（repair_note）、eng_log | need_vendor、vendor_off、bad_state、bad_date |
| engRepairBack | 寫 | id, ver, req_id, reason | 同上 | eng_repairs、eng_events、eng_log | reason_required、bad_state |
| engRepairNote | 寫 | id(EN), repair_id, text?, photos? | 同上 | eng_events、eng_files（repair_note）、eng_log | bad_state |
| engRepairVoid | 寫 | id, ver, req_id, reason | 同上 | eng_repairs、eng_events、eng_log | reason_required、bad_state |

### 5.4 費用與對帳單（EngFee.gs；第三批）——全部過 `engExtEnter_(token,'fee')`

| action | 讀寫 | 參數 | 回傳 data | 寫哪些表 | 特有錯誤 |
|---|---|---|---|---|---|
| engPriceList | 讀 | q?, cat?, at?（日期，預設今天）, include_void? | `at`、`items[{itemId,cat,name,unit,price（at 當天生效的，沒有＝null）,effFrom,priceId,next{id,price,effFrom}|null,active,history[{id,price,effFrom,note,by,at,state,voidReason,ver}],recent[{feeOn,price,feeId}],ver}]`、`cats[]` | — | bad_date（field at） |
| engPriceSave | 寫 | item_id（新品項＝本次 id）, id(EI), name, unit, cat?, price（新品項必填）, eff_from（新品項必填）；改名＝帶 item_id＋ver（該品項最新版本的 ver） | `{id, ver, item}` | eng_prices、eng_log | amount_invalid、price_dup_date |
| engPriceSet | 寫 | id(EI), item_id, price, eff_from, note? | 同上 | eng_prices、eng_log（記前後單價） | price_dup_date、amount_invalid |
| engPriceVoid | 寫 | id, ver, reason | 同上 | eng_prices、eng_log | reason_required |
| engFeeList | 讀 | filter: draft／signed／billed／void／all（all＝不含作廢）, site?（P: 已對應門市也能用門市鍵篩）, month?（看 fee_on） | `counts{draft,signed,billed}`、`rows[{id,site,siteKey,store,title,feeOn,total,state,stateName,signedOn,stmt{id,month,rev,state,stateName}|null,repairId,ver}]`（最多 `ENG_FEE_LIST_LIMIT` 列，新的在前） | — | bad_request（field filter／month） |
| engFeeGet | 讀 | id | `{id, ver, fee{…engFeeList 一列的欄位＋stmtId,note,voidReason,lines[{itemId,name,unit,qty,price,amount,tablePrice,diff}],quoteFiles[{id,kind,type,bytes}],signedFiles[],createdBy,createdAt}, repair{id,title,state,stateName}|null, stmt{id,month,rev,state,stateName}|null}` | — | not_found |
| engFeeSave | 寫 | id, ver?, req_id, site, title, fee_on, repair_id?, lines[{item_id?,name,unit,qty,price}], quote_files?, note? | `{id, ver, fee, repair, stmt}`（同 engFeeGet；同 req_id 重送多一個 `dup:true`） | eng_fees、eng_files（fee_quote）、eng_log | bad_qty、amount_invalid、bad_item、bad_amount、bad_state；field：`site,title,fee_on,lines,lines[i].{item_id,name,unit,qty,price},repair_id,quote_files` |
| engFeeSign | 寫 | id, ver, req_id, signed_on, files[] | 同上 | eng_fees、eng_files（fee_signed）、eng_log（記金額） | need_signed_file（field files）、file_invalid、bad_date（field signed_on）、bad_state、project_void |
| engFeeVoid | 寫 | id, ver, req_id, reason | 同上 | eng_fees、（eng_stmts）、eng_log | reason_required、bad_state |
| engStmtList | 讀 | month（預設上個月）, filter?（all／draft／confirmed／paid／overdue／void；all＝不含作廢） | `month, deadline, sum{draftN,confirmedN,paidN,overdueN,voidN,total（未作廢的合計）,unpaid}`、`rows[{id,siteKey,store,month,rev,total,state,stateName,dueOn,overdueDays,paidOn,feeN,genBy,ver}]`（依店名、版次新的在前；同月的各店都列，不依 siteKey 比） | — | bad_request（field month／filter） |
| engStmtGet | 讀 | id | `{id, ver, stmt{…rows 的欄位＋deadline,confirmedOn,confirmedBy,payNote,replaces,replacedBy,voidReason,createdAt,lines[{feeId,feeOn,title,detail,items[{name,unit,qty,price,amount}],total,signedOn,signedFiles[]}]（草稿即時、確認後讀 snap）}}`；寫入類的回傳同形（同 req_id 重送多 `dup:true`） | — | not_found |
| engStmtGenerate | 寫 | month, site_key?（P: 或 U: 都可，會先歸戶） | `{month, created[{id,siteKey,store,rev,total,feeN,replaces}], refreshed[{id,siteKey,store,rev,total,feeN,added}], skipped[{siteKey,store,reason:'locked'}], merged[{id,into,siteKey,store,moved,total,feeN}]}`（merged＝同店同月多張草稿併成一張，見 4.2 第 5 點）；沒有可列入的費用且沒有要併的＝四個陣列皆空 | eng_stmts、eng_fees（stmt_id）、eng_settings（`fee_gen:`，只有不帶 site_key 才寫）、eng_log | bad_month（field month） |
| engStmtConfirm | 寫 | id, ver, req_id | `{id, ver, stmt}` | eng_stmts、eng_fees（→billed）、eng_log | no_fees、not_signed、bad_state |
| engStmtVoid | 寫 | id, ver, req_id, reason | 同上 | eng_stmts、eng_fees（→signed）、eng_log | reason_required、bad_state |
| engStmtPay | 寫 | id, ver, req_id, paid, paid_on?, note?, reason? | 同上 | eng_stmts、eng_log | bad_date（field paid_on）、reason_required（field reason）、bad_state；`paid` 不是布林 → bad_request（field paid）、note 太長 → bad_request（field note） |

排程函式 `engFeeMonthJob_(todayOverride?)`（**不進 Code.gs**）：fee 功能未初始化 → `{ok:false,error:'not_inited'}`；`fee_gen:<上個月>` 已有 → `{ok:true,data:{skipped:'done',month}}`；否則以 actor `system`、gen_by auto 跑一次 engStmtGenerate（全部店），回 `{ok:true,data:{month,created[],refreshed[],skipped[]}}`，並寫 `fee_gen:<上個月>`（沒有可列入的費用＝三個空陣列，照樣記「做過」）。月份用台北今天；todayOverride 只給測試用，格式不對 → `bad_request`。排程時的比對同 4.2（歸戶後的鍵）。

### 5.5 設備（EngEquip.gs；第四批）——全部過 `engExtEnter_(token,'equip')`

| action | 讀寫 | 參數 | 回傳 data | 寫哪些表 | 特有錯誤 |
|---|---|---|---|---|---|
| engEquipList | 讀 | site?, cat?, due?（`overdue`＝逾期；`soon`＝今天到期＋快到期；`due`＝逾期＋今天＋快到期，跨店到期頁用；其他值 bad_request field due）, include_retired? | `stores[{siteKey,store,n,overdueN,soonN}]`（沒給 site 時；**只列有設備的店**，沒設備的店畫面用 engExtMe.sites 補 0 台）、`rows[{id,site,store,cat,catName,name,brandModel,nextDue,left,dueLevel,vendor{id,name}|null,state,ver}]` | — | — |
| engEquipGet | 讀 | id | `equip{…全部欄位＋photos[]}`、`maints[{id,on,vendor,text,files[],nextBefore,nextAfter,state,voidReason,latest,by,at,ver，最新一筆另有 voidNextDue、voidLastOn}]`、`repairs[{id,title,state,reportedOn,closedOn}]`、`repairN365`（近 365 天報修張數） | — | not_found |
| engEquipSave | 寫 | id, ver?, req_id, site, cat, name, brand_model?, installed_on?, cycle_months?, next_due?, vendor_id?, photos?, note? | 寫入一律回 engEquipGet 的整包 `{id, ver, equip, maints[], repairs[], repairN365}`（engMaintAdd／engMaintVoid 的 id、ver 是那筆保養的，另帶 `maint`） | eng_equip、eng_files（equip）、eng_log | vendor_off、bad_date、bad_request |
| engEquipRetire | 寫 | id, ver, req_id, reason?, back? | 同上 | eng_equip、eng_log | reason_required、bad_state |
| engMaintAdd | 寫 | id(EN), equip_id, on, vendor_id?, note?, photos?, next_due? | 同上 | eng_events（maint）、eng_equip、eng_files（maint）、eng_log | bad_date、vendor_off、bad_state |
| engMaintVoid | 寫 | id, ver, req_id, reason | 同上 | eng_events、eng_equip、eng_log | reason_required、bad_state |

`engEquipCheck_(st, equipId, site)`：給報修用；**存在、使用中（非報廢、非作廢）、同店，且「報修已正式使用時不可連測試設備」**（`e.test===true` 且報修 live → false；之後清設備測試資料，正式報修單的 equip_id 會指向不存在）才可連 → true（同店＝`engSiteKey_` 與報修單相同）。報修畫面對應：報修已正式、設備還在試用時，「連到設備」那一格不畫。第四批上線前（函式不存在）報修的 equip_id 一律要空，否則 bad_request field equip_id。

### 5.6 數量與要加進 readActions 的清單

- 讀取 **13 支**：第二批 6（engExtMe、engExtAlerts、engVendorList、engVendorGet、engRepairList、engRepairGet）、第三批 5（engPriceList、engFeeList、engFeeGet、engStmtList、engStmtGet）、第四批 2（engEquipList、engEquipGet）。
- 寫入 **30 支**：第二批 14（engExtSetup、engExtGoLive、engExtPurge、engExtSettingSave、engVendorSave、engVendorOff、engVendorQuoteAdd、engVendorQuoteVoid、engRepairCreate、engRepairSave、engRepairStep、engRepairBack、engRepairNote、engRepairVoid）、第三批 10（engPriceSave、engPriceSet、engPriceVoid、engFeeSave、engFeeSign、engFeeVoid、engStmtGenerate、engStmtConfirm、engStmtVoid、engStmtPay）、第四批 4（engEquipSave、engEquipRetire、engMaintAdd、engMaintVoid）＋排程函式 1（engFeeMonthJob_，不算 action）。
- **minikit `app.json` readActions 與 `platform/dryrun.js READ_ACTIONS.platform` 要加的**：上面 13 支讀取（各批加各自的）。**batchRead 白名單**（`CODE_BATCH_READ_ACTIONS`＝`dryrun.js BATCH_READ_ACTIONS`）只加 `engExtAlerts`。

### 5.7 給前端先做假資料用的形狀

```jsonc
// engExtMe（管，第二批剛部署）
{"ok":true,"data":{"today":"2027-01-12","isAdmin":true,
 "features":{"repair":{"inited":true,"live":false,"liveAt":"","open":true},"fee":{"inited":false,"live":false,"liveAt":"","open":true},"equip":{"inited":false,"live":false,"liveAt":"","open":true}},
 "sites":[{"site":"U:demo-zb","name":"示範竹北店","brand":"小辛辣","kind":"store"},{"site":"P:EP-MJ3K2A-7Q4X","name":"示範新豐店","brand":"墨竹亭","kind":"project","projKind":"加盟店"}],
 "skills":[{"code":"s01","name":"水電","off":false},{"code":"s03","name":"冷凍冷藏","off":false}],"equipCats":[],
 "settings":{"repairSlowDays":7,"feeDueDays":15,"equipRemindDays":14},"limits":{"partBytes":184320,"photoMax":184320,"docMax":20971520,"videoMax":20971520}}}
// engRepairGet
{"ok":true,"data":{"repair":{"id":"ER-MJ9A1B-0001","site":"U:demo-zb","store":"示範竹北店","title":"冷藏櫃不冷","detail":"下午開始溫度 12 度","skill":"s03","urgent":"1","state":"doing","stateName":"廠商處理中","reportedOn":"2027-01-10","reporter":"","photos":[{"id":"EMJ9A1C0000AB","kind":"photo","bytes":150000}],"equip":null,"ver":4},
 "stations":[{"key":"wait","name":"待處理","on":"2027-01-10","at":"2027-01-10T02:10:00Z","by":"示範工程師甲"},{"key":"sent","name":"已派廠商","on":"2027-01-10","at":"…","by":"示範工程師甲"},{"key":"doing","name":"廠商處理中","on":"2027-01-11","at":"…","by":"示範工程師甲"},{"key":"check","name":"完工待確認","on":"","at":"","by":""},{"key":"closed","name":"結案","on":"","at":"","by":""}],
 "timeline":[{"id":"EN-MJ9A2D-0003","type":"repair_note","on":"2027-01-11","at":"…","by":"示範工程師甲","text":"廠商說要等零件","files":[],"skip":false}],
 "vendor":{"id":"EW-MJ8Z00-0001","name":"示範冷凍空調行","contact":"示範聯絡人","phone":"0900-000-002","state":"active"},"docsLink":{"view":"stores","params":{"id":"U:demo-zb"}}}}
// engVendorList 一列
{"id":"EW-MJ8Z00-0001","name":"示範冷凍空調行","contact":"示範聯絡人","phone":"0900-000-002","skills":[{"code":"s03","name":"冷凍冷藏"}],"state":"active","note":"","ver":2,"stats":{"dispatchN":4,"doneN":3,"avgDays":4.0,"openN":1,"lastSentOn":"2027-01-10"}}
// engStmtGet（已確認）
{"ok":true,"data":{"id":"ES-MJA000-0001","ver":3,"stmt":{"id":"ES-MJA000-0001","siteKey":"U:demo-zb","store":"示範竹北店","month":"2027-01","rev":1,"state":"confirmed","stateName":"已確認","total":2500,"dueOn":"2027-02-18","confirmedOn":"2027-02-03","confirmedBy":"示範工程師甲","paidOn":"","genBy":"auto","replaces":"","replacedBy":"","ver":3,
 "lines":[{"feeId":"EF-MJ9B00-0001","feeOn":"2027-01-05","title":"冷藏櫃溫控器更換","detail":"溫控器 1 個 × 1,500；工資 1 式 × 500","items":[{"name":"溫控器","unit":"個","qty":1,"price":1500,"amount":1500},{"name":"工資","unit":"式","qty":1,"price":500,"amount":500}],"total":2000,"signedOn":"2027-01-06","signedFiles":["EMJ9B010000CD"]}]}}}
// engExtAlerts（管）
{"ok":true,"data":{"repair":{"badge":2,"items":[{"level":"error","when":"today","text":"示範竹北店：冷藏櫃不冷 還沒派廠商（第 2 天）","sub":"影響營業・1/10 報修","view":"tickets","params":{"id":"ER-MJ9A1B-0001"}}]}}}
```

---

## 6. 前端

### 6.1 模組怎麼切、怎麼「先只有管看得到」

| 模組 id | 名稱（2–8 字） | desc（≤20 字） | 分頁（views） | 哪一批 |
|---|---|---|---|---|
| `eng-repair` | 報修派工 | 門市報修、派廠商、追進度 | `tickets` 報修單、`vendors` 廠商 | 二 |
| `eng-fees` | 加盟店費用 | 費用、簽回、每月對帳單 | `fees` 費用、`stmts` 對帳單、`prices` 單價表 | 三 |
| `eng-equip` | 設備與保養 | 各店設備清冊與保養到期 | `stores` 設備清冊、`due` 保養到期 | 四 |

為什麼這樣切：照方案的批次一批一模組，各自一張首頁卡片與 badge，開關各自開；廠商跟報修同一批上線、派工畫面要挑廠商，放同一模組最順；單價表只有費用用到，放費用模組。共用的放 `modules/eng-shared/` 的**新檔**（`ext-` 開頭），第一批的 `store.js`、`forms.js`、`launch.js` 不改，只 import 它們已 export 的東西（`normalize`、`newId`、`newReq`、`ui.js`、`style.js` 的 `STYLE`、`draft.js`、`files.js`、`uploader.js`）。

manifest（例 `modules/eng-repair/manifest.js`）：
```js
const GATE = ['platform.eng-trial'];   // 試用期：只有系統管理者（perms '*'）符合；開始正式使用後改成 ['platform.eng-edit']（6.6）
export default { id:'eng-repair', ns:'platform', backend:'platform', name:'報修派工', desc:'門市報修、派廠商、追進度',
  icon:'eng-repair', work:'store', dept:'eng', requires: GATE,
  views:[{ id:'tickets', name:'報修單', requires: GATE }, { id:'vendors', name:'廠商', requires: GATE }],
  entry: () => import('./index.js') };
```
`platform.eng-trial` **不是權限碼**：不進 `PERM_GRANTABLE`、`PERM_NAMES`、權限設定畫面，任何角色都不會有；只有管的 `*` 讓前端 `can()` 為真（`platform/auth.js:415`、`platform/shell.js:274-277`）。平台殼只看 manifest 的 requires 決定卡片（沒有「依後端開關藏卡片」的機制），而工程部同仁現在已經有 `platform.eng-edit`，所以只靠後端開關擋不住卡片出現——這是 D2 的唯一做法，代價是每批開放時要上一個一行的前端修改（6.6、疑點 Q1）。後端 `not_open` 照樣擋（有人知道網址直接打也打不到）。

### 6.2 共用新檔（`modules/eng-shared/`）

| 檔 | 內容 |
|---|---|
| `ext-api.js` | `call(action, payload)`（`CTX.api.call('platform', …)`＋`store.js` 的 `normalize`）、`write()`（自動帶 req_id、網路斷線回 `network:true` 保留表單）、`boot(ctx, feat)`（engExtMe 快取 20 秒；`not_inited` 且是管 → 自動 `engExtSetup(feat)` 一次；`not_open` → 回 `{ok:false,state:'not_open'}`）、`alerts()`（engExtAlerts，**同一個 promise 共用 5 秒**，三個模組的 badge／alerts 合計只打一次）、錯誤白話表補新碼 |
| `ext-launch.js` | 「上線準備」卡（同 `launch.js` 版面與字，參數化 feature；計數表名稱：廠商、報修單、處理紀錄、單價、費用、對帳單、設備、保養紀錄、檔案）；只有 isAdmin 看得到；live 後顯示「已於 M/D 開始正式使用」＋一句「請通知資訊部打開給工程部同仁」 |
| `ext-pick.js` | 選店（搜尋框＋依品牌分組膠囊；新店專案標「新店」；電腦版一列三個、手機一列一個）、選廠商（依報修類別篩、顯示「派工 4 次・平均 4.0 天」；停用的不列）、類別膠囊 |
| `ext-style.js` | 五站進度條、費用明細表、對帳單列印版（6.5）、設備到期標籤的 CSS；沿用 `style.js` 的字級與顏色變數 |
| `ext-form.js`（第三批起） | 整頁表單外殼 `makeFormPage(FORMS, prefix)`、`markField`、`guard`，以及（3F 加）`rules(fn)`：把「還缺什麼」寫成一支回 `[白話, 欄位名]` 的函式，同時產出 `missing`（底部那句）與 `missingAt`（要標紅框的那一格）。**錯誤一律標在欄位上**：前端必填檢查擋下時用 `def.missingAt`、後端回錯時用 `field`（或 `guess`，經 `def.fieldName` 轉成畫面欄位名，例如 `lines[1].qty`→`l1_qty`）；找得到那一格就紅框＋欄位下一行白話＋捲過去＋游標，找不到才只講底部一般訊息。只加能力，沒給 `missingAt` 的表單行為不變（4G 起設備的六張表單都已改用 `rules`） |

### 6.3 畫面清單（手機 390 寬為主；做工照一批交辦第 5 節）

通則：不橫向捲動；可點元素 ≥44px；字 ≥13px（五級 18／16／15／14／13 乘 `--fz`）；按鈕有 `:active`、`:hover` 包 `@media (hover:hover)`；送出時按鈕變灰＋同一個 req_id，連點不重送；日期「1/10（日）」帶星期、不補零、靠右；金額千分位、靠右；表單整頁、存檔鈕固定底部、離開再回來打過的字還在（`draft.js`）；錯誤依 `field` 紅框並把游標放進去；後端 `conflict` → 「剛被別人改過，已更新成最新的」並保留打的字；試用期每頁頂端 `testBanner`「測試中：現在輸入的資料之後會清掉」。

**報修派工（eng-repair）**

| 畫面 id | 放什麼 | 主要按鈕 | 空狀態 | 錯誤狀態 |
|---|---|---|---|---|
| R1 `tickets` | 上方四格數字（待處理、已派、處理中、等確認）可點篩選；分段「進行中／已結案／作廢」；搜尋店名；每列：店名、狀況、狀態標籤（待處理＝紅〔影響營業〕或橘、處理中＝藍、等確認＝橘、結案＝綠勾）、「第 N 天」、廠商名；最下面上線準備卡（管） | 新增報修（底部固定） | 「目前沒有進行中的報修」＋新增報修 | 讀不到：「暫時讀不到報修單，請稍後再試」＋重新整理；not_open：「這個功能還在試用」 |
| R2 `tickets?form=new`／`form=edit&id=` | 選店（ext-pick）、狀況一句話、說明、類別膠囊、影響營業開關、門市報修日（預設今天）、誰報的、照片（≥1）與影片（M5，同一格：點了跳出「拍照或錄影／照片圖庫／選擇檔案」，不加 capture 才能選相簿裡的影片；只有「新增」有，「修改」沒有照片格）、連到設備（第四批且 equip open 才出現） | 存檔 | — | 上傳失敗逐張標「這張沒上去」＋只重傳那張；need_photo 紅框照片區 |
| R3 `tickets?id=` | 店頭（店名、狀況、報修日、影響營業）；五站進度條（每站日期與誰）；**目前這一站的下一步按鈕**（派廠商／廠商開始處理／廠商說修好了／確認結案）＋小字連結「退回上一站」；廠商卡（名稱、聯絡人、電話藍字 `tel:` 連結）；照片；處理紀錄時間線（新的在上，照片縮圖點開）；「看這家店的圖面」連到 `#/eng-docs/stores?id=<site>`（方案 191）；連到的設備；作廢（收在最下面） | 補一筆處理紀錄 | — | 狀態被別人改了：conflict 提示並重畫 |
| R4 派廠商（整頁） | 類別篩選膠囊（預設＝報修類別）；廠商列（名稱、專長、派工次數、平均完工天數、處理中幾件）；派工日（預設今天）；「同時標成廠商處理中／已完工」勾選（跳站） | 派給這家 | 「還沒有這個類別的廠商」＋去新增廠商 | vendor_off：「這家剛被停用，請挑別家」並重讀清單 |
| R5 完工／結案確認 | 日期（預設今天）、備註、完工照片（選填） | 確認 | — | bad_date 紅框 |
| R6 退回上一站 | 退回到哪一站（唯讀）＋原因（必填） | 退回 | — | reason_required |
| R7 補處理紀錄 | 文字、照片 | 存檔 | — | — |
| V1 `vendors` | 搜尋、專長膠囊；每列：名稱、專長、「派工 N 次・平均 X 天」、處理中 N；停用的收在最下面「已停用 N 家」 | 新增廠商 | 「還沒有廠商，先新增一家常合作的」 | 同 R1 |
| V2 `vendors?id=` | 資料卡（聯絡人、電話 tel、專長、備註）；四格統計；歷次報價（日期、標題、金額、檔案點開）；最近派工列表（點進 R3） | 修改、新增報價、停用／恢復使用 | 報價：「還沒有報價紀錄」 | — |
| V3 廠商表單、V4 報價表單 | 欄位同 5.2 | 存檔 | — | dup_name 紅框名稱「已經有同名的廠商」 |
| 設定（V1 右上「類別與提醒」） | 專長類別清單（改名、停用、新增）、派出去幾天沒修好要提醒 | 存檔 | — | conflict |

**加盟店費用（eng-fees）**

| 畫面 id | 放什麼 | 主要按鈕 | 空狀態 | 錯誤狀態 |
|---|---|---|---|---|
| F1 `fees` | 分段「等簽回／已簽回／已列入／全部」、店與月份篩選；每列：店名、標題、日期、金額、狀態、「已列入 1 月對帳單（草稿）」 | 新增費用 | 「還沒有費用」 | 同 R1 |
| F2 費用表單（整頁） | 選店（直營專案提示 M7）、標題、費用日期、連到報修單（只列同店）、明細：每列「品項（從單價表搜尋挑，或手打）、數量（−／＋ 加數字格，可小數兩位）、單價（帶單價表、可改，不同時標橘字）」；廠商原始報價單（選填）；備註；**合計顯示「存檔後由系統算出」**〔設計補充：照 D4 前端不算〕 | 存檔 | — | bad_qty／amount_invalid 紅框那一列那一格 |
| F3 `fees?id=` | 店、標題、日期；明細表（金額由後端）；合計大字；同意紀錄區：等簽回＝「上傳加盟主簽回的報價單」＋簽回日；已簽回＝綠勾「1/6 簽回」＋檔案點開；所在對帳單連結；「列印報價單」（給加盟主簽用的版面，瀏覽器列印）〔設計補充〕 | 確認簽回（等簽回時）、修改（等簽回時）、作廢 | — | need_signed_file 紅框上傳區 |
| F4 `stmts` | 月份切換（預設上個月）＋「請在 2/5 前確認」；四格（草稿、已確認、已付、逾期）；每列：店名、版次、金額、狀態、付款期限或「逾期 N 天」 | 產生上月對帳單 | 「1 月還沒有對帳單」＋產生上月對帳單；產生後沒有費用：「1 月沒有要對帳的費用」 | bad_month |
| F5 `stmts?id=` | 對帳單本體（同列印版）；狀態與時間（產生、確認、付款）；作廢與重開的版次連結 | 草稿：確認（二次確認「確認後就不能改」）、作廢、重新整理（＝再產生這家這個月）；已確認：登錄付款、作廢、列印／存 PDF、下載 CSV；已付：撤回付款、列印 | — | not_signed：列出是哪幾筆 |
| F6 `prices` | 搜尋、分類膠囊；每列：品項、單位、目前單價、生效日、（有未來價時）「2/1 起 1,500」；點開看歷次單價與最近 3 次成交價 | 新增品項、調價、作廢這個價格 | 「單價表還是空的，先把常用項目加進來」 | price_dup_date |
| 設定（F6 右上） | 付款期限天數 | 存檔 | — | — |

**設備與保養（eng-equip）**

| 畫面 id | 放什麼 | 主要按鈕 | 空狀態 | 錯誤狀態 |
|---|---|---|---|---|
| Q1 `stores` | 店清單：每列店名、設備幾台、逾期幾台（紅）、快到期幾台（橘）；點進該店：依類別分組的設備列（品項、廠牌型號、下次保養日與「逾期 3 天／10 天後」） | 新增設備 | 「這家店還沒有設備資料」 | 同 R1 |
| Q2 `due` | 跨店：逾期在上、再來 N 天內到期，依日期排序 | 點進設備 | 「最近 14 天沒有要保養的設備」 | — |
| Q3 設備表單 | 店、類別膠囊、品項、廠牌型號、裝設日、週期（月，膠囊 3／6／12＋自訂）、下次保養日（有週期時必填）、負責廠商、照片、備註 | 存檔 | — | next_due 紅框 |
| Q4 `stores?id=<EQ>` | 設備卡：資料、照片、下次保養日大字；保養紀錄（日期、廠商、內容、照片）；報修紀錄（連到 R3）、「近一年報修 N 次」 | 登錄保養、修改、停用（報廢） | 保養：「還沒有保養紀錄」 | — |
| Q5 登錄保養 | 保養日（預設今天）、廠商（預設負責廠商）、內容、照片、「下次保養日要自己指定」（選填） | 存檔（存完顯示後端算出的下次保養日） | — | bad_date |
| 設定（Q1 右上） | 設備類別（改名、停用、新增）、到期前幾天提醒 | 存檔 | — | — |

### 6.4 首頁卡片與 badge

- 三個模組各自 `alerts(ctx)`／`badge(ctx)`，都從 `ext-api.js alerts()`（同一次 engExtAlerts）取自己那一塊；`badge`＝該塊 `badge`；**讀不到要拋錯**（spec.md §4.6 2026-11-10 規則），真的沒有回 0；該塊不存在（未初始化）回 0、alerts 回空陣列。
- 句子、level、when、sub 全由後端組（4.6）；每則都帶 sub。

### 6.5 對帳單列印版（瀏覽器列印即可）

- `modules/eng-fees/print.js` 產 `<section class="eng-print">`：標題「工程費用對帳單」、店名、月份（2027 年 1 月）、第幾版、產生日、確認日、付款期限；表格「日期（星期）｜項目與明細｜金額｜同意紀錄（M/D 簽回報價單）」；合計；「金額均含稅」（M1）；備註欄留白。A4 直式，表格不跨頁切斷一列（`break-inside: avoid`）。
- `ext-style.js` 的 `@media print`：`body *{visibility:hidden}`、`.eng-print, .eng-print *{visibility:visible}`、`.eng-print{position:absolute;left:0;top:0;width:100%}`——只動模組自己的 CSS，不改平台。按「列印／存 PDF」＝`window.print()`。
- 「下載 CSV」：用後端回的數字直接組（UTF-8 BOM、逗號分隔），檔名 `對帳單-<店名>-<YYYY-MM>-v<rev>.csv`；前端不加總。
- 草稿列印時頁首加大字「草稿，尚未確認」。
- **實際做法與規矩（3F 回寫）**：對帳單明細表表頭 5 欄（日期（星期）｜項目｜數量｜單價（元）｜金額（元））——費用標題列＝日期格＋項目格（colspan 4），品項列＝空日期格＋品名＋數量＋單價＋金額，小計列＝colspan 4＋金額，合計列＝colspan 4＋金額，空列 colspan 5：**每一種列的「格數＋colspan」都要等於表頭欄數**，否則品名會掉進日期欄、金額欄整欄空白（3F-S1 修的錯）。報價確認單表頭 4 欄（項目｜數量｜單價｜金額），同樣規矩。測試逐列解析 HTML 斷言，並用欄位索引比對後端 `items[].amount`。
- CSV：文字格（店名、費用標題、品項、單位）開頭是 `=`、`+`、`-`、`@`、tab、CR 時，前面加一個單引號 `'`（避免被試算表當公式執行），再照原本規則加引號跳脫；數量、單價、金額、小計是純數字（含負數）不加，所以金額欄加總＝合計。

### 6.6 每批要動的平台登記（只動這些）

`platform/registry.js` 加一行（排在 `eng-docs` 後：eng-repair、eng-fees、eng-equip 依序）；`platform/line-icons.js` 模組與分頁圖示對照；`tools/make-icons.py`＋`assets/icons/eng-repair.png` 等；跑 `node tools/gen-preload.mjs`（更新 `platform/preload-map.js`）與 `node tools/gen-aihelp-pages.mjs`（更新 `apps-script/platform/AiHelpPages.gs`）。
**開放（每批一次）**：manifest 的 `GATE` 由 `['platform.eng-trial']` 改成 `['platform.eng-edit']` → 重跑兩支 gen → 前端部署＋同日平台後端更新（AiHelpPages.gs 是後端檔）。

---

## 7. 排程

| 事 | 放哪 | 時間 | 失敗怎麼補 |
|---|---|---|---|
| 每月產生上月對帳單草稿 | 新檔 minikit `apps/dzy-platform/eng-jobs.js`（`createEngJobs({gas, now, setTimer, log, dataDir})`，骨架照 `eng-files.js:453-490` 的 TASKS／runDue／runOnce／arm；在 `jobs.js` 跟 `engFiles` 同樣接 start、stop、health） | **每天 06:30**（避開 03:20–04:50、08:00–11:00）呼叫 `gas('engFeeMonthJob_')`；函式自己判斷「上個月做過沒」，所以 1 號沒跑到，2 號 06:30 或開機補跑會補上 | 同 eng-files：失敗 30 分鐘後重試、一天最多 6 次（重試的時間點若落進 03:20–04:50 或 08:00–11:00，順延到 30 分鐘格線上第一個禁區外的時間；開機補跑遇到禁區也不跑，等禁區結束）；`unknown_fn／not_inited` 當成「功能還沒部署」安靜成功（同 `eng-files.js:497 NOT_DEPLOYED`）；health 在每月 3 日起仍沒產生時列 soft `eng_fee_gen_late`；人工補＝工按「產生上月對帳單」（同一套規則、冪等） |
| 每日保養到期檢查 | **不設排程**〔設計補充〕 | — | 提醒是首頁讀取時用台灣今天算（4.6），不發訊息、不寫資料，排程沒有事可做；少一個會失敗的東西。日後若要發 LINE，再在 eng-jobs.js 加 TASKS 一列 |

`engFeeMonthJob_` 在試用期也會跑：產生的是 test 草稿（之後清測試資料一起清）。**按「開始正式使用」時，試用期記下的 `fee_gen:<月份>` 全部改名成 `trial_fee_gen:<月份>`**（R3 修正，2026-12-28；原本不重設，正式使用的第一份「上月對帳單」會被當成做過而不產生，要等下個月才補收）：下一次 06:30 排程就替上個月照常跑一次。跑的時候還沒有已簽回的正式費用，一樣記「做過了」，之後補簽回的照 4.2-1 收進下個月那張、或由工按「產生」。

---

## 8. 分工與檔案所有權（同一批內兩包不改同一檔）

### 8.1 第二批

| 包 | 大小 | 只准改／新增的檔 | 測試（新檔） | 驗收指令 |
|---|---|---|---|---|
| **2A 共用後端＋登記** | 中 | 新：`apps-script/platform/EngExt.gs`、`EngCalc2.gs`。改：`Eng.gs`（只限 2.3 的常數與 `engFileReadable_` 一行掛鉤）、`EngFiles.gs`（只限 `ENG_FILE_BOUND_TYPES`、`engFilesRule_` 的 video）、`Code.gs`（第二批 14＋6 支一次登記，handler 名稱照本規格）、`platform/dryrun.js`、`test/eng-world.mjs`（SRC 加 6 個新 .gs，用 `fs.existsSync` 包住，第三、四批不用再改）；minikit：`apps/dzy-platform/app.json`、`gas/*`（sync-gas.sh 產生） | `test/eng-calc2.test.mjs`（4.1–4.6 共用函式算例）、`test/eng-ext.mock.test.mjs`（開關、not_open、setup 只補不覆蓋、purge 只清該功能、undo、golive 把關、settings）、`test/eng-ext-backup-sheets.test.mjs`（三個功能建出的表全是 eng_ 開頭、第一批 engSetup 仍剛好 15 張） | `node test/eng-calc2.test.mjs && node test/eng-ext.mock.test.mjs && node test/eng-ext-backup-sheets.test.mjs && node test/eng.mock.test.mjs && node test/eng-backup-sheets.test.mjs && node test/batch-read.mock.test.mjs` |
| **2B 廠商＋報修後端** | 大 | 新：`EngVendor.gs`、`EngRepair.gs` | `test/eng-repair.mock.test.mjs`（3.1、3.2 每個擋點、跳站、退回、結案後只能備註、冪等、conflict、錯誤時全表快照不變）、`test/eng-repair-calc.test.mjs`（A1–A10、T6）、`test/eng-ext-perms.mock.test.mjs`（營、財、無權限、非管且未開放各打每一支新 action） | `node test/eng-repair.mock.test.mjs && node test/eng-repair-calc.test.mjs && node test/eng-ext-perms.mock.test.mjs` |
| **2C 前端** | 大 | 新：`modules/eng-repair/**`、`modules/eng-shared/ext-api.js`、`ext-launch.js`、`ext-pick.js`、`ext-style.js`、`assets/icons/eng-repair.png`、`test/e2e/eng_ext_backend.mjs`、`test/e2e/e2e_eng_repair.py`。改：`platform/registry.js`（一行）、`platform/line-icons.js`、`tools/make-icons.py`、`platform/preload-map.js`（gen）、`apps-script/platform/AiHelpPages.gs`（gen） | `test/eng-repair-ui.test.mjs`（畫面函式、空狀態、錯誤字、連點、manifest 用試用碼） | `node test/eng-repair-ui.test.mjs && node test/preload-map.test.mjs && node test/ai-help.mock.test.mjs && node test/manifest.test.mjs`；390／1280 截圖 |
| **2D 影片上傳**（M5，可不做；**2026-12-26 已做，分支 `eng-video`**） | 小～中 | minikit：`apps/dzy-platform/eng-files.js`（video 規則：mp4／mov、≤20,971,520 bytes；begin 就檢查大小與「檔名副檔名＝mime」；end 只驗開頭 ISO BMFF `ftyp`——box 長度 16～4096 且不超過檔案、major brand 在白名單 `isom iso2～iso6 mp41 mp42 avc1 M4V/M4VH/M4VP qt(空白) 3gp4～3gp7 3g2a～3g2c MSNV`，iPhone 錄影是 `qt  `，Android 多為 `mp42`／`isom`；總大小要等於宣告值，不符或不是影片就作廢並清暫存、回 `file_invalid`；不轉檔、不執行外部程式、不看 ftyp 以外的內容；`MIME_OF`、`REL_RE`、雲端檔名規則、本機備份 tar、`tools/eng-restore.js` 都認 mp4／mov）。dzy：`modules/eng-shared/files.js`（`kindOfFile`／`videoInfo`／`precheck` 收影片，新上傳種類 `media`＝照片或影片，只有報修建單用；`readFile` 多一個讀取進度）、`ui.js`（`uploadBox` 支援 `kind:'media'`、`maxVideo`）、`uploader.js`（第 4 支影片先擋；列上顯示影片檔名與大小、「上傳中 37／114（32%）」；`status` 多 `photoOk`／`videoOk`，建單「至少 1 張照片」只算照片）、**節流（2026-12-26 審查後）**：平台對同一個對外 IP 每分鐘 120 次、整個 /api 共用，所以影片上傳自己放慢到**每分鐘 40 段**（`VIDEO_PUT_PER_MIN`，20MB＝116 個請求約 2 分鐘），照片與 PDF 仍是每分鐘 80；讀回每段之間隔 1 秒（每分鐘 ≤60 段，單段小檔不等），遇 429 退避 2、4、8、16 秒最多重試 4 次（播放器顯示「系統忙碌，稍等再試…」），關掉播放器就中止；上傳與讀回共用同一個 429 退避函式。`modules/eng-repair/player.js`（「看影片」改頁內播放器：用平台共用 `ctx.ui.dialog`，讀取中顯示「讀取影片中… n／N」，讀完放 `<video controls playsinline>`，關閉／離開模組時收 blob 網址與記憶體；播不出來給「下載這支影片」）。`.gs` 不用改（`engFilesRule_` 的 video 早已備好）。每人每天配額照舊（300 檔、400MB＝20 支 20MB 影片），到了顯示「今天上傳的檔案已達上限…」 | minikit `test/apps/eng-files-video.test.js`；dzy `test/eng-files-video.test.mjs` | 同左逐支 `node`；minikit `test/apps/eng-files.test.js` 照過 |
| **2E 變更單廠商可挑**（可不做；**2026-12-26 已做，分支 `eng-video`**） | 小 | `modules/eng-shared/forms.js`（只限變更單表單 chg-new／chg-edit 的廠商那一格：文字框旁多一顆「從廠商名單挑」鈕（不是膠囊排），點了展開名稱格，挑一家把名稱填進文字格，仍可手打；工且報修已**正式使用**（`features.repair.live`，不是只看 open）、名單讀得到且至少一家使用中才出現；`loadVendorNames` 只讀不寫，不會觸發初始化；變更單檔案在 `eng-shared/forms.js`，`modules/eng-newstore/` 底下只有 index.js 與 manifest.js） | `test/eng-change-vendor-pick.test.mjs` | `node test/eng-change-vendor-pick.test.mjs && node test/eng-ui.test.mjs` |
| **2V 驗收** | 中 | 不改程式 | — | 第 9.1 節逐項 |

時點：**2A 第一個 commit**＝`Eng.gs`／`EngFiles.gs` 常數＋`Code.gs`／`dryrun.js`／`app.json` 全部登記＋`EngExt.gs` 的介面（`engExtEnter_`、`engExtStamp_`、`engExtSiteKey_`、`engSites_`、`ENG_EXT_FEATURES`）。2B 從這個 commit 開分支；2C 先用 5.7 的 JSON 做 `eng_ext_backend.mjs` 假後端，2B 合併後改跑真的。合併順序 2A → 2B →（2D）→ 2C → 2E。**2A 開工前先確認 `eng-engineers` 分支已合併進主線並 rebase**（它改了 `Eng.gs`、`Code.gs`、`forms.js`、`store.js`）；2E 一定排在它與 2C 之後。整套 e2e 全機一次一組、走 `bg-test.py`。
2E 不做的影響：變更單廠商維持手打，其他全部照常；變更單資料結構不動（**不在 `eng_changes` 加欄位**：舊版程式讀不到新欄位會壞，退回不安全）。

### 8.2 第三批

| 包 | 大小 | 只准改／新增的檔 | 測試（新檔） |
|---|---|---|---|
| **3A 費用後端＋登記** | 大 | 新：`EngFee.gs`（含 `engFeeTotal_`、`engStmtPlan_`、`engStmtGate_`、`engFeeAlerts_`、`engFeeMonthJob_`）。改：`Code.gs`（第三批 10＋5 支）、`platform/dryrun.js`；minikit `app.json`（gas 加 EngFee.gs、readActions 5 支）＋sync-gas | `test/eng-fee-calc.test.mjs`（C1–C4、S1–S7、P1–P4、T5、期限算例）、`test/eng-fee.mock.test.mjs`（3.3、3.4 擋點、確認後鎖定、作廢重開 rev、付款撤回、排程函式冪等）、`test/eng-fee-perms.mock.test.mjs` |
| **3K 排程** | 小 | minikit 新：`apps/dzy-platform/eng-jobs.js`；改：`apps/dzy-platform/jobs.js`（接 start／stop／health 三處） | minikit `test/apps/eng-jobs.test.js`（06:30 觸發、已做過不重做、NOT_DEPLOYED 安靜、重試 6 次、3 日起 soft） |
| **3C 費用前端** | 大 | 新：`modules/eng-fees/**`（含 `print.js`、`api.js`）、`assets/icons/eng-fees.png`。改：`registry.js`、`line-icons.js`、`make-icons.py`、preload、AiHelpPages（gen） | `test/eng-fees-ui.test.mjs`（列印版內容、CSV 欄位與 BOM、合計只顯示後端數字） |
| **3V 驗收** | 中 | 不改程式 | 9.2 |

3A 與 3K 介面只有 `engFeeMonthJob_` 的回傳形狀（5.4），可同時開工。

### 8.3 第四批

| 包 | 大小 | 只准改／新增的檔 | 測試（新檔） |
|---|---|---|---|
| **4A 設備後端＋登記** | 中 | 新：`EngEquip.gs`（含 `engNextDue_`、`engEquipAlerts_`、`engEquipCheck_`）。改：`Code.gs`（4＋2 支）、`platform/dryrun.js`；minikit `app.json`＋sync-gas | `test/eng-equip-calc.test.mjs`（N1–N8、T1–T4）、`test/eng-equip.mock.test.mjs`、`test/eng-equip-perms.mock.test.mjs`、報修連設備（同店、作廢的設備） |
| **4C 設備前端** | 中 | 新：`modules/eng-equip/**`、`assets/icons/eng-equip.png`。改：`modules/eng-repair/`（只限報修表單的「連到設備」格與 R3 的設備連結）、`registry.js`、`line-icons.js`、`make-icons.py`、preload、AiHelpPages（gen） | `test/eng-equip-ui.test.mjs` |
| **4V 驗收** | 小 | 不改程式 | 9.3 |

---

## 9. 驗收清單

共通指令：`H=~/dev/<工作樹>`；mock 測試在 dzy 工作樹跑 `node test/<檔>`；「打 action」＝`test/e2e/eng_ext_backend.mjs` 或 mock world 的 `w.post(action, payload, who)`，who ∈ 管／工（eng-edit 非管）／營／財／無權限。

### 9.1 第二批（R＝報修、V＝廠商、共通項也放 R）

- [ ] R-01 未開放：工（非管）打 engRepairList → `not_open`；管打 → ok。前端：工登入首頁**沒有**「報修派工」卡片，管有。
- [ ] R-02 營、財、無權限各打第二批 20 支 → 全部 `forbidden`（engExtMe 也是）；回應全文掃描沒有金額樣式、`0900-`、廠商名、`EW-`／`ER-` 編號（`test/eng-ext-perms.mock.test.mjs`）。
- [ ] R-03 試跑模式：前端開試跑 → 新增報修按存檔 → 顯示「試跑模式：這次沒有真的存下去」，`eng_repairs` 列數不變；讀取正常。
- [ ] R-04 試用期建的報修、廠商、處理紀錄 `test=TRUE`；正式後新建的 `test=FALSE`（就算第一批 `live` 早已是 TRUE）。
- [ ] R-05 engExtPurge feature=repair：只清 eng_vendors、eng_repairs、eng_events 的報修類 test 列與綁到它們的檔；**第一批 15 張表裡，12 張每一格前後快照相同**（實際設計：清測試資料時 `eng_log` 會多一筆操作紀錄、`eng_settings` 會多這次清除的紀錄 key〔`fpurge:repair:…`〕、`eng_files` 只動第二批綁定的檔〔報修、處理紀錄、報價〕，其餘 12 張表逐格不變）、第一批 `purge:` 紀錄不變。undo 救回後狀態原樣。
- [ ] R-06 還有 test 列時 engExtGoLive → `test_rows_left`＋各表筆數；清完再按 → live；之後 purge → `already_live`。第一批 engMe 的 `live`、`liveAt` 不變。
- [ ] R-07 部署第二批後端、**還沒初始化**時：第一批 engMe、engProjectList、engAlerts 照常（不會 not_inited）；`node test/eng.mock.test.mjs`、`eng-perms.mock.test.mjs`、`eng-files.mock.test.mjs`、`eng-backup-sheets.test.mjs`、`eng-calc.test.mjs` 全過。
- [ ] R-08 建單沒照片 → `need_photo`；只有影片 → `need_photo`；照片 1 張 → ok、檔案綁成 `repair`。
- [ ] R-09 21MB 影片 → 上傳前提示超過 20MB、後端也回 `file_too_large`；19MB mp4 → ok（M5，2D 包已做；要用手機實測：iPhone 選相簿的 .MOV、Android 的 .mp4，看上傳進度與「看影片」播放）。
- [ ] R-10 待處理直接按「廠商開始處理」不給廠商 → `need_vendor`；挑停用廠商 → `vendor_off`。
- [ ] R-11 跳站：sent 直接到 check（同天）→ doing、check 兩站同一天、事件標 skip；往前跳 → bad_state。
- [ ] R-12 退回沒寫原因 → `reason_required`；sent→wait 後 vendor 清空、sent_on 清空；時間線多一筆「退回」含原因與操作人。
- [ ] R-13 結案後 engRepairSave／Step／Back／Void → 全 `bad_state`；engRepairNote → ok。
- [ ] R-14 日期：派工日早於報修日、晚於今天 → `bad_date`。
- [ ] R-15 冪等：同一個 ER 編號重送 create → `dup:true` 不多一張；用舊 ver 改 → `conflict`＋current；同 req_id 同人重送 → 回現況。
- [ ] R-16 任一錯誤回應後，eng_* 全表快照不變（通用斷言涵蓋 14 支寫入）。
- [ ] R-17 報修店可選「尚未對應門市的新店專案」；專案之後對應門市，列表店名顯示門市名。
- [ ] R-18 首頁：待處理（影響營業）＝紅、等確認＝橘；badge＝紅＋橘則數；三個模組合計只打一次 engExtAlerts（看 network）。
- [ ] R-19 手機 390 寬：R1–R7 截圖無橫向捲動、按鈕 ≥44px、字 ≥13px、日期帶星期；連點「派給這家」只送一次。
- [ ] R-20 管在 R1 最下面看得到上線準備卡；工看不到；live 後顯示「已於 M/D 開始正式使用」。
- [ ] R-21 開放：manifest 改 `platform.eng-edit` 並部署後，工登入看得到卡片且能操作；`node test/ai-help.mock.test.mjs`（AiHelpPages 與 registry 一致）過。
- [ ] R-22 檔案讀回：工讀得到報修照片；營、財 `eng-file-get` 同一檔號 → forbidden；報修被清測試後連工也 forbidden。
- [ ] V-01 新增同名廠商（大小寫、空白不同）→ `dup_name` field name。
- [ ] V-02 停用廠商：派工選單不出現；舊報修單照樣顯示廠商名與電話；恢復使用後又出現。
- [ ] V-03 統計＝A1–A10 算例（`test/eng-repair-calc.test.mjs`），畫面 V1 顯示「派工 3 次・平均 4.0 天」。
- [ ] V-04 報價：金額送 `"38,000"` → amount_invalid；附 PDF → 綁成 vendor_quote、工點得開。
- [ ] V-05 電話 `0900-000-002` 存回來開頭 0 還在；顯示成 `tel:` 連結。
- [ ] V-06（2E 做時）變更單表單可從廠商名單挑也可手打；財看變更單仍看到廠商名；第一批 `eng-ui.test.mjs` 過。

### 9.2 第三批（F）

- [ ] F-01～F-06 同 R-01～R-06（feature=fee；營、財、無權限打第三批 15 支全 forbidden、無金額）。
- [ ] F-07 算例 C1–C4、P1–P4、S1–S7 全過（`test/eng-fee-calc.test.mjs`）。
- [ ] F-08 沒上傳簽回單 → 費用不會出現在對帳單；直接打 engStmtConfirm 夾一筆未簽回的（改資料模擬）→ `not_signed`＋hits。
- [ ] F-09 已簽回的費用 engFeeSave → bad_state；在已確認對帳單裡的費用 engFeeVoid → bad_state。
- [ ] F-10 確認後：engStmtGet 內容來自 snap；之後改單價、作廢價格版本，對帳單與費用金額不變。
- [ ] F-11 作廢重開：rev 1 作廢 → 產生同月 → rev 2、replaces＝rev 1；兩張都查得到、作廢原因與操作人在 eng_log。
- [ ] F-12 已付 → 作廢 → bad_state；撤回付款沒原因 → reason_required；有原因 → 回 confirmed。
- [ ] F-13 產生本月 → bad_month；同一天按兩次「產生上月對帳單」不會多開。
- [ ] F-14 排程：模擬 1 日 06:30 → 產生草稿、寫 `fee_gen:`；2 日再跑 → 不重做；1 日 gas 失敗 → 30 分鐘後重試；未初始化 → 安靜成功（`test/apps/eng-jobs.test.js`）。
- [ ] F-15 首頁：2/4 橘色「請在 2/5 前」、2/6 紅色；確認完消失；逾期未付出現。
- [ ] F-16 列印：F5 按「列印／存 PDF」，預覽只有對帳單（沒有側欄與首頁），A4 一頁表格不切列、金額千分位、印「金額均含稅」；草稿印「草稿，尚未確認」。CSV 用 Excel 開中文不亂碼。
- [ ] F-17 手機 390：F1–F6 截圖；明細表在 390 寬不橫向捲動（改成上下兩行排）。

### 9.3 第四批（Q）

- [ ] Q-01～Q-06 同 R-01～R-06（feature=equip；清測試只清 eng_equip 與 maint 事件，**報修的事件不動**）。
- [ ] Q-07 算例 N1–N8、T1–T4 全過。
- [ ] Q-08 有週期沒填下次保養日 → bad_request field next_due。
- [ ] Q-09 登錄保養後 next_due 照 4.5；作廢最新一筆 → 照 4.5 新規則（N9–N11）；作廢較早一筆 → bad_state。
- [ ] Q-15 設備已正式使用、廠商還是測試資料 → 設備負責廠商與保養紀錄的廠商都不准挑（vendor_off，field vendor_id）；兩邊都試用、兩邊都正式 → 可。
- [ ] Q-16 修改報修單時，設備清單還沒讀完就存檔，原本連的設備不會被清掉。
- [ ] Q-10 停用（報廢）的設備不出現在到期提醒，歷史照樣看得到。
- [ ] Q-11 報修單連到別家店的設備 → bad_request field equip_id；連同店 → 設備卡看得到這張報修、近一年報修次數 +1。
- [ ] Q-12 改提醒天數 14→30，首頁與 Q2 即時跟著變。
- [ ] Q-13 新增第三個類別（例「冷凍冷藏」）可選；停用類別後新設備選不到、舊設備照樣顯示。
- [ ] Q-14 手機 390：Q1–Q5 截圖。

---

## 10. 上線步驟與退回

### 10.1 每一批的順序

1. 該批後端 PR 合併（dzy main）→ minikit 改 `app.json`（gas、gasSource、readActions）→ `kit/bin/sync-gas.sh` → minikit push → `~/dzy-minikit/kit/bin/update-all.sh --dry-run` → `update-all.sh`（自動健康檢查、沒過自動退回）。第三批另含 `eng-jobs.js`／`jobs.js`。避開 03:20–04:50、08:00–11:00。
2. 確認第一批照常：用管帳號開「新店工程」一次（9.1 R-07）。
3. 前端 PR（manifest 用試用碼）合併 → GitHub Pages 部署。此時只有管看得到卡片；管第一次打開自動 `engExtSetup`。
4. 管用正式模式跑冒煙測試（真的寫入並讀回：建廠商、建報修、走完五站、上傳一張照片並讀回），再 `engExtPurge` → `engExtGoLive`。
5. 開放 PR：manifest 改 `platform.eng-edit`、重跑 gen-preload／gen-aihelp-pages → 前端部署＋同日平台後端更新（AiHelpPages.gs）。工程部同仁才看得到。

### 10.2 新舊混搭是否安全

| 組合 | 結果 | 安全？ |
|---|---|---|
| 舊前端＋新後端 | 舊前端沒有新模組、不打新 action；第一批 action 行為不變（只多了檔案讀取的掛鉤，只管新綁定類型） | 安全 |
| 新前端＋舊後端 | 新模組打 engExtMe 得到「不支援的操作」→ 顯示「暫時用不了，請稍後再試」；而且試用期只有管看得到卡片 | 安全 |
| 第三批前端早於第三批後端 | 同上（engExtMe 的 `features.fee.inited=false`、fee 的 action 不存在） | 安全 |

### 10.3 退回

- **後端退回上一版**：新 action 消失（回「不支援的操作」），新模組顯示暫時用不了；新表 `eng_vendors…eng_equip` 留著，舊版程式從不讀它們（`engReady_` 只看第一批 15 張、`ENG_SHEET_ORDER` 沒動），03:40 備份以 `eng_*` 排除；`eng_settings` 多出來的 key 舊版不認得、不影響；`eng_files` 裡新綁定類型的檔：舊版 `engFileReadable_` 一律讀不到（不會外流），04:30／04:40 備份照常收（只看 bound），04:50 清除不碰 bound。**沒有任何舊表加欄位或改值**，所以舊版不會被新資料弄壞。重新部署新版即恢復，資料都在。
- **前端退回**：拿掉 registry 那一行（或整個 PR revert）＝卡片消失；資料不受影響。
- **開放後想再關起來**：manifest 改回試用碼並部署（卡片只剩管）；後端 `live_*` 不必動（不能改回測試，已建的正式資料保留）。
- **影片（2D）退回**：kit 舊版不認得 mp4 → 新上傳在 end 被擋、已存的影片讀回失敗（顯示「檔案讀不到」），報修單其他內容不受影響。
- 第三批排程退回：拿掉 `eng-jobs.js` 接線即停；漏產生的月份由工按「產生上月對帳單」補。

---

## 11. 疑點（需求互相矛盾或方案有洞；每點附建議）

| # | 疑點 | 建議 |
|---|---|---|
| Q1 | D2「沿用第一批機制，按開始正式使用後同仁才看得到」：第一批其實是靠**權限碼還沒開給人**藏卡片，`live` 只決定資料是不是測試；現在同仁已有 eng-edit，平台殼又只看 manifest 的 requires（`shell.js:274-277`），所以光按後端開關擋不住卡片 | 照 6.1：試用碼 `platform.eng-trial`（不可授權、只有管符合）＋後端 `not_open`；每批開放多一個一行的前端修改（10.1 第 5 步）。替代方案：新增三個鎖碼（違反 D1）、或改平台殼支援「依後端開關藏卡片」（違反加模組只改 registry.js 的規矩）。請大腦確認可接受 |
| Q2 | 方案 158、222 寫「門市可以查自己店的單修到哪」「店長只看自己店的報修進度」，D5 定門市端不開入口 | 本批照 D5；資料已按 site 存，之後要開只需加一支「店長讀自己店」的讀取＋店長權限裁切。請主管確認是延後還是不做 |
| Q3 | 方案 221 寫「會計部只看…對帳單」，D1 定財看不到 | 照 D1；之後要開：財只讀 engStmtList／Get（不給廠商電話、費用明細另議），屬另一小批 |
| Q4 | D5「影片沿用現有檔案庫大小上限」：現有檔案庫**根本不收影片**（只收 JPEG 照片、PDF／JPEG／PNG 文件，`EngFiles.gs:97`），要加 video 種類並改 kit `eng-files.js` | 已列 M5 與 2D 包；**2026-12-26 已做**（kit `eng-files.js` 收 mp4／mov，上限 20MB 與 `EngFiles.gs` 一致） |
| Q5 | 門市資料沒有「加盟／直營」欄位，「加盟店費用」無法自動限定加盟店 | 已列 M7；長期由加盟部門資料提供這個欄位 |
| Q6 | 方案 252「工程部確認後送出」：系統不對外發送，「送出」在系統裡沒有對應動作 | 「已確認」＝可以送出；若工程部想記「哪天交給加盟主」，之後在對帳單加 `sent_on` 一格（純新增欄位，第三批上線後再加就要注意 10.3 的退回原則：只加在新表 eng_stmts 可以） |
| Q7 | 新店工程的變更單（加盟主也簽回）要不要進每月對帳單？方案沒說 | 不進：新店工程款另有「已請款」；若要進，之後讓 engStmtPlan_ 也收 eng_changes（金額與簽回已有），但會讓第一批資料被第三批讀，需另審 |
| Q8 | D5「結案後不可改」：誤按結案無法回復，只能補備註 | 照 D5；若常誤按，再加「管可取消結案（要原因）」一支 |
| Q9 | 平均完工天數用日曆天、含假日，且從「派工日」算到「完工待確認」；方案只說「平均完工天數」 | 照 4.4；若主管要看「門市報修到結案」整體天數，V2 另加一格即可（資料已有） |
| Q10 | 廠商名單的名字不會自動加進第一批「營運部看得到的字」防漏比對（第一批只比對變更單與缺失的廠商名） | 新功能只給工程部，不影響；若要更嚴，之後在 `engLeakCtx_` 加入 eng_vendors 名稱（動第一批，需另審） |
| Q11 | 單價表「工程主管維護」，但系統沒有工程主管這個身分 | 已列 M3；預設全工程部可改並留紀錄 |
