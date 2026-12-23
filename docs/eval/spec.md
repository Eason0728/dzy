# 規格：績效評核模組（spec.md）

- 版本：v2 / 2026-10-24（Eason 答：S1 A、S2 B、S3 A）
- 依據：requirements.md v2（十題答案見 0.1）
- 同仁真名一律不進本檔（repo 公開）。

## 0. 要 Eason 回答的三題

| # | 題目 | 選項 | 推薦 |
|---|---|---|---|
| S1 | 墨竹亭、一悟、中央工廠的題目誰出 | A 我以小辛辣現有題目為底，各起草一套給該品牌總監／廚藝總監改／B 各品牌自己從零寫 | **A** |
| S2 | 上線時程 | A 2027 年 1 月（評 2026 第四季）光復先用新系統，其他店 4 月（評 2027 第一季）加入／B 2027 年 1 月全部一起 | **A** |
| S3 | 店長、廠長自己的 KPI 誰打 | A 往上一層（店長＝區經理或品牌辦公室區督導、總監；廠長＝廚藝總監），跟同仁認領審核同一套「誰管誰」／B 一律人資打 | **A** |

**Eason 答案（2026-10-24）**：S1 A（我起草三套題目給總監改）、**S2 B（2027-01-01～05 評 2026 第四季，三品牌＋央廚全部一起上線）**、S3 A（往上一層打 KPI）。

## 1. 架構

| 層 | 做法 | 前例 |
|---|---|---|
| 前端 | 新模組 `modules/eval/`（manifest `ns:'platform'`、`backend:'platform'`、`dept:'hr'`、`requires:['platform.login']`）。畫面直接寫在管理系統裡，**不用 iframe 嵌舊站** | 表單簽核 `modules/approvals` |
| 平台層 | 只加 `platform/registry.js` 一行 | spec §6.1 規矩 |
| 後端 | 平台後端新檔 `apps-script/platform/Eval.gs`（action）＋`EvalCalc.gs`（純函式計分）；正本在 Mac mini（minikit `apps/dzy-platform`），照 sync-gas 流程同步。**不 create-deployment、不動舊 Apps Script 計分邏輯** | 表單簽核 Approvals.gs |
| 資料 | mini 平台資料庫新分頁 `ev_*`（第 3 節） | apv_* |
| 舊站 | mala-eval 前端改「只能查詢」一季後換成「已搬家」頁；舊 Apps Script 與試算表不刪，只當歷史來源 | mala-audit 退場 |

新 .gs 要同時登記：Code.gs `CODE_ALLOWED_ACTIONS`＋`dispatchAction_`（寫入另列 `MUTATING_ACTIONS`）、minikit `app.json` 的 `gas`／`gasSource`／`readActions`、`platform/dryrun.js READ_ACTIONS.platform`。

### 1.1 計分只有一份
舊系統是瀏覽器算分。搬進來改成**後端算**：同仁看「我的成績」時，後端只回彙總後的每題平均，不回任何一位評分者的原始分數（防止從瀏覽器看出誰給幾分）。
- `EvalCalc.gs` 由舊 `js/scoring.js`、`js/newbie.js` 逐函式移植：`finalScore`、`capScore`、`ftAttitudeScale`、`kpiItemScore`／`kpiTotal`、`gradeFor`、`wageTierIndex`、`averageItems`、`dueDateOf`、`newbieStatus`。
- 前端顯示需要的少數純函式（例如即時小計）放 `modules/eval-shared/calc.js`，測試逐字比對與 `EvalCalc.gs` 一致（比照 `amount.js`／`apvCalcAmount_`）。
- 驗收：拿光復 2026 Q1～Q3 舊資料跑新後端，每人每季總分與舊網站一致（差 0）。

## 2. 身分與權限（Q4 A、Q5 A）

