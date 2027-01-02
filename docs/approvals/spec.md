# 規格：管理系統第三期表單簽核

版本：v1.1 / 2026-10-18（Eason 已確認：權限表照他的「門店支出」表、只給權限人簽、營運主管＝品牌總監、總部店長換部門主管、四題照推薦）
上游：`requirements.md` v1.1。契約沿用 `~/dzy/docs/spec.md §4`（manifest、權限碼、回傳形狀、ctx），本檔不重抄。

## 0. 探到、會改變設計的四件事
| 事實 | 證據 | 設計因此 |
|---|---|---|
| mini 平台後端啟動時把**整個資料庫載進記憶體** | `~/dzy-minikit/kit/gasshim/sheets.js` load()（約 218 行） | 照片**不能**存進資料表（會吃記憶體），改存成磁碟檔案，資料表只記檔名 |
| .gs 裡 `UrlFetchApp`、`DriveApp` 被擋 | `kit/gasshim/services.js:15` | 寫檔、通知匣都放 Node 端 `jobs.js`（跟名單同步員同一支） |
| 請求本體上限 256 KB | `kit/runner/server.js:38` MAX_BODY | 手機端先壓縮，一次傳一張 ≤ 180 KB |
| jobs 可掛本機路由 `POST /platform/svc/<名>` | `server.js:427`、`jobs.js` auto-support | 照片上傳／讀取走 svc 路由，**不改 kit** |

## 1. 架構總覽
```
手機（dzy 前端 modules/approvals）
   ├─ POST /platform/api     ── 表單、簽核、門檻（.gs：Approvals.gs、ApprovalRoute.gs）
   └─ POST /platform/svc/apv-file-put|get ── 照片（jobs.js → 驗身分 runGas('apvFileAuthorize_') → 讀寫磁碟）
Mac mini dzy-platform
   ├─ 資料表 apv_*（SQLite，03:40 隨既有備份）
   ├─ 照片 ~/dzy-platform-data/apv-files/YYYY/MM/<檔號>.jpg（每日另備份，見 §8）
   └─ jobs.js 每天 09:50 → runGas('apvDigest_') → POST 通知匣（10:00 彙整發給 Eason）
```
- 前端新模組 `modules/approvals`：`dept` 不填（排在首頁下，所有人都會用）；`platform/` 只動 `registry.js` 一行（分層規矩）。
- 後端新檔 `Approvals.gs`（action handler）、`ApprovalRoute.gs`（純函式：路線計算、門檻比對，方便單元測試）。
  兩檔都要列進 minikit `app.json` 的 `gas`／`gasSource`；讀取 action 列進 `readActions` ＋ `platform/dryrun.js READ_ACTIONS`。

## 2. 資料表（新分頁，setupApprovals 只補不覆蓋）
### apv_forms（一張單一列）
| 欄 | 說明 |
|---|---|
| id | 單號，格式**逐字**：`APV-` ＋ 台北日期 `YYMMDD` ＋ `-` ＋ 當天三位流水，例 `APV-261018-001` |
| type | `purchase` 請購／`expense` 請款／`personnel` 人事異動 |
| status | 見 §3 |
| sender | 送件人 DZY 編號 |
| unit | 送件時的單位代碼（快照） |
| subject | 人事異動的對象 DZY 編號；其他空 |
| amount | 整數元（請購＝明細加總；請款＝金額；人事空） |
| body_json | 表單內容（§4） |
| route_json | 路線快照（§5.4） |
| step | 目前在第幾關（0 起算）；結案後空 |
| step_at | 進入目前這關的時間（毫秒）→ 算卡關 |
| handler_dept | 承辦部門代碼 `fin`／`pur`／`hr` |
| created_at／updated_at | 毫秒 |
| rev | 第幾版（退回改完再送 +1） |

### apv_events（只追加，不改不刪）
`at, form_id, rev, actor, action, note`；action＝submit／approve／reject／skip（空缺跳過）／reassign／withdraw／handle／sign。
note 不寫個資（退回原因、承辦備註本來就要給送件人看，例外允許）。

### apv_files（照片的帳，不放照片本身）
`id（F＋時間戳36進位＋4碼亂數）, owner, form_id（未綁定＝空）, path, bytes, sha256, created_at`。
未綁定超過 24 小時的檔由 jobs 每日清掉。

### apv_thresholds（核決權限表；Eason 2026-10-18 給的「門店支出」表）
`form_type, seq, max_amount, store_role, hq_role`；`max_amount` 空＝「以上全部」，每張表只能最後一列空，金額嚴格遞增。
role 代碼（權限人）：`head` 單位主管（門市＝店長；總部＝部門主管；中央工廠＝ck 店長）／`brand_dir` 營運主管＝**該品牌辦公室總監**／`ceo` 執行長／`gm` 總經理／`chair` 董事長。
### apv_threshold_log
`at, actor, form_type, before_json, after_json`。

預設值（上線時 setup 寫入；請購、請款共用這一張，form_type 固定 `spend`）：
| seq | 金額 | 門市權限人 store_role | 總部權限人 hq_role |
|---|---|---|---|
| 1 | 0～5,000 | head 店長 | head 部門主管 |
| 2 | 5,001～10,000 | brand_dir 營運主管（品牌總監） | head 部門主管（總部沒有品牌總監，**替 Eason 先定，待他看**） |
| 3 | 10,001～30,000 | gm 總經理 | gm 總經理 |
| 4 | 30,001 以上 | chair 董事長 | chair 董事長 |

