# 表單簽核｜差旅餐費（type＝travel）技術設計

- 版本：v1（2026-12-13，資深工程師出設計；只設計、不含產品程式）
- 依據：主管 12/13 回「開工」的確認頁（交辦包第 1–9 點）。本檔與確認頁衝突時以確認頁為準，衝突處列在第 12 節「需主管決定」。
- 進度與決定紀錄：同目錄 `travel-progress.md`。
- ⚠ dzy 是 public repo：本檔、程式、測試一律不寫同仁姓名、真實工號；測試用假資料（測試甲、DZY9xx）。

---

## 0. 一句話架構

金額**只在平台後端（.gs）算**，前端只顯示後端回來的算式；兩個要連外的查詢（地圖、出差單）由 **mini 的 Node 路由**做，查到的結果由 Node 寫進平台資料表（同仁碰不到），送單時 .gs 只認自己表裡的紀錄、自己重算。自強號票價做成**內建票價表檔**（從交通部 TDX 下載一次產生），送單時查表、不連外。

```
前端 送單頁 ──svc/apv-trips──▶ Node（讀 clock.db 唯讀）──runGas──▶ apv_trip_snap（出差單快照）
        ──svc/apv-geo────▶ Node（openrouteservice，金鑰只在 .env）──runGas──▶ apv_geo（查詢紀錄）＋apv_geo_cache
        ──apvTravelQuote─▶ .gs 純函式試算（讀快照、查詢紀錄、票價表、設定）  ← 只讀
        ──apvSubmit──────▶ .gs 同一支純函式重算 → 寫 apv_forms（body 帶算式、快照、費率）
```

為什麼不在 .gs 連外：平台 .gs 跑在 mini 的 Node 外殼（gasshim），**沒有 UrlFetchApp**（`dzy-minikit/kit/gasshim/services.js:15` 一碰就丟；StaffClock.gs:5 同樣說明）。既有做法就是「連外放 Node、.gs 只讀寫表」（照片 apv-file-put、打卡同步 jobs.js）。

---

## 1. 資料結構

### 1.1 apv_forms 不加欄
沿用 `APV_FORM_HEADERS`（Approvals.gs:22）。新種類 `type='travel'`，多筆明細放 `body_json`（已有欄）。理由：①舊版程式讀到不認得的 type 不會壞（第 10 節逐項驗過）；②不改表頭＝不是資料庫格式遷移；③版本證據 apv_revisions 照舊存整份 body，可回查。
`amount`＝後端算出的合計（整數元），路線與匯款都用它。
`body_json` 上限 **40,000 字**（超過回 bad_request「明細太多，請拆成兩張」）：平台每天 03:40 備份到 Google 試算表，單格上限 50,000 字（未實測是否真的整格寫入，保守設 40,000）。

### 1.2 body（同仁送進來的「輸入」）
```
{ v:1,
  date_from:'YYYY-MM-DD', date_to:'YYYY-MM-DD',      // 出差起訖日（含），最多 31 天
  desc:'出差事由摘要 1–200 字',
  items:[                                             // 0–30 筆（12/13 調整：0 筆時至少要有一天餐費核給 > 0，見 travel-progress 決定紀錄）
    {k:'drive', date, from:{text}|{lm}, to:{text}|{lm}, round:true|false, geo_id:'G…', file:'F…', note}   // 地圖查得；file＝收據照片，選填（2026-12-30）
    {k:'drive', date, from, to, round, manual_km:12.3, geo_fail_id:'G…', file:'F…', note}          // 地圖查不到 → 手填（file 同上選填）
    {k:'transit', date, mode:'hsr'|'tra'|'bus'|'taxi'|'metro', st_from:'1210', st_to:'3300', paid:300, file:'F…', note}
    {k:'park', date, paid:300, file:'F…', note}
    {k:'meal_claim', date}                            // 2026-12-16 起後端一律回 claim_no_trip／claim_has_trip，前端不再產生；只有 12-16 之前送出的舊單還帶（顯示用，第 5 節）
  ] }
```
前端送來的任何「算好的值」（km、上限、核給、合計）一律忽略。餐費（有出差單的日子）不是同仁加的明細，由後端依日期自動產生。

### 1.3 存進 body_json 的「正規化結果」（後端寫，簽核人、財務看的就是這份）
```
{ v:1, date_from, date_to, desc,
  cfg:{ ver, rate_c:450, park_cap:240, meal_amt:100, meal_min_h:6, deadline_days:30,
        nomeal_keys:[…], fare_ver:'TDX-2026-10-04' },             // 費率與上限快照（送出／再送當下）
  days:[ {date, trip:{state:'ok'|'none'|'pending'|'unavailable', fetched_at, fresh_at,
          rows:[{place, why, hours, start, end, status, store}]},
          meal:{amount, basis:'trip'|'claim'|'none', reason:'直營門市'|'未滿 6 小時'|'查無出差單'|'重複'|…, hours_counted} } ],
  items:[ 每筆＝輸入欄位 ＋ calc：
    drive   → {src:'map'|'landmark'|'manual', km10:1680, legs:2, rate_c:450, amount:1512, from_label, to_label, flags:[…]}
    transit → {cap:278|null, cap_src:'tra'|'none'|'no_fare', granted:278, flags:[…]}
    park    → {day_cap_left:240, granted:240, flags:[…]}
    meal_claim → {amount:100, flags:['no_trip_claim']} ],
  totals:{ drive, transit, park, meal, total },
  warns:[ {code:'dup_item', date, k, item, same_item, other_form, note} … ] }   // 2026-12-14：item＝這張第幾筆（0 起）、same_item＝同單哪一筆重複（沒有＝null）、other_form＝別張單號（沒有＝''）、note＝該筆備註
```
開車明細 2026-12-14 起也存 `note`（最多 100 字，同大眾運輸、停車）。
旗標（flags／warns）固定代碼與中文：`manual_km` 手填公里、`map_landmark` 用地標、`no_fare` 查無自強號區間、`cap_cut` 超過上限只給上限、`no_trip_claim` 查無出差單（同仁申請餐費）、`trip_pending` 出差單審核中、`trip_unavailable` 出差單讀不到、`trip_stale` 出差單資料超過 30 分鐘沒更新、`dup_item` 同一天同一段路重複（看備註；2026-12-14 前叫「同日同項目在別張單也有」）、`meal_dup` 這天餐費別張單已給。

### 1.4 新增四張表（只新增，不動舊表；apvSetup／setupApprovals 補建，可重跑）
| 表 | 欄 | 誰寫 | 用途 |
|---|---|---|---|
| `apv_travel_cfg` | ver, cfg_json, updated_at, updated_by | admin（apvTravelCfgSave） | **只附加不改**：每存一次多一列，最大 ver 生效＝修改紀錄本身。cfg_json 含費率、上限、餐費、不給餐費關鍵字、期限天數、地標清單（含座標） |
| `apv_trip_snap` | emp, date, fetched_at, state, fresh_at, rows_json | Node（runGas apvTravelSnapPut_） | 每人每天最新一次出差單快照（upsert） |
| `apv_geo` | id, owner, at, from_text, to_text, from_key, to_key, from_label, to_label, meters, status, err | Node（runGas apvTravelGeoPut_） | 每次查距離的紀錄；送單 geo_id 指向這裡 |
| `apv_geo_cache` | key, kind, value_json, at | Node（同上） | 地址→座標（kind pt）、座標對→公尺（kind rt）快取 |

設定預設值寫在程式常數（表是空的時候用），**沒有人存過設定前不寫任何列**。

### 1.5 開關
Script Property `APV_TRAVEL_ON`（mini `.env` 的 `GAS_PROP_APV_TRAVEL_ON`，app.json props 要加一列）：只有值恰好是 `'1'` 才開放「新送」travel。關掉時：送單頁不出現這個種類、apvSubmit 拒絕；**已存在的 travel 單照常簽核、匯款、推損益、再送**（再送不看開關，同既有 expense 的做法）。這是第一層「退回」。

---

## 2. 誰來算、放哪、退路

### 2.1 分工
| 事情 | 放哪 | 理由 |
|---|---|---|
| 所有金額、上限、餐費判斷、合計、路線 | `.gs` 新檔 `ApprovalTravel.gs`（純函式，不讀表）＋ Approvals.gs 的接線 | 跟 ApprovalRoute.gs 同模式，node vm 可測；送單與試算共用同一支 |
| 自強號票價表 | `.gs` 新檔 `ApprovalTravelFare.gs`（產生檔，不手改） | 不連外、不要金鑰、結果固定 |
| 查距離 | mini Node 路由 `POST /platform/svc/apv-geo` | .gs 不能連外；金鑰只在 mini .env |
| 查出差單 | mini Node 路由 `POST /platform/svc/apv-trips` | 要讀 `~/dzy-clock-data/clock.db`（唯讀），.gs 讀不到別的資料庫 |

前端**不複製**計算邏輯（不像 amount.js 前後各一份）：送單頁每次改動 0.5 秒後呼叫 `apvTravelQuote`（只讀 action）顯示後端算式。少一份要逐字同步的程式。代價：每次改動多一個請求（mini 上一次 < 1 秒）。

### 2.2 金鑰
- `ORS_API_KEY` 放 `~/dzy-minikit/apps/dzy-platform/.env`。名稱含 KEY，env-set.sh 會拒絕 → 由主管用 Pkg B 提供的 `set-ors-key.js`（不回顯輸入、先備份、只改一行、不印值）輸入，再 `update-all.sh --restart dzy-platform`。
- 不進版控、不進前端、不進 log（apv.js 既有 log 已過 scrub；新路由連外網址不帶金鑰進 log，金鑰放 HTTP header `Authorization`）。