### 2.1 誰是誰
| 舊概念 | 新來源 |
|---|---|
| 帳號 | 管理系統 DZY 編號（staff `emp_no`），status＝active 才能填、才會出現在名單 |
| 角色 計時／正職 | 職稱 `pt`＝計時；其餘門市／央廚職稱（`ft` `sm` `am` `fm` `rdd`）＝正職 |
| 店別 | staff `unit`；品牌＝該單位在 org 的 `parent`（`mzt`／`mala`／`yiwu`／`ck`）。不信 staff.brand |
| 到職日 | staff `hire_date` |
| 店長 | 不再看職稱文字，改看第 2.2 節權限 |

評核對象＝品牌 `mzt`／`mala`／`yiwu`／`ck` 底下各門市與中央工廠的 active 同仁（Q2 B）。品牌辦公室、總部（`dzy`）的人不出現在互評名單，但可依權限看結果。

### 2.2 新權限碼（加進 Perms.gs `PERM_GRANTABLE`＋`PERM_NAMES`；預設規則加進 `PERM_DEFAULT_RULES`，Eason 可在「權限設定」改）
| 碼 | 能做什麼 | 預設給誰 |
|---|---|---|
| （無，人人可用） | 填互評、自評、留言、看自己成績 | 所有 active 門市／央廚同仁（`platform.login`） |
| `platform.eval-manage` | 對「自己可審核的人」做新人考核、KPI 評分、± 調整、表現回饋；看這些人的結果 | 門市 `sm`、`am`；央廚 `fm`、`rdd`；品牌辦公室 `osv`、`odir` |
| `platform.eval-brand` | 看同品牌各單位結果、填寫進度、印 PDF | 品牌辦公室 `osv`、`odir`；央廚 `rdd` |
| `platform.eval-all` | 看全集團結果、填寫進度、印 PDF | 總部人資部全部；`ceo`、`gm`、`chair` |
| `platform.eval-admin` | 定稿／解除定稿、改題庫、KPI 範本、時薪級距、等第獎金表、匯入舊成績 | 總部人資部 `hm`（總監） |

- 「可審核的人」直接用平台現成的 `stfReviewScope_`＋`stfScopeMeets_(stfReviewNeed_(目前單位、部門、職稱))`（同仁認領審核那套往上一層；不用 `stfCanReview_`，它看認領送出的 p_* 欄，通過後會清空）：店長評本店計時、正職；區經理評本店店長；品牌辦公室評店長；廠長評央廚同仁；廚藝總監評廠長（S3 A）。
- 不列進 `PERM_LOCKED`（Q5 A：全依職稱；分數連著獎金，所以 `platform.eval-admin` 預設只給人資總監）。
- 範圍計算比照 `audit.read.*`：`platform.eval-all`＝all；`platform.eval-brand`＝同品牌單位陣列；`platform.eval-manage`＝上述往上一層為真的人。後端每個讀取 action 都先裁切再回傳。

### 2.3 匿名
- 互評分數：任何人（含 `platform.eval-all`）只看得到彙總平均與份數，看不到誰給誰幾分。後端寫入時記評分者，只用來防重複。
- 夥伴留言勾「匿名」：回給收件人時不帶發話者；不勾則帶姓名。
- 給公司的話：管理頁只顯示內容，永不帶發話者。
- 例外：`platform.eval-admin` 也看不到；要查只能 Eason 在 mini 直接查資料庫（記在 skill）。

## 3. 資料（mini 平台資料庫，全部 `ev_` 開頭；`evSetup` 只補不覆蓋，沒建前所有 action 回 `not_inited`）

