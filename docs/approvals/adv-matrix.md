# 個人代墊核決表＋月底彙整清單（2026-12-14）

適用 `type=advance`（個人代墊）；2026-12-15 起差旅餐費 `type=travel` 在另一個開關打開後也走同一張表（1.6 節）。單位請款、費用請款、請購、人事異動的路線與行為不變。
本文件優先於 `spec.md` §5、§15 與 2026-11-18「個人代墊最後一關一律財務部主管」的定案（僅限開關打開之後送的個人代墊，以及 1.6 節開關打開後送的差旅餐費）。

2026-12-15 主管兩條變動（原話與決定紀錄見 `progress.md`）：① 總部各部門的「部門同仁」第一關都給自己部門的總監（1、1.2、1.5 節）；② 差旅餐費改跟個人代墊走同一張表、沒有財務部主管那一關（1.6 節）。

## 1. 規則（主管原圖；金額是「單筆」，含上界；有標記的人由低到高逐關都要簽）

| 送件人（主要職稱） | 第 1 級 | 第 2 級 | 第 3 級 | 第 4 級 |
|---|---|---|---|---|
| 店長 `sm` | ≤2,000 區經理 | ≤5,000 ＋營運總監 | ≤10,000 ＋執行長 | 以上 ＋總經理 |
| 區經理 `am`、督導 `osv` | ≤3,000 營運總監 | ≤8,000 ＋執行長 | 以上 ＋總經理 | |
| 部門同仁（總部任何部門的 `hs`；2026-12-15） | ≤3,000 自己部門的總監 | ≤8,000 ＋執行長 | 以上 ＋總經理 | |
| 總監（`hm`、`odir`、央廚 `rdd`） | ≤9,000 執行長 | 以上 ＋總經理 | | |

**圖上沒有的送件人**（`pt`、`ft`、`ofs`、`ceo`、`gm`、`chair`、央廚 `pt`／`ft`／`fm`）：照現行「核決權限表」的級距，一位權限人簽。

「部門同仁」表取代原圖的訓練專員、工程主任、專案經理三列（級距相同）：主管 2026-12-15「每個部門都是給自己部門總監簽」。結果：訓練部、工程部、財務部同仁跟原本一樣；其他部門（人資、資訊、加盟、採購、行銷、管理、品牌發展…）原本給財務部總監，改給自己部門的總監；部門沒有主要職稱總監（例：管理部）＝那一關沒人、略過往上（1.3-1，通常是執行長）。

簽完最後一關就是 `handling`＝匯款清單待出帳，**不再自動附加財務部主管**。

### 1.1 職稱對到系統裡的誰（唯一一處：`ApprovalRoute.gs` 的 `APV_ADV_MATRIX`，換對應、換級距都只改那裡）

| 圖上 | 系統 |
|---|---|
| 區經理 | 這家店所屬區域的唯一負責人（區域設定；職稱 `am` 或 `osv`）。不看 `REGIONS_ON` 開關 |
| 營運總監 | 主要單位＝同品牌辦公室、主要職稱 `odir` |
| ○○部總監（部門同仁的第一關） | 送件人**送出當時**的主要部門（`matrix.dept`）。`APV_ADV_HEADS` 有指定該部門 → 只認那一位；沒指定 → 主要單位 `dzy-hq`、主要部門是該部門、主要職稱 `hm`。部門空白、停用或查無 → 沒人（不猜部門）。顯示名稱＝org 正本的部門名稱＋「總監」（例：資訊部總監） |
| 執行長／總經理／董事長 | 主要職稱 `ceo`／`gm`／`chair` |

- 都要在職且已開通帳號。**只看主要單位、部門、職稱；兼任（`extra_depts`、`store.sm@`）一律不算**，套哪張表也是。這個限制涵蓋開關打開後的所有個人代墊（含走現行級距的人），不影響其他單種與考勤。
- 每關預期一位。查到兩位以上：任一位可簽，該關帶 `warn:'multi'`，核決權限頁資料也有警示。

### 1.2 指定簽核人 `APV_ADV_HEADS`