### 2.3 openrouteservice 呼叫
- 地址→座標：`GET https://api.openrouteservice.org/geocode/search?text=<同仁填的文字>&boundary.country=TW&size=1`。只接受 `layer` 為 `venue`／`address`／`street` 且 `confidence ≥ 0.8` 的結果（門檻未確認，上線後依實測調）；只到鄉鎮、縣市層級＝「找不到」。
- 距離：`POST /v2/directions/driving-car`，取 `routes[0].summary.distance`（公尺）。汽機車同一個 profile（主管定案不分汽機車；機車不能上國道，實際機車路線可能較長或較短，已知差異）。
- 公里：`km10 = round(meters / 100)`（取到 0.1 公里，四捨五入）。
- **送出去的只有**：同仁在這張單填的起點、終點文字（或地標座標）。不送姓名、工號、人員檔地址。
- 逾時：每次呼叫 8 秒；一次查詢（最多 2 次地址＋1 次距離）總計 20 秒。
- 額度：Node 在 `<dataDir>/apv-geo-quota.json` 記每日次數；全公司每日上限 1,500 次（路線每日 2,000／每分鐘 40 是大腦先前查的官方 plans 頁；12-13 我抓該頁只拿到登入殼，**未再確認**；地址查詢額度未確認，先共用同一上限；上限做成 .env 可調）、每人每日 40 次（快取命中不算）；每分鐘超過 30 次的請求排隊。
- 快取：地址文字（去空白、全形轉半形）→座標，永久；座標對（取到小數 5 位）**單向**→公尺，保存 365 天。同一段路每次金額相同；A→B 與 B→A 分開存（單行道可能不同）。

### 2.4 退路（不可靜默吞掉）
| 狀況 | apv_geo.status | 畫面 | 能不能送 |
|---|---|---|---|
| 地址找不到 | `not_found` | 「地圖找不到這個地址：可改選地標，或手填公里數（簽核人會看到標記）」 | 可：改選地標（重查）或手填公里 |
| 服務不通、逾時 | `unavailable` | 同上，文字換成「地圖服務暫時不通」 | 可：手填公里 |
| 額度用完 | `quota` | 同上，「今天的地圖查詢額度用完」 | 可：手填公里 |
| 沒設金鑰 | `unavailable` | 同上 | 可：手填公里；health 亮 `apv_geo_off` |

**手填公里的防呆**：必須帶一筆「同一個人、同樣起訖文字、狀態不是 ok」的 `geo_fail_id`（後端驗），也就是真的查過而且失敗才能手填；公里數 0.1–500、取到小數 1 位；金額仍由系統 `公里 × 費率 × 趟數` 算，同仁改不了金額。單上旗標 `manual_km`。
**地標**：admin 在設定頁維護（名稱＋座標，座標可在設定頁用地圖查出後人工確認再存）；同仁選地標＝不做地址查詢，只查距離，旗標 `map_landmark`（只是說明來源，不算異常）。程式裡**不內建任何座標**（座標沒人確認過，不憑印象寫）。

---

## 3. 自強號票價來源

### 3.1 查到的事實（2026-12-13）
- 交通部 TDX `GET https://tdx.transportdata.tw/api/basic/v2/Rail/TRA/ODFare?$format=JSON`：**不帶金鑰也回 200**，一次回全表 57,841 筆（241 站、雙向），每筆 `Fares[]` 有 `TicketType:'成自'`（成人自強）。全表每一對都有成自票價、同站對雙向票價一致（0 筆不對稱）。
- v3 同一份資料 `EffectiveDate 2026-10-04`、`UpdateTime 2026-11-27`（票種改成代碼，代碼對照未確認，所以用 v2）。
- 抽查（v2，成自）：臺北–新竹 253、新竹–臺中 278、臺北–臺中 500、新竹–竹北 34、新竹–苗栗 115。**未跟台鐵官網票價查詢逐筆對過（未確認）**。
- TDX 匿名存取的次數限制與資料授權條款：**未確認**（我們只在產生票價表時下載一次，不在送單時連）。

### 3.2 做法（首選：內建票價表，不需主管申請任何東西）
- `tools/tra-fare-build.mjs <下載的 json 檔>` → 產生 `apps-script/platform/ApprovalTravelFare.gs`：
  - `APV_TRA_FARE_VER`（例 `'TDX-2026-10-04'`，取 EffectiveDate；v2 沒有就用下載日）
  - `APV_TRA_STATIONS`＝`[[站代碼, 站名], …]`（241 筆，照代碼排序）
  - `APV_TRA_FARE_PACK`＝上三角矩陣，每格 3 位 36 進位字串（約 87KB）；`apvTraFare_(a, b)` 回整數元或 null。
  - 產生時自檢：雙向一致、每對都有值，否則失敗不產生。
- 測試固定 5 組抽查值（上列）；之後票價調整＝重跑工具、看差異、走一般上線流程。
- 下載指令放在工具檔頭註解（`curl -s --compressed '…ODFare?%24format=JSON' -o <暫存>`），下載檔不進版控。

### 3.3 套上限的規則
- 高鐵、台鐵、客運、計程車：同仁從 241 站選「最近的火車站」當起站與迄站 → `cap = apvTraFare_(起, 迄)`；`granted = min(實付, cap)`；超過加旗標 `cap_cut`。
- 捷運、公車（`metro`）：不套上限，`granted = 實付`，要收據。
- **起站＝迄站**（市區短程計程車、客運）或查不到區間：`cap_src:'no_fare'`，`granted = 實付`、旗標 `no_fare`（給簽核人判斷）。→ 這條是我補的退路，列在第 12 節請主管確認。
- 每筆是**單程**（一張票根一筆）；來回請加兩筆。實付 1–100,000 整數元。

---

## 4. 出差單比對

### 4.1 身分對應
平台 `staff_clock` 分頁（StaffClock.gs:20、CLK_MAP_BASE:25）：`emp_no`（DZY…）↔ `store_code`＋`emp_id`。取該人 `state='confirmed'` 的**所有**對照（含已停用名冊列：過去的出差單仍要查得到）。
店代碼轉 clock.db：平台 `gf` ＝ clock.db 的 `''`（空字串；`mala-clock-relay/server/lib/config.js:11 normCode`），其餘相同（mztjs、mztgf、mztlzl、mztmc、mztrg、mztwx、hq、cf）。
- 總部同仁：對照在 `hq`（總部打卡），出差單也在那裡。
- 跨店支援：查「這個人所有已確認對照」，在哪家店有帳號就查哪家；沒有對照的店查不到（標 `none`）。
- 沒有任何確認對照的人：`state:'none'`，畫面「找不到你的打卡帳號對照，出差單帶不進來」。

### 4.2 讀法（Node 路由 `apv-trips`）
1. `runGas('apvTravelAuth_', token)` → `{emp, accounts:[{store, emp_id}]}`（只回**本人**；不收前端傳的工號）。
2. `new DatabaseSync(CLOCK_DB_PATH, {readOnly:true})`＋`busy_timeout 2000`（同 `mala-clock-relay/server/lib/duty-worker.js:441` 的做法；R 線契約 `~/dzy-mini-playbook/docs/clock-to-mini/contracts/r-line.md`）。
3. `SELECT store, day, req_id, status, data FROM g_requests WHERE store=? AND emp_id=? AND day BETWEEN ? AND ?`，只留 `data.kind='trip'`。
4. 每筆只取：`date(前 10 字)`、`hours`、`start`、`end`、`status`、地點與事由（`reason` 用 `/^地點：(.*?)；事由：(.*)$/` 拆；拆不開整段當事由、地點空白）、店名。**不回** name、decided_by、proxy_by、附件。
5. 新鮮度：`g_rows_meta` 該店 `sheet='requests'` 的 `pulled_at`，取所查各店最舊的一個＝`fresh_at`（R 線約每 10 分鐘帶一次，核定動作後立刻帶）。
6. `runGas('apvTravelSnapPut_', emp, from, to, days)` 寫快照，回給前端。
7. 讀不到 clock.db（檔案不在、鎖住、表不存在）→ 每天 `state:'unavailable'`，照樣寫快照（簽核人看得到「當時讀不到」），health 亮 `apv_trip_off`。

實測（2026-12-13 03:13，唯讀）：clock.db 9 家店都有 requests 副本、最後拉回 03:08；出差單 198 筆，**每筆都有時數**（有起訖 88 筆、只填時數 110 筆；時數 0.25–8，打卡端上限 8 小時）；`grp`（一天兩段）目前 0 筆。

### 4.3 權限
- `apv-trips` 只查 token 本人；日期範圍最多 31 天、只能查今天往前 `deadline_days+31` 天內（防大量撈資料）。
- 快照存在 body_json 後，看得到這張單的人（送件人、簽核候選人、財務承辦、platform.remit、人資、admin——既有 apvCanView_ 規則，Approvals.gs:369）就看得到這幾天的出差單地點、事由、時數。這是確認頁 3A「帶入並提醒、標給簽核人看」的必然結果，**不新增任何人能查別人出差單的入口**。第 11 節紅燈 2 有列。