## 3. 狀態
```
送出 → signing（第 step 關）──全部簽完──→ handling（承辦部門）──已處理──→ done
          │  退回（要寫原因）                                  
          └→ rejected ──送件人修改再送（rev+1，路線重算，從第一關）──→ signing
signing 且還沒有任何人核准 → 送件人可撤回 → withdrawn
```
- 人資可在 signing 時「改派」目前這關給指定的人（寫 reassign 事件）。
- 卡關＝`status=signing|handling` 且 `現在 − step_at ≥ 72 小時`。
  - 2026-12-28 例外：個人代墊（advance）的 `handling`（等匯款）不看 72 小時。公司規定代墊款統一次月 10 號匯款：到期日＝目前這一版送出月份（台北，同月底彙整清單歸月）的次月 10 日，次月 11 日 00:00 起還沒標記已匯款才算卡關。判定只在 `Approvals.gs apvIsStuck_`／`apvRemitDue_`。

## 4. 三種表單的 body_json
| 表單 | 欄位（必填打 *） | 檢查 |
|---|---|---|
| purchase | items*［{name*, qty*, unit*, price*}］≤ 30 列、vendor、purpose*、need_date*、files［檔號］≤ 5 | amount＝Σqty×price，四捨五入到元，> 0 |
| expense | spend_date*、category*（設備維修／食材臨時採購／雜支／交通／文具耗材／其他）、amount*、desc*、payee*（`self` 還代墊的人／`vendor`＋vendor_name）、purchase_id（選填，要是自己單位已結案的請購單）、files* ≥ 1 ≤ 5 | 收據至少一張 |
| personnel | kind*（`leave` 離職／`transfer` 調職／`raise` 調薪）、effective*、from{unit,title,pay}、to{unit,title,pay}、reason*、sign_png（離職本人簽名） | 調薪的 pay 是數字；調職的 to.unit 要是啟用中單位 |

單位請款（`unitpay`；body 形狀見 api.md）**費用日期** `spend_date`（2027-01-01）：費用實際發生的那天（YYYY-MM-DD，過去、未來都可）。畫面放在「希望付款日」前面、必填、不預設今天；後端有帶就檢查格式（不對回 `bad_request`），**沒帶也收**（開著舊畫面的人照樣能送），單上就沒有這項。退回再送的舊單要補填。只用來顯示（明細、匯款清單與 CSV）：損益月份仍照 `pay_date`，金額、路線、通知、月底清單都不變。重送比對：第 1 版與這次**兩邊都有**才比。

個人代墊自訂類別（2026-12-15；2027-01-02 起單位請款同）：送單人可在類別下拉最後選「＋ 新增自訂類別」；body 仍是 `category:'other'`，另存選填 `category_note`（≤ 20 字），規則見 api.md。損益照舊走 other→A107，退回舊版程式時舊單照常顯示「其他」。用過的名稱只記在送單人本機（localStorage），不是共用清單。

離職單本人簽名：送件人＝本人 → 送出時簽；送件人是主管 → 路線第一關插入「本人確認簽名」（對象沒開通帳號 → 主管改附紙本簽名照片，files ≥ 1）。

## 5. 路線怎麼算（ApprovalRoute.gs，純函式）
### 5.1 只給權限人簽（Eason 2026-10-18 選「只給權限人簽」）
- 請購、請款：查核決權限表，金額落在哪一列，**就只有那一列的權限人簽一關**，中間的人不經手。
  例：光復同仁請款 800 → 光復店長；8,600 → 小辛辣總監；25,000 → 總經理；42,000 → 董事長。
- 送件人單位決定用 store_role 還是 hq_role：門市、中央工廠、品牌辦公室用 store_role；總部各部門用 hq_role。
- 人事異動：對象同仁的上一層主管（沿用 stfReviewNeed_ 那套「只往上一層」）一關 → 人資承辦；調薪一律由總經理簽。

### 5.2 找不到權限人時（往右一格）
權限人順序（由低到高）：head → brand_dir → ceo → gm → chair。
1. 「誰是權限人」在**輪到那關時**才找：head＝同單位 sm（總部：同主要部門 hm）；brand_dir＝送件人所屬品牌辦公室的 odir；ceo／gm／chair＝全集團該職稱；都要 status active 且已開通。
2. 找不到人（空缺、沒開通、中央工廠沒有品牌總監）→ 寫 skip 事件，往**更高**的下一個權限人找；到董事長都沒人 → 交人資（platform.staff）。
3. 權限人就是送件人自己（例：店長送 3,000 元）→ 自己不能簽，往更高的下一個權限人（品牌總監）。
4. 同一個權限人有多人 → 任一人核准就過。

### 5.3 簽完交承辦
purchase → 採購部 `pur`；expense → 財務部 `fin`；personnel → 人資部 `hr`。承辦人＝主要部門或兼任部門是該部門、status active 的人。

### 5.4 快照
送出當下把「權限表那一列、權限人代碼」存進 route_json；之後改權限表不影響已送出的單（requirements §4）。
「誰能簽」不快照（人會異動），輪到那關才找。