格式 `<部門代碼>:<編號>,…`（例 `training:<編號>,eng:<編號>,fin:<編號>,it:<編號>`；編號＝`DZY` 加三位數；大小寫、前後空白不拘；可只寫一部分）。
部門代碼＝org 正本裡**啟用中**的總部（`dzy-hq`）部門（2026-12-15 起；原本只收 training／eng／fin）。停用的部門、不存在的代碼都算「看不懂」（下一段）。被指定的人不必是該部門的人。
指定的人不在職、查無、格式錯、同部門寫兩次 → **那一關視為沒人**（略過、往上），帶警示；不會改找該部門總監，也不會讓送單失敗。
整段看不懂（例 `fin=DZY901`、部門代碼打錯）→ 不知道指的是誰，所以「沒有被正確指定的部門」全部視為格式錯。
關卡在送單時凍結，**人是輪到那關時才找**（同現行）：改指定人，還沒簽的關就由新的人簽。

### 1.3 邊界

1. **某關沒人** → `skipped`，往後面的關走。**這筆金額所需的最高一級沒人** → 由表上更高一級補（區經理→營運總監→執行長→總經理→董事長）；補到底都沒人 → `exception`，等人資改派。
   - 設計決定：例「店長 5,000、品牌沒有營運總監」＝區經理＋執行長，而不是只有區經理（他的權限只到 2,000）。要改成「低的關有人簽過就算」→ `APV_ADV_MATRIX.topVacantUp` 設 `false`。全部沒人時兩種設定都會往上。
2. **送件人本人就是某關的人** → 該關 `skipped`（`self_skip:true`），其餘照簽，規則同 1；不會自己簽自己。
3. **同一人後面又輪到** → 自動完成：`status:'done'`、`dup:true`，並寫一筆 `approve` 事件「前面的關已簽過，○○這一關自動完成」。例：財務指定人＝總經理，財務部同仁 8,001 以上＝財務部總監（他）→ 執行長 → 總經理自動完成。被人資改派的關不自動，要本人按。
4. **走現行級距、而且送件人本人就是權限人**（整張只剩本人核准）→ 多留**一關非本人的高層**，簽一位就好。會這樣的身分（以預設核決權限表）：廠長 ≤5,000、執行長 ≤10,000、總經理 ≤30,000、董事長任何金額。
   - **不是財務部主管**（2026-12-14 主管定案：最後一關不用給財務部主管）。新規則的個人代墊與月底清單，任何情況都不會出現 `fin_head`。財務部同仁第一關「財務部總監」（部門總監）是另一回事，照舊。
   - 找誰：先找職級比送件人**高**的（由低到高，第一位有人的）；比他高的都沒人，才用**非本人的最高可用一位**（由高到低）；一個都沒有 → `exception`。只看主要職稱、要在職且已開通。

     | 送件人 | 依序找 |
     |---|---|
     | 廠長（及其他非高層） | 執行長 → 總經理 → 董事長 |
     | 執行長 | 總經理 → 董事長 |
     | 總經理 | 董事長 → 執行長 |
     | 董事長 | 總經理 → 執行長 |

     同職稱另外還有一位（正常不會有）→ 他排在「比送件人高的」之後、「比送件人低的」之前。**送出後才到任的也算**：還在簽的單會自動輪到他；已經 `exception` 的單由人資改派給他（含修正前就送出的舊單）。
   - 這個順序在送出時凍結在 `matrix.chain`（這種路線的 chain 不是由低到高）；人仍是輪到時才找。程式：順序在 `ApprovalRoute.gs` 的 `apvAdvEyes_`；凍結時沒有同職稱的人＝chain 少了送件人自己的職稱，用的時候由 `apvAdvEyesFull_` 補回原位、`apvAdvNext_` 只在真的另有一位時才排進去（不改寫 `route_json`，也不多出一關空的）。
   - 金額超過自己權限的（例：總經理 30,001 以上 → 董事長）不是這一條，照 1.3-1 往上；董事長沒人 → `exception`。
   - 主管說的「連最高級都是本人才沿用本人核准」：圖上的送件人都在簽核人之下，不會發生；會發生的只有上述身分，並多留一位非本人。
5. 人資改派：只能給這一關或表上更高一級的人；`exception` 時從「這筆金額所需的最高一級」起算，不能降級。1.3-4 那一關：簽核中只能派給同級或更高的高層；`exception` 時名單內的非本人高層都可以。

### 1.4 送出後調動（只限有 `matrix` 的單）

送件人送出後換品牌、店、區、總部部門或職稱，**已送出、還沒簽完的單不跟著人走**：