### 4.4 快照時效
`apvTravelQuote`／`apvSubmit` 讀 `apv_trip_snap`：某天沒有快照、或 `fetched_at` 超過 2 小時 → 回 `trip_refresh`，前端自動重打 `apv-trips` 再試一次（第二次仍失敗才顯示錯誤）。`fresh_at` 比 `fetched_at` 早 30 分鐘以上 → 旗標 `trip_stale`（照樣可送）。
已送出的單不會回頭更新快照（送出後出差單被作廢，單上仍是送出當時的樣子；第 13 節風險 R3）。

---

## 5. 餐費判斷（白話規則＋手算）

### 5.1 白話規則
對出差起訖日內的**每一天**各判一次：
1. 當天沒有「已核准」的出差單 → 不給。狀態 `none`（查無）、`pending`（只有審核中的）、`unavailable`（讀不到）。
   **2026-12-16 改（主管原話「如果查無出差單就不能申請餐費」）**：這三種日子**同仁不能再申請餐費**（原本可加 `meal_claim`、旗標 `no_trip_claim`、由簽核人整張判斷；Q5 的 A 案作廢）。送單內容若仍帶 `meal_claim`（舊前端快取、手改請求）→ 後端回 `claim_no_trip`（試算與送單同一支，同仁在畫面上看得到原因；不靜默忽略），餐費一律 0。要餐費：先補出差單，核准後回來送單，由系統依第 2–3 點判斷。12-16 之前已送出的單照舊（帶 `meal_claim`／`no_trip_claim` 的標記仍顯示）；退回後再送、舊草稿重新打開時，前端把舊的申請丟掉並提醒一句。
2. 有已核准的出差單 → 把當天每一張已核准出差單分成「直營地點」與「非直營地點」：地點文字（去掉半形、全形空白）含任一個「不給餐費關鍵字」＝直營；**地點空白也算直營（不給）**（沿用舊薪資 `payTripNoMealPlace_` 的寫法）。
3. 當天「非直營地點」的出差時數加總 ≥ `meal_min_h`（6）→ 給 `meal_amt`（100）。某張出差單時數空白或 0 → 當成整天（直接算滿足）。
   2026-12-14 外部審查（很少見②）補明：「空白或 0」＝`null`／沒有這欄／空字串／數值恰好 0（含 `'0'`、`'0.0'`）；負數、非數字（含只有空白的字串、`'6h'`）、超過 24 → 回錯 `trip_bad`（不當成沒填）。時數**不先四捨五入再比**：各段原始值相加後無條件捨去到百分之一小時再比門檻（5.99／5.995／5.999 → 未滿；6 → 滿；0.004 不是 0、不當整天）。→ 一天兩段一直營一非直營時怎麼算，列第 12 節請主管確認；目前 198 筆裡 0 筆是兩段。
4. 有已核准出差單但不符合（全部直營、或未滿 6 小時）→ 不給，**也不能加申請餐費**（規則明確，不交給簽核人）。畫面寫原因。
5. 同一人同一天的餐費在別張「簽核中／待出帳／已結案／例外」的差旅單已給過 → 這張 0 元、旗標 `meal_dup`（系統自動產生的錢不重複給）。被退回、撤回、作廢的單不算。

不給餐費關鍵字預設：`光復、金山、六張犁、瑞光、美村、文心、總部`（舊薪資 6 個＋文心；放設定，admin 可改）。出差到央廚：關鍵字不含央廚 → 有補助（照舊規範）。

### 5.2 手算對照（費率快照 rate 4.5、停車上限 240、餐費 100、門檻 6 小時）
| # | 情境 | 手算 | 結果 |
|---|---|---|---|
| M1 | 已核准，地點「頭份尚順店」，8 小時 | 非直營 8 ≥ 6 | 100 |
| M2 | 已核准，「台中美村」，8 小時 | 含「美村」＝直營 | 0（不能申請） |
| M3 | 已核准，「頭份」，5.75 小時 | 5.75 < 6 | 0（不能申請） |
| M4 | 已核准，「頭份」，6 小時（邊界） | 6 ≥ 6 | 100 |
| M5 | 已核准，「竹北喜來登」，時數空白 | 空白＝整天 | 100 |
| M6 | 查無出差單、同仁沒申請 | — | 0 |
| M7 | 查無出差單、帶「申請餐費」（12-16 起不能申請） | 設定餐費 | 回錯 claim_no_trip，餐費 0（原本 100＋no_trip_claim） |
| M8 | 只有審核中出差單、帶「申請餐費」（12-16 起不能申請） | — | 回錯 claim_no_trip，餐費 0（原本 100＋no_trip_claim＋trip_pending） |
| M9 | 地點「台中美村、央廚、頭份」8 小時 | 含「美村」＝直營（舊規則同樣判法） | 0 |
| M10 | 地點空白、8 小時 | 空白＝直營 | 0 |
| M11 | 12/16 頭份 8h、12/17 查無 | 12/16＝100；12/17＝0 | 合計 100 |
| M12 | 同一天別張差旅單（簽核中）已給餐費 | 重複 | 0，旗標 meal_dup |

---

## 6. 其他金額規則與手算

### 6.1 開車騎車
`amount = floor((km10 × rate_c × legs + 500) / 1000)`（整數運算，四捨五入到元；rate_c＝每公里費率×100，4.5→450；legs 單程 1、來回 2）。
| # | 情境 | 手算 | 結果 |
|---|---|---|---|
| D1 | 地圖 168.0 km 來回（確認頁示意） | 1680×450×2=1,512,000 → 1512.0 | 1,512 |
| D2 | 23.4 km 單程 | 234×450=105,300 → 105.3 | 105 |
| D3 | 23.5 km 來回 | 235×450×2=211,500 → 211.5 進位 | 212 |
| D4 | 地圖失敗，手填 30.0 km 來回 | 300×450×2=270,000 | 270，旗標 manual_km |
| D5 | 送出後 admin 把費率改 5 元 | 已送出的單照快照 4.5 不變；被退回後再送用 5 元重算 | — |

### 6.2 大眾運輸（每筆單程）
| # | 情境 | 手算 | 結果 |
|---|---|---|---|
| T1 | 台鐵 新竹→臺中 實付 300 | 上限 278 | 278，旗標 cap_cut |
| T2 | 台鐵 新竹→臺中 實付 250 | 250 < 278 | 250 |
| T3 | 高鐵 新竹→臺北 實付 290 | 自強 臺北–新竹 253 | 253，cap_cut |
| T4 | 捷運 實付 45 | 不設上限 | 45 |
| T5 | 計程車 新竹→新竹（同站） 實付 180 | 查無區間 | 180，旗標 no_fare（第 12 節待確認） |

### 6.3 停車（每日合計上限）
同一天所有停車明細照輸入順序分配：`left = park_cap − 這天別張有效差旅單已核給的停車`；每筆 `granted = min(paid, max(left,0))`，`left -= granted`。
| # | 情境 | 結果 |
|---|---|---|
| P1 | 一筆 300 | 240，cap_cut |
| P2 | 同天 150＋150 | 150＋90＝240，第二筆 cap_cut |
| P3 | 同天 100，另一張簽核中的單那天已核給 200 | left 40 → 40，cap_cut |
| P4 | 12/16 200、12/17 200（跨天） | 各自上限，共 400 |

### 6.4 整張
- 合計＝四類小計相加；合計必須 1–10,000,000（`apvCalcAmount_` 既有上限），0 元不能送（「這張單沒有可核給的金額」）。
- 確認頁示意：D1 1,512＋P1 240＋M1 100＝**1,852 元** → 核決第 1 級（≤5,000）。
- **同一段路重複（2026-12-14 外部審查 B1，大腦決定；取代原本「別張只提醒、照算」）**：
  - 「同一段路」＝同一人、同一天、同一種交通、同一個**有方向**路段（`apvTravelItemLegs_`）：開車用 `apvTravelPlaceKey_` 的起訖鍵，單程 A→B 是一個路段、來回是 A→B 與 B→A 兩個路段；大眾運輸是「種類＋起站→迄站」。兩筆共用任一路段就算重複。
  - 所以：來回 vs 同一個來回、來回 vs 同向或反向單程、A↔B 來回 vs B↔A 來回、同向單程兩筆 → 重複；**A→B 單程＋B→A 單程兩筆＝正常去回，不算**；大眾運輸反方向不算、種類不同不算；不同天不算。
  - 範圍：這張單前面的明細（單內），以及本人其他「簽核中／待出帳／已結案／例外」的差旅單（跨單；退回、撤回、作廢的不算；再送時原單自己不算）。停車不適用（已有每日上限）；申請餐費不適用（另有 claim_dup、meal_dup）。
  - 重複的那筆（單內是後面那筆）**一定要填備註**說明為什麼有第二趟；沒填 → 回錯 `dup_need_note`（不能送；該筆 calc＝null、不進合計）；有填 → 照算，該筆旗標 `dup_item`、整張 `warns` 一筆（帶備註），進 `warn_n`、卡片與明細黃色提示、簽核人看得到備註。備註只有空白＝沒填。
  - 捷運公車（`metro`）**不查重**（2026-12-14 大腦決定，常數 `APV_TRAVEL_METRO_DUP`＝false）：沒有起訖站、無法分辨是否同一段，但每一筆都必須附各自的收據，同一張照片用兩筆本來就回 `file_dup`，所以不另外要求備註。改 true＝同一天第二筆起一律要備註（開關保留，預設關）。