## 6. 後端 action（全部經 Code.gs 白名單；寫入類加進 MUTATING_ACTIONS）
| action | 讀／寫 | 誰能用 | 做什麼 |
|---|---|---|---|
| apvRoutePreview | 讀 | 已開通同仁 | 送出前預覽：會簽到哪幾格、現在各格是誰 |
| apvSubmit | 寫 | 已開通同仁（人事異動：店長以上、人資；一般同仁只能送自己的離職單） | 驗欄位、綁照片、算路線、產單號 |
| apvResubmit | 寫 | 送件人，rejected | 改內容、rev+1、重算路線 |
| apvWithdraw | 寫 | 送件人，signing 且無人核准 | 撤回 |
| apvDecide | 寫 | 目前這關有資格的人 | approve／reject（reject 原因必填） |
| apvSign | 寫 | 離職單對象本人 | 本人確認簽名關 |
| apvHandle | 寫 | 承辦部門的人 | 已處理＋備註 → done |
| apvReassign | 寫 | platform.staff | 改派目前這關 |
| apvMine | 讀 | 本人 | 我送的單 |
| apvTodo | 讀 | 本人 | 待我簽、待我辦（首頁提醒也用這支） |
| apvGet | 讀 | 送件人、簽過的人、目前關卡有資格的人、承辦部門、platform.staff | 單一張單＋事件紀錄 |
| apvList | 讀 | 承辦部門看自己部門的；platform.staff 看全部 | 篩月份／種類／狀態 |
| apvExport | 讀 | 財務部、platform.staff | 某月請購＋請款明細列（前端轉 Excel） |
| apvThresholdGet | 讀 | 已開通同仁（送件預覽要用） | 門檻表 |
| apvThresholdSave | 寫 | **role admin** | 整張表覆寫；檢查金額遞增、最後一列空、權限人代碼合法；寫 log |
| apvDigest_／apvFileAuthorize_／apvFileBind_／apvFileSweep_ | — | 只給 jobs.js（全域函式，**不准**進 Code.gs 分派表） | 彙整、照片驗身分、清孤兒檔 |

- **不新增可指派的權限碼**：送件＝已登入同仁；承辦＝依部門自動判定；門檻＝admin。所以權限設定頁、Perms.gs 九碼都不用動。
- 權限一律後端判；前端藏按鈕只是方便。

## 7. 前端（modules/approvals）
| 分頁 | 誰看得到 | 內容 |
|---|---|---|
| 送單 | 所有已開通同仁 | 選表單 → 填 → 拍照（壓到長邊 1600px、JPEG，超過 180 KB 再降畫質）→ 預覽路線 → 送出 |
| 我的單 | 所有 | 狀態、目前卡在誰、退回原因、改完再送、撤回 |
| 待我簽 | 有待簽單的人 | 卡片：單號、送件人、金額、照片縮圖；核准／退回 |
| 待我辦 | 財務／採購／人資部的人 | 已處理＋備註 |
| 全部單據 | 承辦部門、platform.staff | 篩選、匯出 Excel（財務）、改派（人資） |
| 核決權限 | role admin | 一張表（請購、請款共用），長得像 Eason 的「門店支出」表：每列金額輸入框、權限人用點選（門市、總部各一排）、「新增一級」「刪除」、儲存前顯示「改了什麼」 |

- 首頁 `alerts(ctx)`：「待我簽 N 張」「待我辦 N 張」；有卡超過 3 天的用紅色 level。
- 草稿存 localStorage `dzy.u.<user id>.apv_draft_<type>`（沿用稽核草稿只認本人的規矩）。
- 試跑模式 `?dryrun=1`：寫入全部攔下（新讀取 action 補進 READ_ACTIONS）。
- 匯出：前端把 apvExport 的列轉成 CSV（UTF-8 BOM，Excel 直接開，不另載函式庫）。

## 8. 照片
- 上傳：`POST /platform/svc/apv-file-put` body `{token, mime:'image/jpeg', b64}` → jobs.js 呼叫 `runGas('apvFileAuthorize_', token)` 拿 DZY 編號 → 驗 JPEG 檔頭、≤ 180 KB → 寫 `apv-files/YYYY/MM/<檔號>.jpg`（權限 600）→ `runGas('apvFileRegister_')` 記帳 → 回檔號。
- 讀取：`POST /platform/svc/apv-file-get` `{token, id}` → 驗「看得到這張單」才回 base64。
- 每人每天上傳上限 60 張（防灌爆磁碟）。
- 備份：jobs 每天 03:50 把當天新增的照片送到既有的通用備份端（`BACKUP_URL`）。**通用備份端能不能收圖檔＝未確認**，task 第一項先探；收不了就退而求其次：每天 tar 一份到 `~/dzy-platform-data/apv-backup/`，並在 Eason 決定前標「照片只有本機一份」的風險。

## 9. 通知
- jobs.js 每天 09:50 呼叫 `runGas('apvDigest_')`：取卡超過 3 天的單，組成一則（title「表單簽核：N 張卡關」、text 每張一行「單號｜種類｜卡在誰｜幾天」，≤ 1000 字，超過截斷寫「…另 N 張」）。
- POST 通知匣 `{action:'add', from:'表單簽核', level:'normal', key:'apv-YYYYMMDD'}`；env `NOTIFY_INBOX_URL`／`NOTIFY_INBOX_TOKEN`（Eason 在 mini 填）。通知匣 from 清單要先加「表單簽核」。
- 沒有卡關就不送。送失敗：寫 log、隔 30 分鐘重試到 10:30。
- health()：連續兩天 digest 沒送成功 → warn。

## 10. 安全
- 沿用平台 token（authResolveSession_，每次重查 active）。pending／disabled 同仁一律擋。
- 照片路由只認 token，檔號猜到也拿不到（要過「看得到這張單」）。
- 單號、事件、匯出不放身分證、生日、地址；人事單的薪資只有路線上的人、人資看得到。
- 公開 repo：測試資料一律假名＋假編號。

## 11. 測試
- 純函式 `ApprovalRoute.gs`：權限表比對（四個邊界 5,000／5,001／10,000／10,001／30,000／30,001）、門市與總部兩種權限人、品牌總監依品牌找人、空缺往上、自己不能簽、全空交人資、快照不受改權限表影響——每條至少一個案例，含 §5.1 四個例子。
- mock 後端（照 `test/staff.mock.test.mjs`）：每支 action 的權限正反向、狀態轉移、MUTATING 鎖。
- jobs：照片 put/get 權限、180 KB 上限、JPEG 檔頭、孤兒清除、digest 組字與截斷。
- e2e（Playwright 全 mock）：送 8,600 元請款含照片 → 品牌總監核准 → 財務已處理；退回再送；門檻頁新增一級。
- minikit 套件：`test/runner/dzy-platform.test.js` 的 action 數、readActions 跟著改。