- **找人**：未簽的關一律用**送出當時的單位**（`apv_forms.unit`）**與部門**（`matrix.dept`）找，找到的是**現任者**（主管換人＝新任的人簽）。待辦、單張、收據照片、核准退回、改派人選、`exception` 恢復、每日對帳都同一套。
- **誰看得到**：新單位的主管看不到、也不能簽（回 `not_found`）；送出時單位輪到的人看得到、能簽。
- **關卡與級距**維持送出時凍結：店長升區經理，舊單仍照店長表簽完。調走又調回也不會多出或少掉關卡。
- **不能自簽**：送件人自己變成舊單位那一關的主管 → 那一關照 1.3-2 略過，也不能改派給他。
- **退回再送、新送的單**：照再送當下的新單位、職稱、開關重建（新的一版）。第一版簽過或退回過的人仍看得到單，但不能簽第二版。
- **送件人離職或停用**：照現行，單子留在原處、由送出時單位的人照常簽完；要停掉由人資作廢，被退回時只有本人能再送。
- 沒有 `matrix` 的單（舊路線的個人代墊、其他單種）：照舊跟著送件人「現在」的單位找人，這次沒有改。

做法：`Approvals.gs` 的 `apvRCtx_` 對這類單改用月底清單同一支 `apvAdvmRCtx_`；建新版路線的 `apvRouteFor_` 固定用現在的身分。

### 1.5 相容性：2026-12-15 以前送出的單（舊快照）

- 關卡凍結在 `route_json`，人是輪到時才找。舊單的關卡代碼是 `adv_train`／`adv_eng`／`adv_fin`（`matrix.table`＝`trainer`／`engineer`／`pm`），新送的單一律是 `adv_dept`（`matrix.table`＝`dept`）。
- 三個舊代碼**保留在 `APV_ADV_MATRIX.roles`**，部門固定（training／eng／fin），找人規則與改版前逐字相同（指定人 → 只認他；沒指定 → 該部門主要總監；兼任不算）。所以舊單照舊找到同一位：例「採購部同仁 12/14 送的 3,000」舊快照是 `adv_fin` → 仍給財務部總監簽，不會變成採購部總監。測試：`test/apv-adv-dept.test.mjs` 第 6 段（`test/fixtures/apv-adv-legacy-routes.json` 用改版前的 .gs 產生）。
- `APV_ADV_HEADS` 放寬只多收其他部門的鍵；training／eng／fin 的解析不變。
- 月底清單：同月同時有舊單與新單 → 角色聯集照舊（例：採購部同仁＝財務部總監＋採購部總監兩關；訓練部同仁＝`adv_train`＋`adv_dept` 同一人，第二關自動完成）。層級都是 20（`APV_ADV_LEVEL`）。
- 不要刪三個舊代碼：還有簽核中、例外、月底清單（簽核中、退回）的舊單時，刪掉會變「找不到簽核人」。

### 1.6 差旅餐費（`type=travel`）走同一張表（2026-12-15，主管「選項一」）

- 開關 `APV_TRAVEL_MATRIX_ON` 恰好 `1`、**而且** `APV_ADV_MATRIX_ON` 也恰好 `1` → 新送與退回再送的差旅單照本表建路線（同一支 `apvAdvBuild_`）：同一張表、同樣的略過／本人不簽自己／最高一級沒人往上補／`exception`、不在表上的送件人走現行級距＋只剩本人核准多留一位非本人高層（1.3-4）。**金額＝整張單的核定總額**（後端 `apvTravelCalc_` 算的合計）。
- **不附加財務部主管**；簽完 `handling` 進匯款清單（承辦照舊 `fin`）。推損益、匯款清單、差旅金額、費率、30 天期限都不變。
- 任一個開關不是恰好 `1` → 差旅照舊（核決權限一關＋財務部主管），與改版前逐字相同（`test/apv-adv-off.test.mjs`、`test/apv-travel-matrix.test.mjs` 第 2 段）。關掉個人代墊開關＝差旅也一起退回舊路線（兩邊共用同一張表，避免只剩一邊在用）。
- 已送出的差旅單看路線快照、不看開關；有 `matrix` 的差旅單跟個人代墊一樣用送出時的單位／部門找現任者（1.4）。
- **月底彙整清單不收差旅**（產生時只挑 `type=advance`）。
- `apvTravelQuote` 的 `data.route` 在走本表時多 `matrix`，形狀同 `apvRoutePreview`（`table`、`name`，不是 `spend` 時另有 `ladder`、`at`；只有角色名與金額上限、不含人名）。開關關＝沒有這欄。
- 例：品牌辦公室區督導送 953 元差旅 → 第一關是同品牌辦公室的營運總監（原本：本人就是品牌辦公室的單位主管 → 本人核准 → 財務部主管）；該品牌沒有營運總監 → 略過給執行長。