- 日期：每筆明細日期要在起訖日內；起訖日都 ≤ 今天（台北）；起日 ≥ 今天 − `deadline_days`（30）；起訖最多 31 天。**再送**（被退回後改完再送）的期限改用原單 `created_at` 那天往前算（被退回不該讓人超過期限送不了），**但只限同一趟**（2026-12-14 外部審查 B2，大腦決定）：這次的起訖日要整段落在原單**第 1 版**（`apv_revisions` rev 1，就是 created_at 那次送出的版本）的起訖日內；有任何一天超出、或讀不到第 1 版 → 整張用今天當基準（等同新送）。取第 1 版而不取歷次版本的聯集：後來版本多出來的日子，是用那一版自己送出當天算的期限，跟 created_at 無關。試算帶原單 id 時同一套規則。
- 收據：transit、park 每筆**必須**剛好 1 張照片（`file`），drive 選填 0 或 1 張（2026-12-30；帶了就同樣查重、綁在單上、不影響金額），meal_claim 不能附；照片總數＝需要收據的筆數＋有附的開車筆數，上限 30（不受 `APV_FILE_MAX_PER_FORM=5` 限制，apvCheckGroups_ 要改成依種類給上限）。
- 誰能送：只能送自己的（後端用 token 的人當 sender；body 不收送件人）。已開通同仁才能送（既有規則）。

---

## 7. 簽核、匯款、損益、匯出

### 7.1 簽核與撥款（確認頁 5A）
確認頁說「沿用費用請款」。系統裡 2026-11-18 起「費用請款」已拆成個人代墊／單位請款，**同仁先付、公司還錢的現行做法＝個人代墊 advance**。travel 完全比照 advance：
- 加進 `APV_TYPES`、`APV_PAY_TYPES`、`APV_REMIT_TYPES`（ApprovalRoute.gs:11、13、14），`APV_HANDLER_DEPT.travel='fin'`（:15），`APV_TYPE_NAME.travel='差旅餐費'`（Approvals.gs:42），`APV_SUBMIT_TYPES` 依開關動態加（:41）。
- 路線：核決權限表 `spend` 四級（依合計）→ 財務部主管 → 匯款清單出帳（標記已匯款＝結案），本人在權限內＝本人核准，全部沿用 apvBuildRoute_（ApprovalRoute.gs:317）。
  - **2026-12-15 起此行只在 `APV_ROUTE_V2_ON` 不是 `1` 時成立**；開關＝`1` 時差旅改照個人代墊第二版核決表逐關簽（2,000／5,000／10,000 三個級距到區經理或督導／總監／執行長／總經理）、簽完直接進匯款清單、不經財務部主管，見文末補充與 `adv-matrix.md` 第 10 節。
- 匯款清單（apvRemitRow_，Approvals.gs:1754）：date＝起日、date_label「出差日」、payee＝送件人（同 advance）、self_pay true、category 顯示「差旅餐費」、desc＝事由摘要；多回 `travel:{drive,transit,park,meal}`。

### 7.2 損益
`apvPnlItemOf_`（Approvals.gs:1437）加 travel：store 照送件人單位（APV_PNL_UNIT_STORE，現行），月份＝**起日的月份**（一張單只推一列，apv_pnl 以 form_id 為鍵），科目預設 **A105 請款-交通**（損益模板 v7 唯一相近的科目；餐費歸哪個科目列第 12 節請主管確認）。

### 7.2b 單位沒有損益對照的差旅單（2026-12-14 外部審查 B3，大腦決定）
推送規則不變（單位不在 `APV_PNL_UNIT_STORE` → 不推），但不可靜默：
- `apvPnlStat_`：結案（done）的差旅單單位沒有對照 → 回傳多 `no_store: N`（全部筆數；沒有這種單時不出現這欄，形狀與以前相同）；結案 30 天內（`APV_TRAVEL_NOSTORE_ALERT_MS`）的另列進 `problems`：`{form_id, state:'failed', tries:0, last_code:'NO_PNL_STORE', aged:false, no_store:true}`。mini（apv.js）照既有機制處理：每張寫通知匣一次（標題「請款入損益失敗：單號」、內文錯誤碼 NO_PNL_STORE）、health 亮 `apv_pnl_problem`；超過 30 天不再列（避免 health 永遠紅），只留下面兩處註記與 `no_store` 總數。
- 匯款清單：該列 `pnl_state:'no_store'`、`pnl_text:'未入損益：這個單位沒有損益表對照，差旅款不會自動進損益，請會計手動入帳'`（紅字，待出帳時就看得到）。
- 匯出：表單簽核匯出列多 `pnl_note`（同上文字）、匯款清單匯出用 `pnl_text`；兩份 CSV **不加欄**，註記接在「說明」欄後面（`說明【未入損益：…】`）。
- 既有單種（個人代墊、單位請款、費用請款）單位沒有對照時照舊靜默略過、不加註（原設計「不在表內一律不推」），本次不改。

### 7.3 匯出
- 表單簽核「全部單據 → 匯出 CSV」（handleApvExport_ Approvals.gs:1134＋前端 lib.js `CSV_COLUMNS`）：多 4 欄「開車騎車、大眾運輸、停車、餐費」，只有 travel 有值；類別「差旅餐費」；說明＝事由摘要。
- 匯款清單 CSV（modules/remit/lib.js:107 欄位表）：多同樣 4 欄。

---

## 8. 畫面

### 8.1 送單 › 差旅餐費（手機為主；照確認頁示意）
1. 選「差旅餐費」（開關關閉時不出現）。
2. 出差起日、迄日（預設今天；改了就打 `apv-trips`）→ 每天一張小卡：「已帶入出差單：已核准　地點…　事由…　8 小時」／「查無出差單，不能申請餐費；請先補出差單（LINE 申請），核准後再回來送單」（2026-12-16 起沒有勾選框）／「出差單審核中」／「讀不到出差單」；最下面一行灰字「出差單資料更新於 HH:MM」。
3. 事由摘要（預設帶第一張出差單的事由，可改）。
4. 「＋ 交通」「＋ 停車」：
   - 交通：選日期、種類（自行開車騎車／高鐵／台鐵／客運／計程車／捷運公車）。
     - 開車騎車：起點、終點（2026-12-14 起：有啟用中地標時各是一個下拉——「請選擇地點」、全部啟用地標、「其他地點（自己輸入地址）」，選其他才出現文字框「請輸入完整地址」；沒有啟用地標時維持文字框；送後端形狀不變 {lm}／{text}；原地標已停用要重選）、單程／來回 → 按「查距離」→ 顯示「地圖找到：<label>」與「168.0 公里 × 2 × 每公里 4.5 元＝1,512（系統算，不能改）」。失敗 → 出現「選地標」或「手填公里數」欄位與紅字說明。收據照片（選填，1 張）。
     - 其他：起站、迄站（241 站可打字篩選的下拉）、實付金額、拍票根（1 張）→ 顯示「自強號上限 278，核給 278」。捷運公車不出現起訖站。
   - 停車：日期、實付、拍收據（1 張）、備註 → 顯示「實付 300，上限 240，核給 240」。
5. 餐費列由系統自動出現，不能刪、不能改；每列一句原因。
6. 合計、「送出後依合計金額自動決定簽到哪一級」＋路線預覽（apvTravelQuote 一併回）。
7. 送出鍵在試算有錯（缺收據、日期超過期限、地圖未查）時不能按，錯誤就近顯示。後端仍全部重驗。
草稿：沿用 localStorage 草稿（加進 DRAFT_TYPES），不存照片檔號（既有規則）。

### 8.2 我的單、待我簽、待我辦、全部單據
卡片（cards.js cardHtml）照舊顯示單號、種類「差旅餐費」、合計；有任何旗標時加一個黃色 tag「有 N 項要注意」。展開明細（bodyHtml 新分支，抽到新檔 `travel-cards.js`）：
- 每天一段：日期、出差單（地點／事由／時數／狀態／資料時間）、餐費＋原因。
- 每筆一列：項目、金額（右對齊）、第二行算式（例「地圖 168.0 公里 × 2 × 4.5」「實付 300，自強號上限 278，核給 278」），旗標以 tag 顯示中文。
- 最後：四類小計、合計、費率快照（「本單費率：每公里 4.5 元、停車每日 240、餐費 100、滿 6 小時；票價表 TDX-2026-10-04」）。

### 8.3 設定頁
manifest 加分頁 `{id:'tcfg', name:'差旅設定', requires:['platform.permex']}`（＝只有 admin，同核決權限 thr，排在它後面）。內容：每公里費率、停車每日上限、餐費金額、餐費門檻時數、送單期限天數、不給餐費關鍵字（一行一個）、地標清單（名稱、緯度、經度、啟用；「用地圖查座標」按鈕只把結果填進欄位，要人按存檔）；另有「一次貼上多筆」（2026-12-14：文字框每行「名稱,緯度,經度」，半形逗號、全形逗號、Tab 都可，空白行略過；範圍規則同單筆；任何一行有錯整批不加入並指出第幾行，與清單同名當錯誤不覆蓋；全部正確才加進畫面清單（啟用）並提示「還沒儲存」，仍走原本的確認框與版本檢查；純函式 `parseLandmarkPaste`，測試 `test/apv-travel-lm-paste.test.mjs`、`test/e2e/e2e_apv_travel_lm_paste.py`）；存檔帶 `expected_ver`；下方「修改紀錄」列最近 20 版（誰、何時、改了哪些欄位前→後）。

### 8.4 手機寬度
390／375／320 寬沒有橫向捲動；明細表用既有 `.table-wrap`；站名下拉在 320 寬可用。