## 12. 部署順序（照 dzy-admin 教訓：先 mini、再前端）
1. mini：通知匣 from 加「表單簽核」；`.env` 填 NOTIFY_INBOX_URL／TOKEN（Eason）。
2. mini：同步新 .gs＋jobs.js → 重啟 → setupApprovals 建表＋預設門檻 → 外網打 apvThresholdGet 確認。
3. 推前端（新模組上架）。
4. Eason 用 BOSS 走一次 §5.1 四個例子（`?dryrun=1` 不寫入；之後用一張真的小額請款）。
回退：前端 `git revert`；後端新 action 沒人呼叫即無影響，資料表保留。

## 13. 刻意不做
自訂表單、代理人、主管 LINE 私訊、跟損益系統自動連動、Excel 檔格式（先 CSV）、照片以外的檔案（PDF）。

## 14. 設計審修正（2026-10-18 GPT 對抗審 29 條；**本節優先於前文**，衝突以本節為準）
審查原文：scratchpad（不進 repo）；逐條處置見 `review-design.md`。

### 14.1 版本與證據（審 #1、#10）
- 新表 `apv_revisions`（只追加）：`form_id, rev, at, body_json, amount, files_json, route_json, thr_ver, sha256`；sha256＝`body_json＋amount＋files_json` 的雜湊。每次送出／再送寫一列。
- apv_events 加欄 `sha256`：approve／reject／sign／handle 都記下當下 rev 的 sha256，證明「核准的是哪一版」。
- 權限表加欄 `ver`（整數，每次儲存 +1，整張表同一 ver）。`apvThresholdSave` 必帶 `expected_ver`，不符回 `conflict`。route_json 記 `thr_ver`。

### 14.2 並行與重送（審 #7、#8）
- 所有寫入 action 本來就在平台全域寫入鎖內（`Code.gs:96` LockService，一次一筆）。另外每支改單的 action 必帶 `rev`＋`step`（前端畫面當下的值），後端不符回 `conflict`（「這張單剛被別人處理過，請重新整理」）。
- `apvSubmit` 必帶 `client_id`（前端產生 UUID）；同一 sender＋client_id 已存在 → 回原單號，不另開。apv_forms 加欄 `client_id`。

### 14.3 狀態與每支 action 的前置條件（審 #3、#6、#14）
新增狀態 `exception`（路線找不到合格權限人）與 `voided`（作廢）。
| action | 只在這個狀態 | 其他前置 | 轉移到 |
|---|---|---|---|
| apvDecide approve | signing | 本人在目前這關的候選人裡、rev/step 相符 | 下一關或 handling |
| apvDecide reject | signing | 同上；原因必填 | rejected |
| apvSign | signing 且目前這關 role=`self_sign` | 本人＝subject；簽名檔已上傳且 owner＝本人 | 下一關 |
| apvResubmit | rejected | 本人＝sender | signing（rev+1、重算路線） |
| apvWithdraw | signing | 本人＝sender；尚無任何 approve | withdrawn |
| apvHandle done | handling | 本人屬承辦部門 | done |
| apvHandle return | handling | 本人屬承辦部門；原因必填 | rejected（送件人改完再送要**重新核准**） |
| apvReassign | signing 或 exception | platform.staff；新對象須是「該關 role 或更高 role」的合格人選、active、非 sender | signing（寫 override） |
| apvVoid | 任何非 done／voided | platform.staff 或 role admin；原因必填 | voided |
- **人資不能核准**：路線全空 → `exception`，人資只能「指派合格的人」（apvReassign），不能自己按核准（除非他本人剛好是合格權限人）。
- **董事長本人送的支出單** → 沒有更高的人 → `exception`，在晨報／首頁提醒 Eason（admin）處理；人資可改派給總經理。（替 Eason 先定，待他看。）
- override 存在 route_json.steps[i].override＝`{to, by, reason, rev, at}`；有 override 時那關只有 `to` 能簽，原候選人失權。

### 14.4 人事異動路線矩陣（審 #2、#4，取代 §5.1 人事那一行）
「直屬主管」＝用既有 `stfReviewNeed_` 對 subject 算出的那一種審核者（就是帳號認領的審核人，只往上一層）。
| kind | 誰能送 | 路線 |
|---|---|---|
| leave 離職 | subject 本人；subject 的直屬主管或更高（同一條組織鏈）；人資 | 主管送／人資送：先 `self_sign`（subject 已開通→本人電子簽名；沒開通→送件時附紙本簽名照，這關免）→ 直屬主管核准 → 人資承辦 |
| transfer 調職 | subject 的直屬主管或更高；人資 | 直屬主管核准 → 人資承辦 |
| raise 調薪 | subject 的直屬主管或更高；人資 | 總經理核准（一關）→ 人資承辦 |
- 直屬主管＝sender 本人 → 這關改成 sender 的直屬主管。總經理＝sender → 董事長。
- 直屬主管找不到 → 依 §5.2 順序往上（head→brand_dir→ceo→gm→chair），全空 → exception。
- 「同一條組織鏈更高」：同單位 sm、同品牌辦公室 oam 以上、同部門 hm、ceo／gm／chair。其他店長替別店同仁送 → 擋。

### 14.5 找不到人的觸發點（審 #9）
- 每次 apvTodo／apvGet／apvDecide 前，對 signing 單「懶式重解」目前這關：候選人全空 → 寫 skip、往上。
- jobs 每天 09:40 呼叫 `apvReconcile_`：對所有 signing 單做同一件事（處理「權限人被停用後沒人再打開」的單）。