| 分頁 | 一列是什麼 | 主要欄位 |
|---|---|---|
| `ev_bank` | 一題 | brand, set（`pt_att` 計時態度／`pt_perf` 計時表現／`ft_att` 正職態度）, key, ord, label, levels（5 級說明 JSON）, max, active, updated_at, updated_by |
| `ev_kpi_tpl` | 一個 KPI 項目 | brand, title, ord, key, kind（skill／exec）, label, target, a, b, c, d, weight |
| `ev_kpi_assign` | 個別同仁改用別張範本 | emp_no, brand, title |
| `ev_wage` | 時薪級距一列 | brand, ord, range_text, min, max, wage |
| `ev_grade` | 等第一列 | brand, grade, min_score, bonus_base |
| `ev_peer` | 一位評分者對一位受評者一季的評分 | quarter, unit, rater, ratee, att（星等陣列）, perf, labels（送出當下題目快照）, at |
| `ev_self` | 自評 | quarter, unit, emp_no, att, perf, labels, at |
| `ev_msg` | 留言 | quarter, from, kind（self／peer／company）, to, text, anon, at |
| `ev_sup` | 主管對某人一季 | quarter, ratee, kpi（`{key:{sel,actual}}`）, adj_att, adj_perf, adj_reason, feedback, by, at |
| `ev_newbie` | 新人考核一筆 | emp_no, unit, hire_date, rater, att, perf, labels, at |
| `ev_final` | 定稿後每人一季 | quarter, unit, emp_no, items（每項最終分 JSON）, att, perf, adj, total, grade, by, at |
| `ev_hist` | 光復匯入的舊成績 | quarter, emp_no, items, total, src（`mala-eval`） |

- **題目快照 `labels`**：每筆送出都存當下題目文字，之後改題庫不會讓舊分數對錯題（舊系統只有新人考核有這個保護）。
- 季度、填寫窗：沿用舊規則（1／4／7／10 月 1～5 號填上一季；10 號後公布），**改由後端判斷**（舊系統只有前端擋）。
- 新人考核保險絲：`hire_date` 早於上線日的人不觸發（同舊系統 `NEWBIE_SINCE`）。
- 互評名單：填寫當下與本人同 `unit` 的 active 門市／央廚同仁，扣掉自己。

## 4. 畫面（左側「人資部門 → 績效評核」，頁頂分頁依權限出現）

| 分頁 | 誰看得到 | 內容（沿用舊站） |
|---|---|---|
| 填寫評鑑 | 所有人 | 同店名單卡片、星等＋五級說明（預設展開）、草稿自動存、送出確認、非開放期唯讀預覽 |
| 自評 | 所有人 | 同題目自評＋三種留言 |
| 我的成績 | 所有人 | 留言卡、各季小計、查詢季度、細項、正職等第表／計時時薪落點、新人考核卡 |
| 新人考核 | `platform.eval-manage` | 待考核清單（滿月、逾期紅字）、填寫 |
| 單位結果 | `platform.eval-manage`／`platform.eval-brand`／`platform.eval-all` | 選單位＋季度：總覽、填寫進度（誰還沒填）、點人看明細、KPI 評分、± 調整、回饋、列印 PDF |
| 設定 | `platform.eval-admin` | 定稿本季、題庫（四品牌）、KPI 範本、時薪級距、等第獎金表、匯入舊成績 |

外觀用管理系統樣式；PDF 抬頭依品牌名＋店名＋季度，檔名「<店名>＿績效評核＿<年>年第<季>季」。日夜天空背景不搬。

## 5. 搬家
1. **題庫**：小辛辣＝舊站現行題庫原樣搬（四組＋店長、儲備幹部 KPI 範本；儲備幹部改掛 `mala/ft`）。墨竹亭、一悟、央廚依 S1。四品牌的時薪級距、等第獎金表先複製小辛辣的值，由人資改。
2. **舊成績（Q9 A）**：設定 → 匯入舊成績。人資從舊試算表匯出後貼上；系統依姓名比對光復同仁名單給出對照預覽（對不到、同名的標紅要人工選），確認後才寫 `ev_hist`。已定稿季用定稿值；匿名留言照原本匿名設定搬。真名只在瀏覽器與 mini，不進 repo。
3. **舊網址（Q8 A）**：新版上線當天，舊站前端改成登入後只剩「我的成績」、不能填；一季後換成「已搬家」頁。