## 2. 路線資料（`apv_forms.route_json`）

新規則的單多了 `route.matrix`，關卡多了 `mx`、`label`；沒有 `matrix` 的單走原本的程式。

```json
{"v":1,"thr_ver":0,"row":{"seq":3,"max":10000,"role":"ceo"},"handler":"fin",
 "matrix":{"v":1,"table":"store","name":"店長","dept":"","chain":["adv_area","adv_ops","ceo","gm","chair"]},
 "steps":[{"role":"adv_area","label":"區經理","mx":1,"scope":"<單位>","of":"<送件人>","status":"pending"}]}
```

- `matrix.dept`：送件人**送出當時**的部門（`apv_forms` 只記單位）。逐關找人（1.4）與月底清單分張都用它。
- `matrix.table`：`store`／`area`／`trainer`／`engineer`／`pm`／`director`，或 `spend`（現行級距）。
- 新的 `role`：`adv_area`、`adv_ops`、`adv_dept`（2026-12-15 起的部門總監；`scope`＝`dzy-hq/<部門>`、`label`＝「<部門>總監」）；舊單另有 `adv_train`、`adv_eng`、`adv_fin`（1.5）；其餘沿用。
- `matrix.table`：新送的是 `store`／`area`／`dept`／`director`／`spend`；舊單可能是 `trainer`／`engineer`／`pm`。差旅單（1.6）也有 `matrix`。
- 關卡可能另有：`self`（本人核准）、`dup`（自動完成）、`self_skip`（本人所以略過）、`warn`＝`multi`／`head_not_found`／`head_inactive`／`head_bad_format`。

## 3. 月底彙整清單

每位送件人每月一張（月中調動過＝依送出時單位分張，見下），列當月送出的每一筆；請「各單依單筆金額實際需要的權限人」**聯集**，由低到高各簽一次。不影響原單簽核、出帳、損益、匯款清單。

- **算進來**：狀態 `signing`、`handling`、`done`、`exception`。**不算**：退回未再送、撤回、作廢。沒有單的人不產生。
- **簽核人**：每張單扣掉「略過的關、本人核准的關、自動附加的財務部主管」後的角色聯集；**不用月合計套級距**。只剩本人核准的單（含舊規則、整張清單都是本人核准）→ 同 1.3-4，從名單第一位重新找起，至少一位非本人，不是財務部主管。找人、略過、往上、自動完成都跟原單同一套。
- **最後一關沒人時的候補**（2026-12-14 外部審查第三輪）：只能找對這張清單**每一筆**都有資格的人：只剩本人核准的那筆＝任何一位非本人高層；其他＝不低於該筆所需的最高一級。沒有這種人 → `exception`。例：總經理 800＋40,000，董事長離職 → 執行長能補 800 但不能補 40,000，所以整張看不到也簽不到；只有 800 的清單照舊由執行長補。做法：產生時就把不合格的候補從清單的 `matrix.chain` 拿掉（`apvAdvmRoute_`）；`matrix.own`＝送件人自己的職稱，另有一位同職稱的人時才輪到。
- **調動＝分張**（2026-12-14 外部審查後補）：唯一鍵是「送件人＋月份＋**送出當時的單位**（總部再加部門）」。沒調動的人仍是每月一張。
  - 清單裡每一關的人、每張單需要哪些關，都用**送出當時的單位／部門**找，不用送件人現在的身分。A 品牌時期的單只給 A 的區負責人、營運總監，B 的只給 B；兩邊互相看不到，也不會因為送件人調過去而看到舊單。
  - 找到的是**現任者**：區負責人、營運總監、指定人後來換人，還沒簽的關就找新的人。
  - 送出後調動過的單，需要的關卡以「送出當時凍結的路線」（`apv_revisions.route_json`）重算：舊規則的單會照送件人現在的單位略過關卡，不能直接拿來用（新規則的單已不受調動影響，見 1.4）。
  - 總部部門：新規則的單看 `matrix.dept`；舊規則（核決表開關關）的單看「單位主管」那關的範圍。舊規則又沒有單位主管關的總部單＝查不到送出時部門，自成一張（寧可多一張，不猜部門）。