### 14.6 金額（審 #11；唯一式子）
- 請購每列：`qty` 數字、0 < qty ≤ 9999、最多兩位小數；`price` 整數元、0 < price ≤ 1,000,000；`subtotal = Math.round(qty × price)`；`amount = Σ subtotal`；amount ≤ 10,000,000。
- 請款：`amount` 整數元、1 ≤ amount ≤ 10,000,000。
- 反例：qty=1.5、price=333 → subtotal=500（499.5 四捨五入）；負數、0、字串、NaN、Infinity 一律 `bad_amount`。前後端用同一支純函式（`apvCalcAmount_`，前端複製一份，測試逐字比對）。

### 14.7 誰看得到哪些欄位（審 #12、#15）
| 誰 | apvGet | apvList／apvExport |
|---|---|---|
| sender | 全部（自己填的）；人事單薪資看得到 | — |
| 路線上簽過或目前候選的人 | 他簽的那一版＋最新版；人事單薪資看得到 | — |
| 承辦部門（fin／purchase／hr） | 自己部門承辦的單，全部欄位 | 同左 |
| platform.staff／admin | 全部 | 全部 |
| 其他人 | 403 | 403 |
- 人事單**不存本機草稿**；請購／請款草稿照存，登出時清掉 `dzy.u.<id>.apv_draft_*`。送出結果不明的記號 `dzy.u.<id>.apv_unsure_<type>`（只有 `client_id` 與內容指紋、沒有表單內容）登出不清，見 `adv-cost-unit.md` 第 13 節。

### 14.8 承辦部門代碼（審 #13）
purchase → **`purchase`**（org 正本 `Staff.gs:1450`），expense → `fin`，personnel → `hr`。setupApprovals 檢查三個代碼都在 org 且啟用，不在就停。

### 14.9 照片與簽名檔生命週期（審 #16、#17、#18、#19）
唯一流程：`put`（jobs）→ `register`（.gs，狀態 `uploaded`）→ `bind`（apvSubmit／apvResubmit／apvSign 在同一筆寫入裡做）→ `read`。
- put：驗 token（`apvFileAuthorize_`）→ 寫 `apv-files/tmp/<檔號>` → 驗格式 → 去 EXIF（JPEG 拿掉 APP1–APP15 區段）→ 讀 SOF 寬高，任一邊 > 4000 拒絕 → `apvFileRegister_` 成功才 rename 到正式路徑；失敗刪 tmp。
- 種類 `kind`：`receipt`（JPEG ≤180 KB）、`sign`（PNG ≤100 KB，只給離職簽名，前端把簽名板 dataURL 轉 PNG 上傳）。
- bind 條件：owner＝本人、狀態 uploaded、檔案存在、該單照片 ≤5；改狀態 `bound`＋form_id＋rev。
- sweep（每天 04:10）：只刪 `uploaded` 且 > 24 小時，經 runGas 在寫入鎖內先改狀態 `deleting` 再刪檔。
- 人事單 body 加 `sign_file`（電子簽名檔號）或 `paper_files`（紙本簽名照，1～2 張）；requirements §3「人事不用照片」改為「只有離職紙本簽名例外」。
- apv_files 加欄 `kind`、`state`、`seq`（遞增，給備份水位用）。

### 14.10 照片備份（審 #20、#21、#22）
- 探到：通用備份端只收資料表（`kit/gas/backup/Code.js`：`action:'backup'` + sheets），**收不了圖檔**。
- 本期做：jobs 每天 04:00 依 `seq` 水位（存在 dataDir `apv-backup-state.json`，成功才推進）把新照片＋manifest（檔號、sha256、form_id、rev）打包到 `~/dzy-platform-data/apv-backup/apv-<YYYYMMDD>.tar`，留 30 份。
- **這不是異機備份**：上線前 Eason 要選（列在晨報）：A 擴充備份端加 `action:'file'`（推薦）；B 先接受「照片只有 mini 一份＋紙本收據留存」。未選之前照片功能照做，但首頁對 admin 顯示「照片尚無異機備份」。
- 還原演練：P4 裁判腳本含「從 tar 還原到空資料夾、逐檔核 sha256」。

### 14.11 每日彙整（審 #23、#24）
- 09:30 送（不是 09:50），失敗 5／15／45 秒重試三次，之後每 5 分鐘試到 09:55；key 固定 `apv-YYYYMMDD`，當天送成功（ok 且 added）就記在 `apv-digest-state.json`，不再送。
- 狀態 `last_run`＝`no_stuck`／`sent`／`failed`；health 只有連兩天 `failed` 才 warn。時間一律台北 UTC+8（jobs.js 既有做法）。
- 卡關定義擴大：signing／handling／**exception** 超過 72 小時；exception 不等 72 小時，當天就列。