## 6. 驗收
- 計分：光復舊資料重算差 0；`EvalCalc.gs` 與舊 `scoring.js` 同一組測試資料全過。
- 權限：四種身分（一般同仁、店長、品牌總監、人資）各登一次，只看得到該看的單位；互評原始分數在任何回應裡都找不到。
- 防重複、填寫窗：後端擋（直接打 action 也擋）。
- 分層：`git diff --stat platform/` 只有 registry.js 一行。
- e2e：比照舊站 `e2e/run.py` 的隨機資料＋按鈕全點法，加「兩家店互相看不到」。

## 7. 上線前提
- **全部門市與央廚同仁**須在 2026-12-31 前完成 DZY 帳號認領並審核通過（S2 B）；2026-11-15 起每週列各店未認領人數給 Eason（名單不進 repo）。
- 四品牌題目、KPI 範本、時薪級距、等第表須在 2026-12-15 前由各總監定稿並由人資輸入。

## 8. 品質審查後的調整（2026-10-26，Fable 審查 15 條，修 12 條）
- 定稿只鎖「有定稿列的人」：正職 KPI 還沒評完被略過的人，主管仍可補打，之後重新定稿即可。
- 執行長、總經理、董事長預設也有 `platform.eval-manage`：廚藝總監（rdd）的上一層是執行長以上，否則沒人能打他的 KPI。
- 填寫期間（每季第一個月 1～5 號）不能改題目（同一季前後題數不同會混算）；KPI 範本、時薪、等第表不受限。
- 只有一位同事評時：同仁「自評 vs 同事評」不回同事逐題；主管明細只回總分（不回自評星等、逐題），避免反推是誰給的分。
- 店長的單位結果列出同店所有人：看不到分數的人（例如區經理）只列填寫進度；還沒人評的同仁也能點進去先打 KPI、寫回饋。
- 品牌題目沒設好時後端不收互評／自評；主管回饋也照「每季第一個月 10 號才公布」；匯入舊成績時態度＋表現＋調整要等於實際分數；KPI 評等亂填回錯。
- 刻意不改：主管端單位結果不受 10 號閘門（舊站管理頁亦同，主管要在公布前先看、先調整）；自評送出時留言先寫、自評列後寫（自評列是防重複的閘門，同舊站）。

## 9. 2026-12-23 全系統驗證後的修正（fx1223，主管「照推薦處理」）
- **匿名**（2026-12-24 驗收補強）：實際算進分數的同事人數（扣掉看的人自己）少於 2 位 → 店長、品牌督導拿不到由星等算出的分數（態度、計時表現、小計、實際分數、等第、時薪落點）與逐題、自評星等；正職 KPI 與加減分照給。看全集團（`platform.eval-all`）、評核管理者（`platform.eval-admin`）與系統管理者照看（自己也評、扣掉只剩 1 位才遮）。舊系統匯入（hist）照給分數。本人：只有 1 位同事評 → 照給實際分數、等第、時薪落點，不拆態度／表現、不給逐題；0 位（只有自評）照原本只遮逐題。店長的單位結果照列誰送了互評（催填用）。
- **公布後不能改分**：每季第一個月 10 號公布後，已經有分數的人（有互評或自評、而且不是正職 KPI 沒評完）KPI、範本、加減分都不能改（回饋、原因照收）。公布前隨時可打。正職 KPI 沒評完、定稿被略過的人公布後仍可補打，補完分數立刻對本人顯示，再請人資對那一店按一次「定稿」凍結（其他人原定稿列照舊）。要改已公布的分數由 `platform.eval-admin` 在單位結果按「解除公布」（`evUnfinalize {reopen:true}`，reopen 只收布林；ev_final 加一列 kind='reopen' 記號；還沒定稿的同仁暫時看不到這季，有定稿權限的人在單位結果頁會一直看到「已解除公布、尚未重新定稿」提示）→ 主管改 → 按「定稿」＝重新公布。沒有任何互評／自評的舊季不能打分或寫回饋。
- **實際分數 0～100**：上限 100（舊站）＋下限 0（新增）；單項調整仍限 ±100。
- **受評當時的身分**：一季用收到的互評＋自評多數那種身分（計時／正職）計分，不看現在的職稱；另一種身分的那幾份不計入（明細有說明）。
- **填寫期間（1～5 號）不能定稿**；已定稿的人再被評／再自評回 `finalized`。
- **重新定稿**只覆蓋這次算得出新值的人，離職、調店、這次被略過的人原本的定稿列保留。**同季同人只有一列定稿**：季中調店的人已在原店定稿 → 新店定稿時略過、回應 `elsewhere` 註明；要改用新店算，先解除原店定稿再定稿新店。
- **四捨五入**：先收斂到 12 位有效數字再進位（正職 ×1.2 的 .x5 不會少進 0.1）；同店同名卡片顯示員工編號。