- **歸屬（不漏、不重）**：一次送出＝「單號＋版次」。不變式：**每次送出，在產生當下仍有效的版本，恰好進一張清單。** 產生當下把**到那一刻為止、還沒進過任何清單**的都收進來：
  - 月底產生後到午夜前才送的 → 進**下個月**的清單，該筆 `carry:true`；那個人（在那個單位）當月還沒有清單的話，隔天補產時補一張當月的。
  - 進過清單後才被退回、改金額再送 → 是新的一次送出，進再送之後的那張清單（`prev_list`＝之前列在哪張）；舊清單內容不變，該筆 `valid:false`、`superseded:true`、`moved_to`。
  - **月底到補產之間退回又重送**（已知、刻意如此）：例 12/31 23:50 送出 v1、當時沒有 12 月清單，1/1 00:20 補產前被退回並重送成 v2 → 以補產當下有效的版本為準：v1 不進任何清單（它已經不算數），v2 是 1 月送出的，進 1 月清單。金額只算一次，不會漏。
  - 合計：`total`＝凍結的；`total_valid`＝目前仍算數的。所有清單的 `total_valid` 相加不會重複算。
  - 第一次打開開關：之前送出、從沒進過清單的個人代墊會一起進第一張（目前正式環境 0 張）。
- **重跑**：清單編號 `ADM-YYYYMM-<編號>`，同月第二張起加 `-2`、`-3`（前 10 碼固定帶月份；尾碼只是流水號，不代表單位）；同一個唯一鍵已有就跳過。
- **寫到一半中斷**：寫入順序固定「明細 → 事件 → 清單主列」，主列是完成點。主列沒寫成＝那一版不存在（畫面看不到）；再做一次時，同「清單編號＋清單版次＋單號＋送件版次」的列原地覆寫，多出來的清空，不會重複。讀取時同一鍵也只算一列。產生與重新送簽都走同一支 `apvAdvmWrite_`。
- **凍結**：明細與雜湊在產生時寫死；核准事件記當時的雜湊。
- **退回**：該關的人寫原因退回 → `rejected` → 送件人待辦出現 → 他處理完（例：請人資作廢重複的單）按「重新送簽」並寫說明 → 版次＋1、每關重簽。明細只從原本那幾筆來，不加新單：
  | 原單現在的樣子 | 重新送簽後 |
  |---|---|
  | 原本那一版仍有效 | 重新凍結，計入 |
  | 已作廢、撤回、退回還沒再送 | 拿掉 |
  | 已改成新版，新版是**清單那個月、同一個單位**送出、還沒進別張清單 | 換成新版，計入 |
  | 已改成新版，其他情形（跨月、換單位、已在別張） | 舊版那一列**留著看、不計入**（`moved`）；新版進它自己送出月份的清單 |

  一筆有效的都不剩 → `voided`，待辦消失，不用再簽（改列的列仍看得到）。舊版明細保留。
- **沒人可簽** → 顯示 `exception`，管理者待辦看得到；補到人就自動接上（狀態每次現算，不必改派）。
- **誰看得到**：送件人、這張清單的簽核人（含還沒輪到的、簽過或退回過的）、系統管理者、財務部主管（沿用現行 `apvIsFinHead_`）。人資（`platform.staff`）與會計（`platform.remit`）看不到。

- **明細只給凍結的那一版**（2026-12-14 外部審查第二輪）：看得到清單的人，不一定有權看原單的新版（例：送件人換品牌後改金額再送，舊品牌的主管打不開原單）。所以任何讀者（含送件人、管理者）從清單拿到的每一列，都只有該列凍結那一版的金額、事由、日期、類別：
  - 原單還是同一版 → `now` 給那一版目前的狀態（例：已退回、已作廢）。
  - 原單已有新版 → 只標 `superseded:true`，`now` 是 `null`；新版的版次、金額、狀態、事由、單位都不給。要看新版請開原單（`apvGet` 自己會檢查權限）。
  - `moved_to`、`prev_list` 是別張清單的編號 → 這位讀者看得到那張清單才給，否則空字串。
  - 列表、待辦、核准／退回／重新送簽的回應與紀錄文字，只有清單自己的筆數、合計、關卡與簽核人寫的說明，不含單據版次內容。

### 3.1 資料表（第一次產生才建，不進 `setupApprovals`；自動含在平台每日備份）