### 14.12 匯出（審 #27、#28）
- 匯出依「承辦按已處理（done）的日期」所在月份，只含 done；每列帶送件日、核准日、處理日、單號、rev。
- CSV（Eason 2026-10-18 選）：UTF-8 BOM；任何以 `= + - @` 或 Tab／CR 開頭的文字格前面加 `'`。requirements「Excel」改為「Excel 打得開的 CSV」。
- 單位當月總表（全部單據頁；誰能看＝誰能匯出）：每個單位一列＋全集團合計。
  - 已處理＝匯出 CSV 的同一批（同一段篩選）：done 的費用請款與請購，依處理日歸月。
  - 尚未處理＝同單種、狀態 signing／handling／exception（退回、撤回、作廢不算），依送件日（created_at）歸月，只算呼叫者在 apvList 看得到的單（承辦部門只看得到自己部門 handling 的）。不併入已處理總額。
  - 分列依費用歸屬單位（有填歸屬算歸屬單位、沒填算送件人單位；整張單一個單位）；兩者不同時明細註明「送件人：品牌・單位」。畫面只列當月已處理或尚未處理筆數大於 0 的單位（看筆數不看金額；停用單位當月有單照列），全部都是 0 就顯示「這個月沒有費用請款或請購的單」。同品牌的單位排在一起：品牌順序照單位主檔的品牌清單，品牌內辦公室／總部在前、門市照單位主檔順序，對不到品牌的排最後；同名不同品牌的門市分列並帶品牌名。全集團合計不受分列方式影響。
  - CSV 的「單位」欄仍是送件人單位（不帶品牌）；最後一欄「費用歸屬單位」每列都填「品牌・單位」（總表分列用的同一個單位），按這欄加總＝總表各列的已處理金額。

### 14.13 API 契約（審 #25）
每支 action 的 request／response／錯誤碼寫在 `api.md`（正本）；P3 的假後端照 api.md 寫。sender、unit、route、handler_dept、amount（請購）一律伺服器產生，前端送了也忽略。

### 14.14 照片異機備份：方案 A（2026-10-18 Eason 選 A，取代 §14.10「未選之前」那段）
- 通用備份端（minikit `kit/gas/backup/Code.js`）新增 `action:'file'`：`{key, app, files:[{name:'YYYY/MM/<檔號>.(jpg|png)', sha256, mime, b64}]}`，每次 ≤30 檔、≤8 MB；存公司備份帳號雲端硬碟 `dzy-minikit-files-<app>/YYYY/MM/`（不分享），同名＝skipped、sha 不符＝bad。oauthScopes 加 drive；部署第 2 版（同一個部署 ID），Eason 2026-10-18 已在編輯器執行 authorizeDrive 授權。
- mini `apv.js`：04:00 本機 tar 之後，依水位 `offsiteSeq` 分批（≤30 檔、≤6 MB）送 `app='dzy-platform-apv'`，一批 ok 才推進；bad／缺檔進 pending 隔天重試。health：沒設 BACKUP_URL／KEY＝`apv_offsite_off`、有待送且 48 小時沒送完＝`apv_offsite_stale`。本機 tar 保留（雙保險）。
- 首頁「照片尚無異機備份」提醒因此不做。
- 2026-10-18 晚 Fable 審異機備份（中 2 低 5）修正，minikit 146aa59、備份端第 3 版：水位逐批落盤；一批 ≤10 檔／3 MB、逾時不立刻重送；**異機送出改獨立排程 04:20**（04:00 只做本機 tar、04:10 sweep）；BAD_REQ／AUTH 立刻亮 `apv_offsite_error`；網址格式錯 log 警告。未修：scope 改 drive.file（要重新授權，另排）、未綁單孤兒照片也會上雲端。

### 14.15 Codex 上線前審（2026-10-19）後的規格對齊
- **§14.5 修訂**：apvTodo／apvGet 讀取時只在記憶體重解（畫面與待辦即時正確），**不寫入**；寫入 skip 只在改單 action 前（apvOpenForWrite_，已在寫入鎖內）與每天 09:40 apvReconcile_。理由：讀取 action 不在寫入鎖內，讀時寫入會有併發覆寫風險。
- **§14.11 修訂**：通知匣回 `ok:true` 且 `added:false`（同一個 key 已在通知匣，多半是前一次其實送到、回應遺失）＝視為已送達，當天不再送；避免重複通知 Eason。
- **照片被人在 mini 上手動刪除後仍能綁單**：不改綁定流程（.gs 端讀不到磁碟）；改靠每天 04:00 備份時發現缺檔 → health `apv_backup_problem`。

## 15. 本人核准（2026-11-02 Eason 拍板；優先於前文）
- 請購／費用請款送出時，送件人本人就是金額那一級、或更高一級的權限人（APV_ROLES 由低到高 head→brand_dir→ceo→gm→chair；`apvSenderCovers_`，用送件人自己的組織脈絡、不比職級）→ 該關 `status:'done'`、`self:true`、`by`／`at`＝送件人／送出時間，同時寫一筆 `approve` 事件（note「本人核准（金額在自己的核決權限內）」，sha256 同 submit），直接 handling 交承辦。再送（resubmit）同樣判斷。人事異動不受影響。
- Eason 確認的範圍：品牌辦公室區督導（office 階梯 rank 2）＝單位主管，可自核店長級；兼任店長／兼任總監比照本職，可自核；承辦部門的人（例：財務部總監）自己送的費用請款可自核、也可自己承辦結案，**不擋**。
- 不自核：一般同仁、門市區經理 am（不是任何一級的權限人）、執行長送總經理級（總經理在執行長之上）、金額超過自己那一級。

## 16. 個人代墊核決表＋月底彙整（2026-12-14；個人代墊優先於前文）
開關 `APV_ADV_MATRIX_ON` 打開後送的個人代墊：依送件人職稱與單筆金額，由低到高逐關都要簽，不再自動附加財務部主管；另有月底彙整清單。正本 `adv-matrix.md`。其他單種不變。