### 9.1 2026-12-24 外部審查後第 4 輪（B1～B5＋填寫期間不給分數，主管定案）
- **填寫期間不給主管看分數**：每季第一個月 1～5 號（台北日界，同 `evToday_`），對「正在填的那一季」（`evQuarterNow_`），店長與品牌督導只看得到誰送了／還沒送（`peerDone`、`selfDone`），看不到任何分數與份數（總分、等第、時薪落點、態度、表現（含正職 KPI 表現）、逐題、評分人數）；後端 `evUnitResults`／`evPersonDetail` 的 `result` 換成不含任何值的空殼（`windowHidden:true`），畫面顯示「填寫期間不顯示分數，6 號起可查看」。主管自己輸入的 KPI 評等與加減分（`sup`）照回，填寫期間仍可先打。6 號起照一般規則。看全集團（`platform.eval-all`）、評核管理者、系統管理者不受影響；本人（我的成績）不受影響；其他已不收評分的季度照一般規則。原因：互評一份份進來，逐次查看前後相減可推出最新那一位給的分數。
- **解除公布歸屬（B2）**：一人一季的解除公布歸「他有效定稿那一店；沒有定稿 → 現在所屬的店」。`supLock`、本人 `paused`、單位結果 `reopened`、重新公布（該店定稿拿掉記號）都用這一個判定；季中調店、還沒定稿的人歸新店，原店解除公布不會解開他在新店的分數鎖。
- **公布後主管只能改文字（B1）**：KPI 只收這位同仁範本裡的題目代碼（原樣比對，不修剪）；公布後只更新加減分原因、回饋與 KPI「實際值」，KPI 評等（逐題結構化比較，沒帶＝空白）、範本、加減分與原值不同 → `published`。
- **舊定稿各題組守門（B3）**：修正前寫的定稿列（沒有 `kindOther`）以「態度組＝min(peerCount, attCount−有自評)、計時表現組＝min(peerCount, perfCount−自評有表現)」分別判斷；沒存 `peerCount` 或該組份數 → 人數不明、保守遮。店長／督導：該組扣掉自己後少於 2 位 → 遮該組分數、逐題、自評星等，以及可由它反推的小計、總分、等第、時薪落點。本人：實際分數、等第、時薪落點一定給；任一組只有 1 位或人數不明 → 不拆態度／表現。舊系統匯入（hist，及由匯入值定稿的列）照原本。
- **定稿只寫算得出實際分數的人（B4）**：沒有任何互評與自評、只有主管資料（算不出總分）的人略過：不寫定稿列、不計入 `count`、原有效定稿照留（`kept`）；回應 `noScore` 列出略過的人。合法的 0 分照定稿。修正前留下的空成績定稿列（total 不是數字）在重新定稿時拿掉。
- **匯入成績驗證（B5）**：與主管加減分共用 `evAdjNum_`（單項調整有限數字、−100～100），態度、表現、總分要是有限數字（0～100），再驗加總一致；不合 → `bad_request`。