---

## 9. 新 action 與內部函式（契約）

| 名稱 | 種類 | 權限 | 形狀 |
|---|---|---|---|
| `apvTravelCfgGet` | 讀（dryrun READ、minikit readActions） | 已登入；`log` 只給 admin | `{on, cfg, landmarks:[{id,name}]（同仁版不含座標）, stations:[[id,name]], fare_ver, log?}` |
| `apvTravelCfgSave` | 寫（MUTATING） | `c.isAdmin` | `{expected_ver, cfg}` → 驗範圍：費率 0.01–100（最多 2 位小數）、停車 0–100,000、餐費 0–10,000、門檻 0–24、期限 1–365、關鍵字 0–50 個每個 1–10 字、地標 ≤200 筆座標在台灣範圍（緯 21.8–25.4、經 119.3–122.1） |
| `apvTravelQuote` | 讀 | 已開通同仁 | `{body, id?}`（id＝再送時的原單）→ `{calc（同 1.3）, amount, errors:[{path,code,msg}], route:{steps,handler}}`；不寫任何表 |
| `apvSubmit`／`apvResubmit` | 寫（既有） | 既有 | type `travel`；body 同 1.2 |

jobs 專用（**不進 Code.gs 分派表**，同 apvFile*_）：
- `apvTravelAuth_(token)` → `{emp, accounts}`；不是已開通同仁回 forbidden。
- `apvTravelSnapPut_(emp, days)`（在 apvWithLock_ 裡）。
- `apvTravelGeoPrep_(token, from, to)` → `{emp, from:{key,text,lat?,lng?,label?}, to:{…}, cached_meters?}`（地標換座標、讀快取）。
- `apvTravelGeoPut_(emp, rec, cacheRows)` → `{id}`（在鎖裡；寫 apv_geo＋apv_geo_cache）。

Node 路由（`kit` 掛在 `/platform/svc/<name>`，限流與 /api 同桶；都不標 readOnlySafe）：
- `apv-trips` `{token, from, to}` → `{ok, data:{days:[{date, state, rows}], fresh_at}}`
- `apv-geo` `{token, from:{text}|{lm}, to:{text}|{lm}}` → `{ok, data:{geo_id, status, km10?, from_label, to_label}}`
- 試跑模式（`?dryrun=1`）：照 photo.js 上傳的既有做法處理（寫的是查詢紀錄與快取，不是單據）。

---

## 10. 退得回來嗎（紅燈 6 的逐項檢查）

上線分兩步：**A＝程式上線、開關關**；**B＝主管設好金鑰與地標、第一筆真實送單後開開關**。

### 10.1 第一層退回：關開關（不動程式）
`GAS_PROP_APV_TRAVEL_ON` 改 0 → `update-all.sh --restart dzy-platform`。不能新送；已送的照常走完（簽、匯款、損益、匯出）。不留錯資料。

### 10.2 第二層退回：程式退到「A 之前」那一版（有 travel 單之後）
逐項檢查舊版（origin/main 7d22696）讀到 `type='travel'` 的列：
| 舊版位置 | 行為 | 會不會壞別的單 |
|---|---|---|
| apvReadForms_／apvParseForm_（Approvals.gs:146、168） | 照讀，type 只是字串 | 不會 |
| 我的單／待我簽／全部單據（apvFormView_:427、前端 cardHtml） | 種類顯示原文 `travel`、明細空白（bodyHtml 落到 `return ''`） | 不會 |
| 簽核 apvDecide（路線存在 route_json；apvAdvance_ 不看 type） | 照常可核准／退回 | 不會 |
| 待我辦 apvCan_.handle（:415）、handleApvTodo_（:1080） | **travel 不在舊 APV_REMIT_TYPES → 財務承辦會在「待我辦」看到並能按「承辦處理」結案**，不經匯款清單、沒有 apv_remit 列 | 不壞別的單，但這張會繞過匯款清單 |
| 匯款清單 apvRemitForms_（:1786） | 不列 travel → 財務看不到、無法標記已匯款 | 不會 |
| 推損益 apvPnlClaimIn_（:1474）、apvPnlStat_（:1621） | 不在舊 APV_PAY_TYPES → 跳過 | 不會 |
| 匯出 handleApvExport_（:1155） | 跳過 travel（月報少這些單） | 不會 |
| 再送 apvNormalize_ | 回「type 不合法」→ 被退回的 travel 單改不了 | 不會 |
| 撤回、作廢、改派 | 照常 | 不會 |
| 每日彙整 apvDigest_（:1367） | 名稱顯示 `travel` | 不會 |
| 新四張表 | 舊版不讀 | 不會 |
結論：**舊版不會壞其他單的清單、匯出、損益推送**；但退到舊版期間，travel 單「看不懂、付不了款、可能被承辦處理繞過匯款、改不了」，再升回新版後，被「承辦處理」結案的那幾張在匯款清單會顯示「已匯款但沒有匯款日」，並會在新版第一次推損益時推出去。
→ **規定**：A 上線後，程式退回的目標**固定**是「含差旅支援、開關關」的版本（A 版或之後任何含差旅支援的版本，開關設 0），不是更早的版本；含差旅支援的版本能讀、能簽、能匯款、能推損益，退回它＝不留錯資料。
→ **例外要退到更早的版本**（2026-12-14 外部審查補強；第 2 輪補上 exception）：先關開關，並確認**沒有任何狀態是 `signing`（簽核中）、`handling`（待出帳）或 `exception`（例外：找不到合格簽核人、等人資指派）的 travel 單**——不只 handling：簽核中的單退版後在舊版被核准就會進 handling，財務可在舊版「待我辦」直接承辦結案、繞過匯款清單（沒有匯款列；升回新版後顯示已匯款但沒有匯款日，且會被推損益）；例外的單在舊版被人資改派後會回到 signing，一樣會走到同樣的結果。做法：簽核中的請簽核人簽完並由財務標記已匯款、或退回／由送件人撤回、或由人資作廢；待出帳的由財務標記已匯款或人資作廢；例外的先由人資改派走完，或作廢。**三種狀態（signing、handling、exception）都是 0 張**才可以退；只要還有 1 張就**不得退**，改退到含差旅支援的版本。被退回（rejected）的單不受影響（舊版改不了、但不會出帳）。這條寫進上線步驟。

### 10.2b 第 2 輪外部審查補充（2026-12-14；收據雜湊、時數壞值、純餐費、再送提示）
- **收據照片以內容雜湊防重（B1 殘餘）**：同一張照片上傳兩次會得到兩個檔號，只比檔號擋不住。雜湊是 mini 上傳時對落地檔案自己算的 sha256（`apv.js` filePut），由 `apvFileRegister_` 驗成 64 碼小寫十六進位後存進 `apv_files.sha256`；前端傳不進來。`apvTravelRun_` 只挑「本人的收據」的雜湊交給 `apvTravelCalc_`（`file_sha`）。差旅單每一筆收據的雜湊不可與「同一張單的其他筆」、「本人其他有效差旅單（signing／handling／done／exception）」相同，相同回 `file_dup`（訊息寫是第幾筆或哪張單）；退回、撤回、作廢的單釋放；再送排除原單自己。**查不到雜湊一律不放行**：這張單的收據查不到 → `file_hash_missing`（請重新上傳）；別張有效單的收據查不到 → `other_form_bad`。只因為收據不存在或不是本人的而查不到時，送單維持原本的 `file_invalid`。只涵蓋差旅單；個人代墊、單位請款的收據行為不變。限制：比的是「檔案內容」，同一個東西重新拍照、或壓縮結果不同的同一張照片，雜湊會不同，擋不住。
- **餐費時數的壞值**：mini 對原始資料是壞值的列（只含空白的字串、陣列、物件、布林、不能解析的字串、負數）帶 `hours_raw_bad`，且不會把非純量轉成可被解析成數字的字串（傳 `?`）。平台 `apvTravelCalc_` 保留這個旗標，已核准的列只要帶旗標就回 `trip_bad`（優先於時數值）。沒有旗標時，數字 0 與字串 "0" 仍視為整天（主管規則：沒填或 0 視為整天）。前端只對「已核准」的壞時數列擋送；審核中、已作廢的壞時數列不影響（平台只對已核准列判斷時數）。
- **純餐費單**：明細可以 0 筆，只要有一天的餐費核給金額大於 0。前端不再自己擋「沒有明細」，以後端試算為準：合計大於 0 才能送。
- **退回後再送有變更**：`apvTravelResubmitChanges_` 比較上一版與這一版的出差起訖日（range）、事由（desc）、明細筆數（count）、日期（date）、交通種類（mode）、起訖（route）、實付金額（paid），不同就在 `calc.warns` 加 `{code:'resubmit_changed', changed:[…]}`（進 warn_n、黃色提示「退回後再送：日期或明細有變更」並列出類別）。只是提示，不改期限規則（B2 由主管決定）。
  - 第 3 輪起明細比「整筆」：每筆明細的比較鍵＝[日期, 交通種類, 起訖, 實付]，兩版比較鍵的多重集合相同才算沒變（只換排列順序、兩筆完全相同的明細互換都不算變；備註、收據檔號、後端算的金額不比）。類別：筆數相同且只改某一欄就說得通 → 回所有說得通的欄（兩筆互換日期＝date、paid）；否則扣掉完全相同的明細後，剩下的依比較鍵排序、差最少的先配對，回各對不同的欄；多出或少掉的明細只報 count。明細有變時回傳一定非空。