**2026-12-15 第二版（開關 `APV_ROUTE_V2_ON`＝`1` 時取代上段；個人代墊與差旅餐費同一套；單位請款、人事異動不動）**：金額（單筆；差旅看整張合計）決定簽到哪一級——2,000 元以下區經理／督導、5,000 元以下總監、10,000 元以下執行長、超過 10,000 元總經理；從送件人的上一級起每一關都簽，店長不簽、不自簽、某關沒人自動往上；門市同仁→區經理→營運總監→執行長→總經理，區經理／督導／品牌辦公室→營運總監→…，總部部門→自己部門總監→…，央廚→廚藝總監→…，總監→執行長→總經理，執行長→總經理，總經理與董事長互簽（一方空缺由執行長代簽）；同一人出現在兩關只簽一次（保留較高關）；簽完直接進匯款清單，不經財務部主管。已送出的舊單照原路線簽完。正本 `adv-matrix.md` 第 10 節；使用者看的說法在 `apps-script/platform/AiHelpSeed.gs`（AI 小幫手題庫）與核決權限頁（`modules/approvals/thr-adv.js`）。

## 17. 離職單承辦＝離職登記＋結案（2026-12-15；離職單優先於前文）
- 離職單的日期欄（資料欄位仍叫 `effective`）畫面一律叫「最後上班日」，送單頁加小字「填最後一天上班的日期」；調職、調薪照舊叫「生效日」。
- 人資在「待我辦」按離職單的「已處理」→ 對話框：對象、最後上班日（預帶 `body.effective`，可改）、承辦備註（選填）。「登記離職並結案」＝一次完成離職登記＋結案；「只結案，不登記離職」要寫原因（進承辦備註）。
- 後端 `apvHandle`（result=done、personnel／leave）多收 `leave:{last_day}` 或 `leave:{skip:true, note 必填}`：對象一律取單上的 subject；帶 last_day 時走 `StaffClock.gs` 的同一套離職登記（`clkLeaveTarget_`＋`clkLeaveCheck_`＋`clkLeaveWrite_`，`staffLeave` 也用它們，規則只有一份）。**權限不放寬**：承辦人沒有「同仁名單」權限、登記自己、對象已停用、日期不合法 → `leave_failed`（附原錯誤訊息與可請誰處理），單子仍在承辦中、名單不動。順序：全部檢查 → 寫離職 → 結案；離職寫了但結案寫入失敗，重按同一天的日期可完成（冪等）。沒帶 `leave`（舊前端）＝照舊只結案；非離職單帶 `leave` → `bad_request`。
- 結案事件 note：「已登記離職，最後上班日 YYYY-MM-DD」（有承辦備註則接「；承辦備註：…」）或「未登記離職：<原因>」；`staff_log` 照既有 `leave_set`。主管核准、本人簽名流程不變，核准時不停用任何人。
- `apvGet` 對「能承辦這張承辦中離職單的人」多回 `leave_info:{last_day, disabled, block}`（已登記的離職日、帳號是否已停用、目前登記會被擋的原因），其他人不回。
- 部署順序：後端先、前端後（舊前端不帶 `leave` 照舊可用）。

## 18. 單位請款固定三關（2026-12-23 主管定案；單位請款優先於前文）
開關 `APV_UNITPAY_V2_ON` 恰好 `1` 時，新送與退回再送的單位請款（`type=unitpay`）不分金額、不看核決權限表，依序三關都要簽。個人代墊、差旅餐費、人事異動、舊單種不變。

**2027-01-02**：費用可以算別的單位，這時第 2 關改看**費用歸屬單位**的會計，第 1、3 關不變；沒選別的單位跟下面完全相同。規則、契約、退版見 `unitpay-cost-unit.md`。

### 18.1 規則
| 關 | 誰簽 | 送件人本人就是這一關的人 | 沒人 |
|---|---|---|---|
| 1 單位主管 | 看送件人主要單位：總部所有部門→執行長；門市、品牌辦公室→同品牌辦公室總監 `odir`；央廚→廚藝總監 `rdd`。店長、區督導、部門總監都不簽，任何兼任都不算 | 不自簽，往上：總監→執行長；執行長→總經理；總經理、董事長→執行長 | 往上：執行長→總經理→董事長，永遠排除送件人；全空＝`exception` |
| 2 單位會計 | 匯款清單「單位會計」（`apv_accountants`）設定中，這張單送出時單位目前有效的人（在職、已開通、主要或兼任財務部，`apvAcctLive_`），任一位可簽。每次即時查：換會計後，簽核中的單跟著新會計 | 送件人在名單內→送出即通過（`self`） | 略過，直接到第 3 關；不往執行長找、不 `exception` |
| 3 財務部主管 | `fin_head`，與第 15 節之後的現行做法相同 | 視同核准（`self`） | 執行長以上（現行做法） |

- **同一人**：相鄰兩關是同一人→簽一次，後面那關自動完成（`dup`）並寫事件。判斷看「前一關實際按核准的那個人」是否在這一關的名單，所以會計有兩位時只有自己簽的那位算數。被略過的關不算隔開（沒有會計時，第 1、3 關算相鄰）；自動通過（`self`）的關算隔開。被改派的關不自動完成；改派失效後補出來的那一關也不自動完成（2026-12-25，那一關本來就停著在等人簽）。已經停在某一關等人簽時，之後改會計名單不會讓那一關自動通過。
- **不相鄰不合併**：執行長送單＝總經理簽第 1 關→會計→總經理（兼財務部主管）再簽第 3 關。
- **送出後送件人調動**：第 1、2 關照送出當時的單位找現任的人（`route.unitpay.unit`）。
- **撤回**：只有 `self` 的關、還沒有別人簽過→可以撤回。
- **改派**（人資）：第 1 關＝這一關或更高一級，`exception` 時整串都可以；第 2 關＝該單位有效會計＋財務部主管；第 3 關照現行做法；送件人一律除外。三關都每次重驗：改派的人離職、停用，或不再是上面允許的人選（會計名單拿掉他、總監調走、財務部主管換人）→改派失效，回到這一關原本的規則重新找人（第 3 關＝財務部主管），事件有記錄；仍是合格人選就一直有效。重驗與改派當下用同一支 `apvReassignMembers_`。
- **看單**：曾被改派、但沒有真的核准或退回的人，改派失效、改給別人或單子結束後就看不到單與附件；真的簽過的人一直看得到。其他單種見第 19 節。
- 簽完照舊進匯款清單，由單位會計標記已匯款。會計簽核靠「輪到他」取得看單與附件的權限，不需要匯款清單權限；還沒輪到之前看不到。