- `apv_adv_monthly`：`id, month, emp, unit, dept, status, count, total, route_json, step, rev, sha256, created_at, updated_at`（一張清單一列；`unit`／`dept`＝送出當時的；status＝`signing`／`rejected`／`done`／`voided`）
- `apv_adv_monthly_items`：`list_id, list_rev, seq, form_id, form_rev, submitted_at, spend_date, desc, category, amount, status, need, prev_list, moved`（一筆一列；已完成的版次只追加不改，寫到一半的版次才會覆寫；`need`＝角色代碼逗號分隔；`moved`＝`1` 是已改成新版、只留著看的列）
- 簽核紀錄寫在既有的 `apv_events`，`form_id`＝清單編號。

## 4. API（都走平台 `/exec`，回應外層照 api.md）

| action | 請求 payload | 回應 data |
|---|---|---|
| `apvAdvMonthlyList`（讀） | `{month?:'YYYY-MM'}` | `{on, lists:[List]}`，只有我看得到的，新的在前 |
| `apvAdvMonthlyGet`（讀） | `{id}` | `{list: List＋{items, total_valid, events}}`；看不到＝`not_found` |
| `apvAdvMonthlyDecide`（寫） | `{id, rev, step, decision:'approve'\|'reject', note}`（退回必填 1～200 字） | `{status, step}` |
| `apvAdvMonthlyResend`（寫） | `{id, rev, note}`（必填 1～200 字；只有送件人） | `{status, rev, count, total}` |

```
List: {id, month, status:'signing'|'rejected'|'done'|'exception'|'voided', rev, step, sender:{emp,name,unit_name,brand_name,dept_name}, count, total,
       steps:[{role,label,status,by,at,dup,self_skip,warn,candidates:[{emp,name}]}], created_at, updated_at,
       can:{decide,resend}, reject_note?:{note,by,at}}
items: {form_id, form_rev, submitted_at, date, desc, category, amount, status, need:[{role,label}], carry, prev_list,
        now:{status,rev,amount}|null（原單有新版＝null）, valid, superseded, moved_to}
events: {at, rev, actor:{emp,name}, action:'submit'|'skip'|'approve'|'reject'|'void', note}
```
- `count`、`total` 只算有效的；`items` 可能比 `count` 多（含 `superseded` 的列）。
- 顯示規則：`superseded && moved_to` →「已改列到 <moved_to 的清單編號>」（例「已改列到 ADM-202701-<編號>」）；`superseded && !moved_to` →「已重新送出」（還沒進清單，或這位讀者看不到那張）；`!valid && !superseded` → 看 `now.status`（退回、撤回、作廢）。
- `sender.unit_name`＝送出當時的單位。不同品牌有同名的店，同一個月可能有兩張 → 標題要帶 `brand_name`（總部帶 `dept_name`）。
錯誤碼：`conflict`（版次或關卡不符）、`forbidden`、`not_found`、`bad_request`、`unauthorized`、`not_inited`。

既有 action 的變動：
- `apvTodo`：多 `data.monthly:[List＋{act}]`，`act`＝`sign`（輪到我簽）／`resend`（我的清單被退回）／`exception`（只給管理者）。**開關關且沒有待辦時沒有這一欄**，前端要當成 `[]`。
- `apvThresholdGet`：多 `data.adv`（唯讀）。**不論開關都只有系統管理者有**（含指定簽核人與設定警示）；其他人的回應只有 `ver`、`rows`，跟改版前相同。送單預告走 `apvRoutePreview`，不受影響。
  ```
  adv: {on, monthly_on,
        tables:[{key,name,rows:[{max:number|null, signers:[{role,label}]}]}],
        heads:[{dept, dept_name, role, label, emp_no, name, ok, source:'assigned'|'dept_head'|'none', error, people:[{emp,name}]}],   // 2026-12-15 起每個啟用中的總部部門一列，role＝adv_dept
        travel_on,   // 2026-12-15：差旅是否走本表（兩個開關都開）
        warnings:[{code:'multi'|'vacant'|'head_not_found'|'head_inactive'|'head_bad_format', role, label, scope, names}]}
  ```
  `ok`＝這一關現在有人能簽；沒指定而該部門有兩位總監時 `emp_no` 留空、看 `people`。