### 10.3 做不到完全退回的部分（明列）
- A 版會在 apvSetup 補建四張新表：退回舊版不刪表（無害，舊版不讀）。
- 同仁一旦送了 travel 單，資料就在 apv_forms；任何版本都不能「讓它消失」，只能作廢（作廢是既有功能、會留紀錄）。這屬於「上線後員工會寫進新格式資料」→ 紅燈 6 字面成立，上線前要主管知情（第 11 節）。

---

## 11. 紅燈盤點（對 core-mini.md 紅燈清單）

| # | 是否碰到 | 說明與處理 |
|---|---|---|
| 1 薪資與法規金額 | 否（不動薪資）；但屬金錢計算 | 不改任何人的應發薪資。仍照紅燈類計算處理：白話規則＋手算表（第 5、6 節）＋測試全覆蓋＋上線前 Codex 獨立審查。誤餐費稅務規定**未確認**（不在本次範圍）。 |
| 2 權限 | 是（輕） | ①設定頁＝只有 admin（不放寬）；②出差單只能查本人（不放寬）；③**簽核人、財務、人資看得到送件人那幾天出差單的地點、事由、時數**（確認頁 3A 的必然結果，但屬「看得到的東西變多」）→ 上線報告寫明，大腦依清單判斷是否需要再問。 |
| 3 正式資料 | 是 | 第一筆真實送單：確認頁已寫「請一位同仁試送，由誰、何時送到時再跟你確認」→ 大腦問主管。admin 第一次存設定（地標座標）＝寫正式資料，由主管本人或指定 admin 按。 |
| 4 對外 | 否 | 不發 LINE、不寄信、不推播；卡關照既有 09:30 彙整（已存在的通知匣）。連外只有 openrouteservice（查距離，送出的只有起訖文字），不是訊息。 |
| 5 花錢 | 未確認 | openrouteservice 免費方案；註冊是否要信用卡、超量是否計費**未確認**（主管註冊時看頁面）。TDX 只下載一次、不需帳號。 |
| 6 退不回來 | 是 | 見第 10 節：開關可退；程式退回目標固定為 A 版；送出的單只能作廢不能刪。 |
| 7 正式機保護 | 部分 | 不改 LaunchDaemon、不 kill、不直接改資料庫。**金鑰由主管輸入**（set-ors-key.js）。平台後端**不是 clasp 部署**：正本跑在 mini（dzy main → `sync-gas.sh dzy-platform --i-know` → minikit 合併 → `update-all.sh --only dzy-platform`），舊 Apps Script `FROZEN=1` 不准 clasp push；**不屬於 dzy 帳號那 4 支備份 Apps Script**，也不需要改它們（新表由既有 03:40 通用備份自動帶走）。不碰快速通道（只唯讀開 clock.db，不重啟 clock-relay）。結算期（每月 1–5 號）只擋薪資後端，本案不動薪資後端。 |
| 8 卡住 | — | 依規則第三輪停。 |
| 9 放寬不可降的標準 | 否 | 金額同仁改不了、收據必附、後端重算、權限不放寬、失敗一律標記（第 2.4、4.2 節）。 |
| 10 說法對不上 | 已解 | 12/02「出差不另發餐費」與本次餐費：主管已改為「比照之前規範」走這張單、不進薪資。另見第 12 節三處規格沒講到的情況。 |

**一定要主管動手**：①到 openrouteservice 註冊、建金鑰、在 MacBook 終端機貼一行 `ssh -t mini '…/set-ors-key.js'` 輸入（大腦給指令）；②確認（或指定人確認）地標座標後存檔；③指定第一位真實試送的同仁與時間；④第 12 節的決定。

---

## 12. 需主管決定（規格沒講到；先照「推薦」實作成可改的設定或常數，上線前由大腦問）

| # | 問題 | 選項 | 推薦與理由 |
|---|---|---|---|
| Q1 | 損益科目 | A 整張進 A105 請款-交通／B 餐費拆到 A104 雜支或 A107 其他（apv_pnl 要改成一單多列）／C 損益新開「差旅費」科目 | **A**：不改損益模板與推送格式、改得回來；B、C 要動損益兩邊。科目常數集中一處，之後改容易 |
| Q2 | 計程車、客運「起站＝迄站」（市區短程）沒有自強號區間 | A 實付照給＋標記給簽核人／B 不給（上限 0）／C 比照捷運公車不設上限、不標記 | **A**：規格沒講，A 不擋同仁也不讓錢靜默過去 |
| Q3 | 同一天兩段出差單，一段直營一段非直營 | A 只算非直營地點的時數滿 6／B 舊薪資寫法：只要有一段在直營就不給／C 總時數滿 6 且有任一段非直營就給 | **A**：最貼近「在非直營地點出差滿 6 小時」字面；目前 0 筆兩段，影響小 |
| Q4 | 地點寫法不含關鍵字或誤中 | 實測地點有「鼎兆元辦公室」（是總部、但不含「總部」→ 會給）、「員林太平文心」（含「文心」→ 不給） | 關鍵字清單在設定頁可改；**推薦預設加「鼎兆元」**。是否加由主管決定 |
| Q5 | 查無出差單那天的餐費，簽核人只能「整張核准或退回」（不能只刪那一筆） | A 照此（同仁勾申請、簽核人整張判斷）／B 簽核人可剔除單筆（要新做改金額的簽核動作） | **A**：B 會讓送出後金額變動、牽動核決級距與版本證據，工大 |

---

## 13. 已知風險

- R1 地圖地址品質：openrouteservice 的地址查詢用開放地圖資料，台灣門牌覆蓋率**未確認**；門檻太鬆會查到錯的點（距離錯）。對策：只收門牌／地標層級、畫面顯示「地圖找到：…」讓同仁核對、簽核人看得到解析結果與公里數；常用地點用地標。
- R2 機車路線用汽車路線算（主管定案不分）。
- R3 出差單送出後才被作廢：單上是送出當時的快照，不會自動更新。簽核人看得到快照時間。之後可加「簽核時重新核對」（要新增簽核人讀別人出差單的入口＝紅燈 2，本次不做）。
- R4 跨月出差的損益月份記起日的月份。
- R5 個人代墊也可以報停車、交通，系統不跨種類查重（本次不做）。
- R7（2026-12-14）同一段路查重以「起訖比對鍵」判斷：同一個地點用兩種寫法（地址 vs 地標、不同地址文字）會被當成不同路段、不擋；靠簽核人看明細與地圖解析結果。手填公里的前提（這段起訖目前查不到）也用同一套鍵。
- R8（2026-12-14）捷運公車不查重（APV_TRAVEL_METRO_DUP＝false，大腦決定）：同一天兩筆不需備註；防重複靠「每筆各附一張收據、同一張照片不能用兩次（file_dup）」。
- R6 TDX 票價為 2026-10-04 生效的版本；台鐵調價時要重跑工具（沒有自動偵測，之後可加每月比對）。

---

## 14. 測試與驗收

### 14.1 既有測試
- dzy：`cd <worktree> && for f in test/*.test.js test/*.test.mjs; do node "$f" >/dev/null 2>&1 || echo "FAIL $f"; done`（已知 `pnl-import` 讀 MacBook 路徑會紅，main 一樣）。後端測法＝vm 載 .gs＋假試算表（`test/apv-actions.mock.test.mjs`、`test/apv-remit.mock.test.mjs`、`test/apv-route.test.mjs`）。
- minikit：`npm test`（mini 上固定 7 項環境失敗：mztloss 5、rollback 1、mirror 1）。
- e2e：全機一次一組，本案不跑整套；只跑新加的一支（埠避開 8777、8796、8798、8799、8803）。

### 14.2 本次新增
| 檔 | 內容 |
|---|---|
| `test/apv-travel-calc.test.mjs` | 純函式表列案例：第 5.2、6.1–6.4 節全部（M1–M12、D1–D5、T1–T5、P1–P4、1,852 範例）＋金額上下限、日期期限（今天−30 邊界、再送用原單日期）、31 天上限、收據數量、手填公里範圍、四捨五入（.5 進位）、快照不受之後設定影響 |
| `test/apv-travel-fare.test.mjs` | 票價表：5 組抽查值、雙向一致、未知站回 null、產生器自檢失敗時不產生 |
| `test/apv-travel.mock.test.mjs` | 走 doPost：開關關＝拒絕新送但舊單可簽、可再送；送單後端重算（前端塞假 amount／km／granted 一律被忽略）；geo_id 不是本人／狀態不對／起訖文字不符＝拒絕；手填公里沒有失敗紀錄＝拒絕；trip 快照過期回 trip_refresh；跨張單餐費重複、停車跨張上限；路線＝spend 表＋財務部主管；匯款清單有 travel 列與 4 小計；推損益 A105、起日月份；匯出 4 欄；權限：非 admin 存設定 forbidden、apvTravelAuth_ 只回本人；**舊版相容**：用 origin/main 的 .gs 讀含 travel 列的假表，跑 apvMine／apvTodo／apvRemitList／apvPnlClaim_／apvExport 不丟例外、其他單結果與沒有 travel 列時逐字相同 |
| `test/apv-travel-front.test.mjs` | travel-cards.js 純字串輸出（算式、旗標中文、XSS 轉義）、lib.js 新欄 CSV、DRAFT、manifest 分頁 |
| minikit `test/apps/dzy-platform-travel.test.js` | 假 ORS 伺服器（成功／not_found／逾時／429／500）、額度與每人上限、快取命中不呼叫、送出的請求內容只有起訖文字（斷言 body 與 query 不含工號、姓名）、金鑰只在 header 不進 log；假 clock.db（node:sqlite 建表）：只回本人、gf↔''、拆地點事由、讀不到＝unavailable、fresh_at 取最舊 |