### 18.2 資料形狀（新增的欄位）
- `route.unitpay = {v:2, unit, chain[, cost_unit]}`：有這欄＝固定三關（快照）；`cost_unit` 只有費用算別的單位才有。`chain`＝第 1 關從誰開始、空缺依序找誰。
- 第 1 關 `step.gate='unit_head'`，`role` 是 `adv_ops`／`adv_ck`／`ceo`／`gm`／`chair`（空缺往上時會多幾關，`gate` 不變）；第 2 關 `gate='unit_acct'`、`role='unit_acct'`；兩關都帶中文 `label`。第 3 關沿用現行 `fin_head`，沒有 `gate`、沒有 `label`。
- `step.override.ex=true`：這次改派是在 `exception` 時做的（可選的人是整串，重驗時用同一個範圍）；簽核中的改派沒有這欄，其他路線也不會有。
- `apvRoutePreview`：`data` 多 `unitpay:{v, unit, unit_name}`；開關開時單位請款可以不帶 `amount`（`undefined`／`null`／空字串），有帶就照舊檢查。與送出共用 `apvRouteFor_`。
- `apvGet`、`apvRoutePreview`：還沒輪到、目前又沒有有效會計的第 2 關帶 `vacant_skip:true`（輪到時會略過）。
- `apvThresholdGet`：開關開時多 `data.unitpay_v2_on:true`。

### 18.3 開關與退回
1. 開之前：匯款清單的單位會計設定要先對；minikit 的 `app.json` `props` 要有 `APV_UNITPAY_V2_ON`；前端要認得 `unit_acct`。
2. 關開關（設 `0`＋重啟平台）：新送與退回再送回到核決權限路線（與改版前逐字相同）；已送出的單看快照，照固定三關簽完。**所以關開關後程式要留著。**
3. 退程式到本版之前：先關開關，並確認 `apv_forms` 裡 `type=unitpay`、`status` 是 `signing`／`exception`、`route_json` 含 `"unitpay"` 的是 **0 張**（舊程式不認得 `unit_acct`，會往上找不到人變成 `exception`）。`rejected`、`handling`、`done` 不受影響。

### 18.4 測試
`test/apv-unitpay-route.mock.test.mjs`（每種送件人×金額、空缺、換會計、兩位會計、附件、同一人、退回再送、撤回、作廢、改派、調動、開關、送出到匯款）；`test/apv-unitpay-route-off.test.mjs`（開關關＝所有單種、開關開＝其他單種，與改版前逐筆相同；對照檔重產方法在測試檔頭）；`test/apv-unitpay-override.mock.test.mjs`（改派重驗、失效後的看單權、其他單種不變）；`test/apv-unitpay-lapse-dup.mock.test.mjs`（改派失效補的那一關不自動完成）。

## 19. 改派的資格每次重驗（2026-12-23 主管定案；優先於 §14.3「有 override 時那關只有 `to` 能簽」）
適用：單位請款固定三關（第 18 節）、個人代墊 `advance`、差旅餐費 `travel`、人事異動 `personnel`（離職、調職、調薪）；新路線、舊路線、已送出還沒簽完的單都是（`Approvals.gs` 的 `APV_OVCHECK_TYPES`）。**不適用**：請購、費用請款（已停送，只剩舊單）、開關關時送的單位請款，照舊。

- **還算不算數**：每次讀單、簽核、每日對帳都用改派當下的同一支 `apvReassignMembers_` 重驗（`apvOverrideLive_`）。仍是合格人選就一直有效；離職、停用、卸任、調走，或變成送件人、當事人本人 → 失效。
- **`exception` 時的改派**可選的人較寬，記 `step.override.ex=true`，重驗用同一個範圍。
- **失效後**：這一關標 `skipped`、留事件「改派的人目前不能簽…」，補一關從原本的規則重新找人，再照各路線的規則往上、合併、自動完成；不會少簽一關，全都沒人才 `exception`。從哪裡找起：
  | 路線 | 從誰找起 |
  |---|---|
  | 人事異動、舊路線（沒有 `matrix`） | 這一關最原本的權限人（往上補過也回到最前面那位） |
  | 核決表（`matrix`） | 同一級；沒人往上補出來的關＝這筆金額所需的最高一級；只剩本人核准的單＝`matrix.chain` 第一位，失效前試過的重算 |
  | 單位請款固定三關 | 第 18 節 |
- 補的那一關照原本的規則走，包含「同一人前面簽過就自動完成」（第一版核決表）。固定三關例外：補出來的那一關不自動完成，要本人按（與沒改派過、停在那一關時名單才加人的情形一致；2026-12-25）；它沒人略過之後的下一關照常判斷相鄰同一人。
- 失效一旦寫回單子，那個人恢復資格也不會自動復活，要人資重派；還沒寫回前就恢復則照舊有效。
- **看單**：曾被改派、但沒有真的核准、退回或簽名的人，改派失效、改給別人或單子結束後看不到單與附件（含已簽完的舊單）。人資、承辦部門、匯款清單的看單權不變。
- 月底彙整清單沒有改派，不受影響。
- 測試：`test/apv-reassign-recheck.mock.test.mjs`（9 種路線 × 每一關 × 每一位合法人選，失效後與沒改派過的同一張單逐關比對）、`test/apv-unitpay-override.mock.test.mjs`。