- `apvRoutePreview`：新規則時多 `matrix:{table,name}`，`steps` 會有多關。候選人空白的 `pending` 關＝目前沒人，輪到時會略過。
  - **階梯欄位（2026-12-15，送單頁路線卡用，純唯讀）**：`type=advance` 且走核決表（`matrix.table` 不是 `spend`）時，`matrix` 另回 `ladder:[{max:number|null, role, label}]`（送件人那張表全部級距、由低到高；`max` 含上界、最高一級為 `null`；`label` 與 `steps` 用同一個角色名稱函式）與 `at`（這筆金額落在第幾級、0 起算；金額無效不回）。只有角色名與金額上限，不含人名、不含未走到的關的候選人。`steps`、`handler`、`matrix.table`、`matrix.name` 不變；開關關閉、`spend`、其他單種都不回這兩欄。前端只畫、不內建級距也不自己推算；沒有 `ladder` 就不畫。測試：`test/apv-adv-ladder.test.mjs`、`test/apv-submit-redesign.test.mjs` 第 6 段。

## 5. 開關與 Script Property

| 名稱 | 值 | 作用 |
|---|---|---|
| `APV_ADV_MATRIX_ON` | 恰好 `1` | 新送與退回再送的個人代墊走新規則。已送出的單看路線快照、不看開關 |
| `APV_ADV_HEADS` | 見 1.2 | 各部門總監的指定簽核人（真實編號只放正式設定，不進 repo） |
| `APV_TRAVEL_MATRIX_ON` | 恰好 `1` | 差旅餐費走本表（1.6）；`APV_ADV_MATRIX_ON` 也要恰好 `1` 才生效。已送出的單看路線快照 |
| `APV_ADV_MONTHLY_ON` | 恰好 `1` | 產生月底清單。已產生的照常可簽 |

兩個開關互相獨立。開關關閉時所有單種的路線與改版前逐字相同：`test/apv-adv-off.test.mjs` 對照 `test/fixtures/apv-adv-golden.json`（用改版前的 .gs 產生，重產方法寫在測試檔頭）。

## 6. mini 要接的事（repo dzy-minikit，本次沒改）

1. `apps/dzy-platform/app.json`：`gas`／`gasSource` 加 `ApprovalAdvMonthly.gs`（放 `Approvals.gs` 後面）；`props` 加 `APV_ADV_MATRIX_ON`、`APV_ADV_HEADS`、`APV_ADV_MONTHLY_ON`；`readActions` 加 `apvAdvMonthlyList`、`apvAdvMonthlyGet`。`.env` 鍵名是 `GAS_PROP_<名稱>`。改完 sync-gas、重算 `SOURCE.sha256`。
2. `apv.js` 的 `TASKS` 加兩個（失敗回 false 走既有重試）：
   - `23:30` → `gas('apvAdvMonthlyRun_')`：月底那天產生當月。
   - `00:20` → `gas('apvAdvMonthlyRun_', '<昨天 YYYY-MM-DD，台北>')`：昨天是月底就補齊。**一定要帶昨天的日期**；月底當天凌晨不帶日期呼叫會太早產生，當天的單全部變成下個月帶入。
   - 回傳 `{ok, off?, months, created:[編號], existed}` 或 `{ok:false, error:'busy'|…}`。每月 1～7 號呼叫都會補上個月（停機幾天也補得到）；超過 7 天不自動補，可手動帶月底日期 `'2026-12-31'`，或由下一張清單帶入。
3. 不發 LINE、不寄信；`apvDigest_`（每日卡關彙整）不含清單。

## 7. 前端要做的

1. `modules/approvals/lib.js` 的 `ROLE_LABEL` 補五個新 `role`，或優先顯示 `step.label`（`cards.js`、`views/submit.js`、`whereText`）。**沒做就開開關，畫面會出現 `adv_area` 這種代碼。**
2. 關卡列表：`dup`＝「前面已簽過，自動完成」；`self_skip`＝「送件人本人，略過」；`warn` 顯示提示；`skipped`＝「沒有人，略過」。
3. 送單畫面的預覽改成多關。
4. 逐關文字（新規則的單與月底清單）：退回後，有 `rej` 的那關寫「已退回（姓名）」（姓名從 `events` 找），其後沒輪到的寫「尚未輪到」；撤回、作廢的單沒簽到的關寫「未簽」。沒有 `matrix` 的單顯示不變。
5. 「待我簽」加「月底彙整」一區（`apvTodo.data.monthly`）；`index.js` 的 `badge()`、`alerts()`、手機待處理把 `monthly.length` 算進去。
6. 清單詳情：明細表、`total` 與 `total_valid`、`carry`（上個月底最後送出）、`valid:false`／`superseded`／`moved_to`（顯示規則見第 4 節）、同月兩張時標題帶品牌或部門、核准、退回（必填原因）、送件人「重新送簽」（必填說明）。
7. 核決權限頁：唯讀顯示 `data.adv` 的表、三位指定簽核人（`ok:false` 用紅字）與警示。
8. 試跑模式白名單（`platform/dryrun.js`）已加兩支讀取。AI 小幫手題庫「個人代墊要由誰簽」要改。