### 14.3 驗收員實際操作的三張單（確認頁「怎樣算做好」）
環境：本機整套（不碰正式資料）——minikit runner 複本起在測試埠（建議 8897）、資料目錄用暫存、gas 換成分支的 .gs、`.env` 只放 `GAS_PROP_PERMS_ON=1`、`GAS_PROP_APV_TRAVEL_ON=1`、`ORS_BASE_URL=<本機假 ORS>`、`CLOCK_DB_PATH=<假 clock.db>`；前端 `python3 tools/devserver.py <埠>`、config BACKENDS 指向測試埠（做法同 skill dzy-admin〈收支管理〉本機整套）。**不可用正式 clock.db 的複本**（含真實同仁資料）。
1. 只有開車：地圖 168 km 來回 → 1,512，核決第 1 級。
2. 開車＋停車＋餐費：1,512＋停車實付 300→240＋餐費 100 → 1,852；簽核人展開看得到三行算式。
3. 查無出差單：那天沒有餐費，也不能申請（2026-12-16 改；原本勾「申請餐費」→ 100 並標「查無出差單」）。
另外：財務匯出 CSV 有 4 個小計欄；手機 390／320 寬操作無橫向捲動（Playwright 截圖）；既有個人代墊、單位請款、人事異動各送一張，結果與 main 相同。
正式環境真金鑰煙霧測試：B 步驟由大腦在主管設好金鑰後，用 admin 設定頁「用地圖查座標」查一個公開地標（不送單）確認通。

---

## 15. 派工切分

| 包 | 誰 | 改哪些檔 | 不准碰 | 相依／平行 | 工作量 |
|---|---|---|---|---|---|
| **A1 計算核心** | **dzy-senior（建議）** | 新 `apps-script/platform/ApprovalTravel.gs`（純函式：`apvTravelCalc_(input)` 吃「正規化前 body＋設定快照＋各天出差快照＋geo 紀錄＋其他有效差旅單的已核給（餐費日、停車日）＋今天」回 1.3 的 calc 或 errors）、新 `ApprovalTravelFare.gs`＋`tools/tra-fare-build.mjs`、`test/apv-travel-calc.test.mjs`、`test/apv-travel-fare.test.mjs` | Approvals.gs、ApprovalRoute.gs、前端、minikit | 先做；A2、C 依它的輸出形狀（本檔 1.3 已定，可平行先寫） | 0.5 天 |
| **A2 後端接線** | dzy-builder | `Approvals.gs`（新四表、apvSetup 補建、apvNormalize_ travel 分支呼叫 A1、apvCheckGroups_ 依種類上限、cfg get/save、quote、jobs 專用四函式、export、pnlItemOf、remitRow、submit 開關）、`ApprovalRoute.gs`（:11–15 四個常數）、`Code.gs`（分派、MUTATING_ACTIONS）、`platform/dryrun.js`（READ 加 apvTravelCfgGet、apvTravelQuote）、`test/apv-travel.mock.test.mjs` | ApprovalTravel*.gs（A1 的）、modules/、minikit | 依 A1；與 B、C 平行 | 1 天 |
| **B mini 路由** | dzy-builder | minikit 新 `apps/dzy-platform/apv-travel.js`（apv-geo、apv-trips、額度檔、health）、`jobs.js`（routes 合併一行＋health）、`app.json`（gas／gasSource 加兩個新 .gs、readActions 加兩個讀 action、props 加 APV_TRAVEL_ON）、`set-ors-key.js`、`DEPLOY.md` 補段、`test/apps/dzy-platform-travel.test.js` | apv.js 既有函式、kit/、任何 .env、正式資料夾 | 只依第 9 節契約（runGas 用假 gas）；與 A、C 平行 | 0.5–1 天 |
| **C 前端** | dzy-builder | `modules/approvals/`：lib.js（TYPES、TYPE_LABEL、PAY／REMIT、CSV、DRAFT、whereText）、新 `views/travel-form.js`、新 `travel-cards.js`、`views/submit.js`（掛載一段）、`cards.js`（bodyHtml 一個分支＋旗標 tag）、`manifest.js`（tcfg 分頁）、新 `views/tcfg.js`、`index.js`（分頁接線）、`photo.js`／`widgets.js` 只呼叫不改；`modules/remit/lib.js`（CSV 4 欄）；`test/apv-travel-front.test.mjs` | apps-script/、platform/（dryrun.js 歸 A2）、minikit | 依第 9 節契約用假回應開發；與 A、B 平行 | 1 天 |

兩包不改同一個檔：A1／A2 分在不同 .gs；dryrun.js 只歸 A2；remit/lib.js 只歸 C。A1、A2、C 同在 dzy repo：各開 worktree 分支（`feat/apv-travel-a1`、`-a2`、`-c`），由大腦依 A1→A2→C 順序合進 `feat/apv-travel`。

**驗收**（dzy-verifier）：第 14.3 節三張單＋14.2 全部測試；**自己設計輸入**，點名邊界：跨天、跨月、6 小時、.5 四捨五入、同站、地圖失敗、快照過期、舊版相容、320 寬、讀不到 clock.db。之後 **Codex 獨立審查**（金錢計算＋權限，屬必送）。

**最早上線**：
- 開發 A1＋A2＋B＋C 平行約 1.5 個工作天 → 驗收 0.5 天 → Codex 1–2 輪 0.5 天：**最快 12/15（一）晚上 A 版上線（開關關）**。
- 平台重啟避開 03:20–04:50、08:00–11:00；不在結算期（不動薪資後端）。
- B 版（開開關）卡在：主管建好金鑰並輸入、地標座標確認、第 12 節 Q1–Q5 回覆、指定第一位試送同仁。主管當天完成的話 12/16 可開。
- 上線順序：dzy 合併 A1＋A2（後端）→ `sync-gas.sh dzy-platform --i-know`＋minikit 合併 B（同一個 minikit PR，app.json 的新 .gs 必須跟 gas/ 一起到）→ `update-all.sh --only dzy-platform`（先 --dry-run）→ dzy 前端 C push（Pages）→ 主管設金鑰 → 重啟 → 煙霧測試 → 第一筆真實送單 → 開關。

---

## 16. 降回便宜模型可照抄的步驟（同類「表單簽核新種類」）

1. 新種類先決定：是否有金額（APV_PAY_TYPES）、是否走匯款清單（APV_REMIT_TYPES）、承辦部門（APV_HANDLER_DEPT），四個常數在 ApprovalRoute.gs:11–15，名稱在 Approvals.gs:42。
2. 明細放 body_json，不加 apv_forms 欄；金額由 apvNormalize_ 分支算，前端數字一律忽略。
3. 新種類一定配一個 Script Property 開關，控制「新送」；再送、簽核、匯款不受開關影響。
4. 用 origin/main 的 .gs 跑一次「含新種類列」的假表，確認 apvMine／apvTodo／apvRemitList／apvPnlClaim_／apvExport 不丟例外、其他單結果不變（第 10 節表格照抄）。
5. 讀的 action 加進 `platform/dryrun.js` READ、minikit `app.json` readActions；寫的加進 Code.gs MUTATING_ACTIONS。
6. 要連外或讀別的資料庫：放 minikit Node 路由，結果經 runGas 寫進平台表，.gs 只認表裡的紀錄。
7. 匯出：handleApvExport_ 的 rows＋前端 CSV_COLUMNS；匯款清單：apvRemitRow_＋remit/lib.js。
8. 測試：純函式表列＋doPost mock＋舊版相容＋前端純字串；驗收用本機整套、不用正式資料複本。

---

## 17. 住宿明細（k:'stay'，2026-12-14 起；第二個開關）

依據：人資規定「連續出差外縣市有住宿需求〈需提報主管〉，住宿費用補助 1200 元/天，發票開立統編」；主管同意「每天最多 1,200 元」。住宿是差旅餐費的第四種明細（停車 `park` 是最接近的樣板），金額只在 .gs 算，前端數字一律忽略。

### 17.1 欄位與輸入（body.items 內的一筆）
`{ k:'stay', date:入住日期, nights:晚數, paid:發票總金額, file:發票照片檔號, reason:住宿事由 }`
- 晚數：整數 1–30（`APV_TRAVEL_STAY_NIGHTS_MAX`＝出差天數上限 31 − 1）；0、小數、負數、超長數字字串都回 `bad_nights`。
- 發票總金額：整數 1–100000（和其他明細同）；否則 `bad_paid`。
- 發票照片必附（`need_file`），與其他明細同一套收據規則：同單重複、別張單用過（以內容雜湊判斷）、30 天期限照舊。
- 事由必填、最多 100 字（`stay_need_reason`）；提示文字「請寫住宿原因，以及已向哪位主管提報」。

### 17.2 金額與算式
核給 ＝ min(發票總金額, 晚數 × 每晚上限)。calc＝`{nights, cap_night, cap_total, granted, flags:['cap_cut'（發票 > 上限合計）]}`。
算式文字（`apvTravelStayFormula_` ＝ 前端 `stayFormula`，逐字相同，測試有比對）：`2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400`。
手算：1 晚 1,200 發票 1,200 → 核給 1,200；1 晚 發票 999 → 999；2 晚 發票 3,000 → 2,400；3 晚（上限 1,500）發票 12,345 → 4,500。