## 8. 退回

1. **關開關就好**：`APV_ADV_MATRIX_ON`、`APV_ADV_MONTHLY_ON` 拿掉或設 `0` 後重啟平台。之後新送的走舊規則，已送出的照原路線簽完。**簽核中的單靠新程式，所以關開關後程式要留著。**
2. 真要退程式版本，先確認：`apv_forms` 裡 `type=advance`、`status` 是 `signing` 或 `exception`、`route_json` 含 `"matrix"` 的是 **0 張**（舊程式不認得新關卡，會變成「找不到簽核人」）；`apv_adv_monthly` 沒有 `signing`／`rejected` 的清單（舊程式看不到，會停在那裡）。`handling`、`done` 的不受影響。
3. 兩張新表留著無害，不用刪。
4. 差旅（1.6）：只關 `APV_TRAVEL_MATRIX_ON`（設 `0`）＋重啟即可，個人代墊不受影響。要退到 2026-12-15 以前的程式版本，另外確認 `type=travel`、`signing`／`exception`、`route_json` 含 `"matrix"` 的是 0 張，以及含 `adv_dept` 關卡的個人代墊（簽核中、例外）是 0 張（舊程式不認得 `adv_dept`）。

## 9. 測試

`test/apv-adv-matrix.test.mjs`（原圖每個上下邊界、缺人、兼任、指定、自動完成、開關）、`test/apv-adv-move.mock.test.mjs`（送出後調動矩陣、改派、退回再送、核決權限頁只給管理者）、`test/apv-adv-monthly.mock.test.mjs`（月底判斷、補產、歸屬、退回、權限）、`test/apv-adv-off.test.mjs`（開關關閉逐字相同）、`test/apv-adv-monthly-r1.mock.test.mjs`（外部審查第一輪的重現：調動、跨月重送、寫入中斷）、`test/apv-adv-monthly-random.mock.test.mjs`（600 組隨機時序，可帶組數與種子；含「任何讀者拿到的只能是該列凍結那一版」）、`test/apv-adv-r2.mock.test.mjs`（外部審查第二輪的重現：明細不帶新版、沒有 `fin_head`、退回後逐關文字）、`test/apv-adv-r3.mock.test.mjs`（外部審查第三輪的重現：清單候補、後到任的同職稱高層）。隨機時序另含高層送單、離職、復職與同職稱到任，檢查「能看或能簽清單的人對每一筆都有資格」「簽完的清單每一筆都有夠格的人簽過」。
2026-12-15：`test/apv-adv-dept.test.mjs`（各部門同仁 × 金額邊界、沒有總監／只有兼任／沒有部門／管理部、`APV_ADV_HEADS` 任何部門與錯誤處理、預覽與核決權限頁、送出後調動、舊快照相容、月底清單新舊混合）、`test/apv-travel-matrix.test.mjs`（差旅各身分、開關互動與逐字相同、舊路線單、退回再送、調動、例外、試算回 matrix、月底清單不收差旅）。

## 上線時的已知限制（外部審查第三輪）：兩項都已修（2026-12-14，分支 `fix/apv-adv-r3`）

主管決定先上線再修；第一張月底清單產生（2026-12-31）之前修好。

1. 已修：總經理同月同單位送了小額與大額代墊，清單產生後董事長離職，執行長看得到也簽得到整張清單。→ 候補要對每一筆都有資格，否則 `exception`（第 3 節）。月底清單沒有「改派」功能：補到夠格的人就自動接上；在那之前清單停在 `exception`（管理者待辦看得到），不影響原單付款。
2. 已修：總經理送單當下董事長、執行長都缺，原單進 `exception`，之後到任的另一位同職稱高層無法接手。→ 人資可改派給他；還在簽的單自動輪到他；舊單也適用（1.3-4）。