### 17.3 日期規則
- 入住日 ≥ 出差起日；入住日 ＋ 晚數 ≤ 出差迄日（離開日可以等於迄日；迄日當晚不能入住）→ 否則 `stay_out`。
- 當天來回（起＝迄）一晚都住不了，不能報住宿。
- 同一人同一晚不能重複：同一張單內多筆重疊、或與其他有效單（signing／handling／done／exception）重疊 → `stay_dup`，訊息寫出重複的日期。被退回（rejected）、作廢（voided）的單不算；再送時排除自己這張單。
- 判斷「其他單」發生在 apvSubmit／apvResubmit 的鎖內（Code.gs MUTATING_ACTIONS，`apvWithLock_`），等於提交前鎖內重驗；其他單的住宿讀不出來時一律擋（`other_form_bad`），不放行。

### 17.4 設定與快照
- 差旅設定新增 `stay_cap`（每晚上限）：整數 0–100000，預設 1200；每版設定表保存；舊版設定沒有這一欄時讀成 1200（`apvTravelStayCapOf_`）。
- 單上的設定快照：含住宿明細的單，快照帶 `stay_cap`（沒有就補 1200）；不含住宿的單，快照形狀與舊版逐字相同（沒有 `stay_cap` 鍵）。舊單快照沒有 `stay_cap` 不會壞，金額與算式照存的欄位原樣顯示。
- 設定頁多「住宿每晚上限」欄；修改紀錄（`apvTravelCfgChanges_`）列出；舊前端沒送這一欄時沿用目前版本的值。
- `APV_TRAVEL_CFG_DEFAULT` 不加鍵（維持舊快照形狀）。

### 17.5 開關 `APV_TRAVEL_STAY_ON`
- Script Property，**剛好等於 `'1'`** 才允許新送含住宿的單；minikit `.env` 為 `GAS_PROP_APV_TRAVEL_STAY_ON`（已加進 `app.json` props 與 `.env.example`）。需 `APV_TRAVEL_ON` 同時開著。
- 關：前端不畫「＋ 住宿」、後端回 `stay_off`；其他明細、餐費、既有流程逐字不變。
- 已存在的含住宿單：不受這個開關影響（簽核、匯款、匯出、損益、明細都照常）。
- 再送（apvResubmit）：只有「原單本來就含住宿」才允許帶住宿（`apvTravelRun_` 的 `stay_on ＝ 開關 || 原單有住宿`）；原單沒有住宿、開關關著時不能靠再送加住宿。

### 17.6 簽核、匯款、損益、匯出、畫面
- 簽核層級：看整張合計（含住宿），例如 4,900 ＋ 1,200 ＝ 6,100 會跨過原本的門檻。
- 匯款清單、損益：整張金額照舊（損益整額進 A105，科目不變）；匯款清單畫面不顯示小計，明細（apvGet）看得到住宿。
- totals：只有含住宿的單才有 `stay` 鍵（順序 drive, transit, park, meal, stay, total）；沒住宿的單 totals 與舊版逐字相同。
- CSV（approvals／remit 兩份）：新欄「住宿」**只接在最後**（餐費之後），既有欄序不動；`git grep` 確認程式沒有用位置讀這兩份 CSV，只有測試斷言標題與尾端欄位（已隨之更新）。
- 簽核卡片：「入住 日期　住宿 N 晚」、算式、住宿事由、小計「住宿」、費率列加「住宿每晚 N」（只在含住宿且快照有 stay_cap 時）；「再送有變更」提示把晚數變動算進「起訖」（標籤不另加）。
- 送單頁提示：「每晚最多補助 1,200 元（依設定），發票請開公司統編，超過的部分自付」；375、320 寬都不橫向捲動。

### 17.7 退回（紅燈 6 的補充）
1. 第一層：先把 `GAS_PROP_APV_TRAVEL_STAY_ON` 設 0 → `update-all.sh --restart dzy-platform`。不能再新送住宿；已送的含住宿單照常走完。
2. 程式退回：**一定先關住宿開關**。只要還有「含住宿且尚未結清」的單（`signing`、`handling`、`exception`），就**不能**把程式退到不支援住宿的版本（舊版不認得 stay 明細，簽核卡片與重算都會出錯）；要退，先讓這些單走完（簽完、匯完、或作廢），或退到「含住宿支援、開關關」的版本。
3. 沒有含住宿單時，退到 A 版（含差旅、不含住宿）與舊行為相容；`stay_cap` 設定列舊版不讀（無害）。

### 17.8 測試
| 檔 | 內容 |
|---|---|
| `test/apv-travel-stay.test.mjs` | 純函式：剛好上限、超過、不足、多晚、0 晚、小數、負數、超長數字字串、迄日當晚擋、跨月、同單重疊、跨單（部分）重疊、再送、開關關、舊快照、與停車／餐費合計、簽核門檻 4,900＋1,200；非住宿單「舊版 vs 新版」逐字比對（3000 組隨機輸入，舊版取自 2ed06f1） |
| `test/apv-travel.mock.test.mjs`（S 段） | 走 doPost：開關、送單重算與忽略前端金額、層級跨門檻、跨單防重與退回／作廢釋放、開關關時再送、匯款／匯出／損益、stay_cap 設定（只有 admin、修改紀錄、舊前端、再送用新值）、舊設定與舊單、鎖忙與連送 |
| `test/apv-travel-front.test.mjs` | 住宿狀態函式與本機檢查、草稿來回、算式前後端一致（vm 載入 .gs 比對）、卡片字串與轉義、舊單沒有住宿字樣、CSV 最後一欄、設定頁 |
| `test/e2e/e2e_apv_travel_front.py` | 住宿情境：開關關／開、375 與 320 寬、前端擋晚數與事由、同一晚重複、送出內容不帶金額、簽核人明細、匯款清單、設定頁 stay_cap |

## 2026-12-15 補充：簽核路線第二版
開關 `APV_ROUTE_V2_ON` 恰好 `1` 時，新送與退回再送的差旅單改照個人代墊第二版核決表（`adv-matrix.md` 第 10 節）逐關簽，金額＝整張核定合計，簽完直接進匯款清單、沒有財務部主管那一關；總經理送差旅改由董事長簽。開關關＝照本文件原本的路線（核決權限一關＋財務部主管）。月底彙整清單不收差旅。

## 2026-12-16 補充：讀不到出差單，整張單不能送
- 主管 12/16 定案：申請人那幾天的出差單**讀不到**（`apv_trip_snap` 該日 `state='unavailable'`，包含找不到本人打卡帳號對照、打卡庫讀不到）時，整張差旅單先擋住不能送（不只是不給餐費）。「查得到、確實沒有」（`none`）、「審核中」（`pending`）、「有已核准」（`ok`）完全維持原行為。
- 做法：`ApprovalTravel.gs apvTravelCalc_` 逐日判斷時，遇到 `unavailable` 的日子回一筆 `trip_unavailable`（整張只回一筆，路徑指向第一個讀不到的日子），訊息固定 `APV_TRAVEL_TRIP_UNAVAILABLE_MSG`＝「系統暫時讀不到出差單，請稍後再試；一直不行請找資訊部」。該日若帶舊的申請餐費旗標，不再另出 `claim_no_trip`（避免兩句話）。新送、退回再送、試算三條路共用 `apvTravelRun_`，所以一起擋；`Approvals.gs apvTravelErrFail_` 把頂層錯誤碼設為 `trip_unavailable`、訊息就是那句（不加「另有 N 項」）。
- **例外：沒有打卡帳號對照（no_mapping）不擋**（大腦 12/16 決定）。mini 對「平台沒有這個人 confirmed 對照」的人也把每天標成 unavailable，但那不是暫時讀不到、是沒有帳號可查（正式資料有 5 個在職帳號如此），這種人行為維持改動前（可送、那天沒有餐費、帶旗標回 `claim_no_trip`）。判斷在後端：`Approvals.gs apvTravelNoMapping_(emp)` 送出／再送／試算每次重查 `staff_clock`（同 `apvTravelAuth_` 的 `clkConfirmedOf_`），結果以 `no_mapping:true` 傳進 `apvTravelCalc_`；前端傳的任何值都不看。對照表讀不到（分頁不存在、是空的、讀取丟例外）一律回 false＝照「讀不到」擋。沒有新增表或欄位。
- 前端：試算回的 errors 有這筆，送出鈕維持灰色並顯示那句；送出時若後端仍擋，`lib.js errText` 顯示同一句（`trip_unavailable` 保底也是這句）；已填內容不清掉（草稿照舊）。「重新帶入」成功後快照變 `none／pending／ok`，同一份內容即可送。
- 已送出的舊單不重算、不受影響。新送仍先看開關（開關關＝「還沒開放送單」，不看出差單）；退回再送本來就不看開關，所以開關關著、快照讀不到時退回再送同樣被擋。
- 測試：`test/apv-travel.mock.test.mjs` T 段（新送、再送、試算、不建單、none／pending／ok 不變、開關關；T9–T13：沒有對照可送、對照查詢失敗擋）、`test/apv-travel-calc.test.mjs`、`test/apv-travel-stay.test.mjs` X4（對照改動前 86b8085 三千組）、`test/approvals-front.test.mjs`。
- 退回：revert 這個 PR（後端 .gs 與 dzy-minikit 的 gas 副本一起）；沒有資料遷移。
