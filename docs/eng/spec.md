# 工程部門第一批（新店工程＋文件圖面）規格 v1.1（2026-12-25；已併入修正單 1 的 19 條）

依據：交辦 `eng-needs-survey/handoff-mini-batch1.md`（第 0 節第 3、5 點已被主管更正：做好驗過就上線）、方案正本第 01／06／08 節、原型 `docs/preview/refined/`（`calc.js` 為數字與狀態的準）、功能清單第 1、2、4、6 節。
寫法照 `Inspect.gs`／`MktPlan.gs`：後端正本 `apps-script/platform/Eng.gs`＋`EngFiles.gs`，鏡像到 dzy-minikit；資料在 mini 的 rows 表（程式寫工作表）。**本文件公開：例子全是假資料。**
**v1.1**：大腦獨立核對後的修正單 1（19 條）已逐條改進下文，標 〔修1-N〕；EngCalc.gs 實作時定的細節列在 N 節。
名詞：工＝`platform.eng-edit`（工程部）、營＝`platform.eng-ops`（只看進度與待辦）、財＝`platform.eng-fin`（只看預算、變更單、已請款）、管＝role admin。

## A. 資料表

共通規則
- 共通尾欄 **C**＝`test, purged, state, ver, last_req, created_by, created_at, updated_by, updated_at`。`purged`＝清測試資料的 batch 編號（空＝沒清）〔修1-4〕。`ver` 每次寫入 +1（樂觀鎖，見 I）；`last_req`＝最後一次成功寫入的請求編號（重送判斷）；`test`＝建立當下 `eng_settings.live` 不是 TRUE 就記 TRUE（見 I 清測試資料）。
- **文字欄（含電話、日期、代號）一律 `JSON.stringify` 後存**（同 MktPlan.gs：假試算表會把全是數字的電話變成數字、吃掉開頭的 0）；金額、天數、序號存整數。日期一律台北 `YYYY-MM-DD`；時間 ISO。
- **不刪列**：作廢＝`state='void'`＋`void_reason`；清測試資料＝**只填 `purged` 欄、不覆寫 state**（undo 只清這欄，原本的 state 原樣回來）〔修1-4〕。讀取一律濾掉 void 與 purged 非空的列（工可帶 `include_void` 看作廢；purged 誰都看不到）。沒有 test／purged 欄的子表（eng_owners、eng_stations、eng_delays、eng_log）跟著父專案一起隱藏：父專案 purged 非空，子表的列就當不存在。
- 編號由前端產生（同巡檢 `INS-…`，重送同一個編號＝回原本那筆）：`<字首>-<6～12 位 base36 時間>-<4 位亂數>`，字首 EP 專案、ET 待辦、EK 範本項、EC 變更單、EB 請款、ED 日誌、EH 點交項目、EX 缺失、EV 圖面版本、EG 圖面群組。檔號由後端產生：`E`＋base36 時間＋6 位（`/^E[0-9A-Z]{10,24}$/`，與照片庫 `F…` 不撞）。

| 工作表 | 欄位（主鍵粗體） | 說明 |
|---|---|---|
| `eng_projects` | **id**, store_name, unit, brand, kind, pm_emp, pm_name, budget, hv_started_at, note, void_reason, C | 一家新店一列。unit＝對應的門市代號（可空，之後再對應）；brand＝mzt／mala／yiwu；kind＝加盟店／直營店；budget 整數元 ≥0。開幕日不另存（＝第 8 站），延後天數不另存（算出來，見 F） |
| `eng_owners` | **project_id**, name, phone, updated_by, updated_at | 加盟主聯絡人。**獨立一張表**：營、財的讀取路徑根本不讀這張（見 C）。直營店沒有列 |
| `eng_stations` | **project_id＋idx**(1–8), orig, plan, done, late, why, updated_by, updated_at | 八站固定：簽約、圖面定稿、進場施工、設備進場、點交、教育訓練、試營運、開幕。orig 原訂（建立時＝plan，之後不動）、plan 目前預計、done 實際完成（空＝未完成）、late＝這一站自己延的天數累計、why＝最近一次延後原因。版本跟著專案的 ver |
| `eng_delays` | **id**, project_id, idx, kind(plan／done), before, after, days, reason, moved(JSON), by, at | 只追加。moved＝這次連動推了哪些站與待辦的前後日期，供查與退回 |
| `eng_todos` | **id**, project_id, seq, dept, text, due, anchor_idx, offset_days, done_at, done_by, checker, tpl_id, C | 開店檢核表的一項。dept＝eng／ops／purchase／fin／marketing（org 部門代號）。anchor_idx＋offset_days＝期限跟哪一站走（例 點交 −20）。**checker＝誰能打勾**：第一批一律 `eng`；之後改 `dept`＝該部門自己勾（見 M） |
| `eng_tpl` | **id**, seq, text, dept, anchor_idx, offset_days, state | 檢核表範本。setup 時空表才放原型 14 項（`data.js TEMPLATE`）。版本記在 `eng_settings.tpl_ver` |
| `eng_settings` | **key**, value, updated_by, updated_at | `live`（TRUE＝正式資料）、`tpl_ver` |
| `eng_changes` | **id**, project_id, no, title, amount, days, vendor, opened_on, signed_on, signed_files, quote_files, notified_on, finished_on, void_reason, C | 變更單。state＝wait 等簽回／signed 已簽回／work 廠商施工中／done 完工／void。no＝每專案 01 起、作廢也佔號不重用。amount 有正負（追減為負）、≠0 |
| `eng_bills` | **id**, project_id, billed_on, amount, note, void_reason, C | 已請款手動登錄一筆一列，amount >0；改錯＝作廢再登一筆 |
| `eng_diary` | **id**, project_id, date, trades, note, issue, photos, C | 施工日誌。同一專案同一天只能一筆有效（第二次＝改那一筆）。issue 空＝沒狀況 |
| `eng_hv_items` | **id**, project_id, seq, area, name, result, photos, checked_by, checked_at, C | 點交項目。result＝todo／ok／bad |
| `eng_defects` | **id**, project_id, item_id, text, vendor, due, photos, fixed_on, fixed_photos, closed_on, closed_by, recheck_note, C | 點交缺失。state＝open 待修／fixed 修好等複查／closed 複查通過／void |
| `eng_docs` | **id**, group_id, folder, cat, title, ver_no, file_id, note, C | 圖面一個版本一列。folder＝`P:<專案id>` 或 `U:<門市代號>`；cat＝plan 平面圖／mep 水電圖／fire 消防安檢／other 其他。新版＝同 group_id、ver_no+1，舊版列不動 |
| `eng_files` | **id**, seq, kind, mime, ext, bytes, sha256, path, state, owner, name, created_at, bound_type, bound_id, project_id, bound_at | 檔案索引（實體在磁碟，見 H）。state＝putting／uploaded／bound／deleting／deleted／purged。bound_type＝change_signed／change_quote／diary／hv_item／defect／defect_fix／doc |
| `eng_log` | at, by, action, project_id, target_id, summary | 只追加的操作紀錄（誰、何時、做了什麼；變更單簽回記金額） |

檢核表匯入格式（CSV 或從試算表直接貼上，UTF-8、可有 BOM、逗號或 Tab 分隔、≤200 列、≤180KB）：表頭 `項目,負責部門,哪一站,前或後,天數`，例 `消防安檢申請,工程部,點交,前,20`。部門寫中文名（工程部／營運部／採購部／財務部／行銷部），站名照八站，天數 0–365。匯入＝整份取代範本，先 preview 再 commit（帶 expected_ver，同 mktplanImport）；只影響之後新建的專案。

## B. Action 表

全部寫在 `Eng.gs`，每支自己驗權限；寫入用 `engWithLock_`（同 `inspWithLock_`），**不列** `Code.gs MUTATING_ACTIONS`。專案內的寫入一律回 `{id, ver, project}`，project＝該身分的 `engProjectGet` 結果（前端直接換掉手上那份）。**沒有專案的寫入**（engDocAdd／Save／Void 到 `U:` 資料夾、engTplSave、engTplImport、engGoLive、engPurgeTest）回 `{ok:true,data:{…該 action 自己的結果}}`，不回 project〔修1-11〕。
**ver 必填**：凡是改「已存在的列」（含 engDiarySave 同日已有日誌、engTodoSave 改既有待辦、engHvItemSave 改既有項目、engDocSave…），ver 一律必填；沒帶或不符 → `conflict`＋current（req_id 相同的重送例外照 I 節）〔修1-3〕。判斷式 `engVerCheck_`。

| action | 讀寫 | 權限 | 輸入 | 輸出 |
|---|---|---|---|---|
| engMe | 讀 | 任一 eng 碼 | — | today, roles{edit,ops,fin}, isAdmin, canUpload, live, **liveAt**（`YYYY-MM-DD`，按「開始正式使用」那天；還沒開始＝空字串；舊資料沒記就用 live 那一列的更新日）, stations[8], depts[]；**只有工**另給 trades[], docCats[], limits{partBytes,photoMax,docMax}、**staff[{emp,name}]**（工程部 `eng`＋兼任 `extra_depts` 含 eng、狀態 active 的同仁，讀 `engEnter_` 已載入的同仁名單，emp 一律字串；負責工程師選單用，存 `pm_emp`）；營、財 canUpload=false〔修1-10〕、沒有 staff 鍵（`engViewMe_` 裁；專案的 `pmEmp` 同樣只有工）；**只有工**另給 **hvList[{area,name}]**（開始點交時會建的預設項目；「先看點交清單」用，營、財沒有此鍵）〔2026-12-25 第三輪〕 |
| engProjectList | 讀 | 任一 | filter: live／done | kpis, rows[]（C 表裁切） |
| engProjectGet | 讀 | 任一 | id | project（C 表裁切） |
| engTodoList | 讀 | 工、營 | dept?, include_done? | items[]（跨專案，只算進行中專案） |
| engTplGet | 讀 | 工 | — | ver, items[] |
| engDocFolders | 讀 | 工 | — | folders[] |
| engDocList | 讀 | 工 | folder | folder, name, cats[{cat, docs[{group, current, olds[]}]}] |
| engAlerts | 讀 | 任一 | — | items[], badge（見 G） |
| engHistory | 讀 | 工 | project_id, limit≤200 | items[]（eng_log＋eng_delays） |
| engSetup | 寫 | 管 | — | 建 15 張表（只補不覆蓋）、空範本放 14 項；**不補任何權限規則** |
| engProjectCreate | 寫 | 工 | id, store_name, unit?, brand, kind, pm_emp?, budget, owner?{name,phone}, plans[8], use_tpl | 新專案；use_tpl＝依範本產生待辦（期限＝錨站 plan＋offset）。store_name 過 ops_text_leak 與 fin_text_leak〔修1-1a、1-2〕 |
| engProjectSave | 寫 | 工 | id, ver, req_id, 任選 store_name／unit／brand／kind／pm_emp／budget／budget_reason／owner／origs[8] | origs 只在還沒有任何 eng_delays 時可改（建立時打錯用）。改 budget 要帶 budget_reason，沒寫 → `need_reason`，eng_log 記前後值〔修1-15〕（`engBudgetGate_`）。owner.name 有變 → 反向掃營、財看得到的字（C 節）〔修1-1b、1-2〕 |
| engProjectVoid | 寫 | 工 | id, ver, reason | 掛在專案上的加盟店費用還在有效對帳單裡 → `stmt_active`；已簽回、還沒列入 → `fee_open`；都不寫任何東西（spec-batch2.md 4.2） |
| engStationPlan | 寫 | 工 | project_id, idx, plan, reason, ver, req_id | 見 F |
| engStationDone | 寫 | 工 | project_id, idx, done（空＝取消完成）, reason?, ver, req_id | 見 F；第 5 站另見 E |
| engTodoSave | 寫 | 工 | id, project_id, text, dept, due, anchor_idx?, ver（改既有列必填）, req_id | 新增或改（期限、部門、名稱）。dept 要在代號清單內，否則 `bad_dept`〔修1-17〕；手動改 due＝錨站不變、重算 offset_days〔修1-16〕（`engTodoGate_`＋`engTodoAnchor_`） |
| engTodoCheck | 寫 | 工（checker 規則） | id, done: true／false, ver, req_id | 設成指定值，不是切換（重送無害） |
| engTodoVoid | 寫 | 工 | id, ver | — |
| engTplSave | 寫 | 工 | items[], expected_ver | ver |
| engTplImport | 寫 | 工 | mode preview／commit, text, expected_ver | preview: items[], errors[]；commit: ver |
| engChangeCreate | 寫 | 工 | id, project_id, title, amount, days, vendor, quote_files? | state wait。title、vendor 過 fin_text_leak；vendor 反向掃營看得到的字〔修1-1b、1-2〕 |
| engChangeSave | 寫 | 工 | id, ver, title?, amount?, days?, vendor? | 只限 wait；文字檢查同 Create |
| engChangeSign | 寫 | 工 | id, ver, signed_on, files[≥1] | 見 E |
| engChangeNotify | 寫 | 工 | id, ver, notified_on? | 見 E |
| engChangeDone | 寫 | 工 | id, ver, finished_on | 見 E |
| engChangeVoid | 寫 | 工 | id, ver, reason | 只限 wait |
| engBillAdd／engBillVoid | 寫 | 工 | id, project_id, billed_on, amount, note? ／ id, ver, reason | billed_on ≤ 今天（`bad_date`）〔修1-13〕；note 過 fin_text_leak（`engBillGate_`） |
| engDiarySave／engDiaryVoid | 寫 | 工 | id, project_id, date, trades[≥1，空陣列＝bad_request＋field trades], note?, issue?, photos[≤12], ver? ／ id, ver | date ≤ 今天 |
| engHvStart | 寫 | 工 | project_id, ver, req_id, items?[{area,name}] | 沒給 items＝預設清單；同 req_id 重送回原狀、不重複建項目；已開始又是別的請求＝bad_state〔修1-17〕（`engHvStartGate_`） |
| engHvItemSave／engHvItemVoid | 寫 | 工 | id, project_id, area, name, ver（改既有列必填） ／ id, ver | 增改點交項目；有 open 或 fixed 缺失的項目不能作廢（`has_open_defect`）〔修1-6〕 |
| engHvItemCheck | 寫 | 工 | id, ver, result ok／bad, photos[≥1], defect?{text,vendor,due} | 見 E |
| engDefectFix | 寫 | 工 | id, ver, fixed_on, photos? | open→fixed |
| engDefectRecheck | 寫 | 工 | id, ver, pass, note? | 見 E |
| engDocAdd | 寫 | 工 | id, folder, cat, title, file_id, note?, group_id?（給＝上傳新版） | — |
| engDocSave／engDocVoid | 寫 | 工 | id, ver, title?, cat? ／ id, ver, reason | 改名、改分類、作廢（檔案不刪） |
| engGoLive | 寫 | 管 | confirm:'開始正式使用' | live＝TRUE。還有 test=TRUE 且 purged 為空的列 → 拒絕 `test_rows_left`（回各表筆數）〔修1-5〕 |
| engPurgeTest | 寫 | 管 | confirm:'清除測試資料', undo_batch? | 見 I；live=TRUE 之後清除與 undo_batch 一律拒絕 `already_live`〔修1-5〕 |

jobs 專用全域函式（`EngFiles.gs`，結尾底線，**絕不進 Code.gs 分派表**，同 `apvFileAuthorize_`）：`engFileAuthorize_`、`engFileRegister_`、`engFileCommit_`、`engFileAbort_`、`engFileCanRead_`、`engFileBackupList_`、`engFileSweepList_`、`engFileSweepDone_`。svc 路由（dzy-minikit `eng-files.js`）：`eng-file-put`、`eng-file-get`。

登記：上表所有 action 進 `CODE_ALLOWED_ACTIONS`＋分派；**讀取 9 支**（engMe、engProjectList、engProjectGet、engTodoList、engTplGet、engDocFolders、engDocList、engAlerts、engHistory）進 app.json `readActions` 與 `platform/dryrun.js READ_ACTIONS.platform`；**只有 engAlerts** 進 batchRead 白名單（`CODE_BATCH_READ_ACTIONS`＝`dryrun.js BATCH_READ_ACTIONS`，純讀、不呼叫 UrlFetchApp）。engTplImport 的 preview 也不列讀取（同 mktplanImport）。

防漏錯誤（ops_text_leak／fin_text_leak）另帶 **field**＝被擋的是哪一格（`store_name`、`todo.text`、`why`、`change.title`、`vendor`、`defect.vendor`、`bill.note`、`owner.name`；範本存檔另帶 `row`＝第幾項），message 白話指明那一格與哪一類（例「『延後原因』裡不能寫金額（營運部看得到這一格）」）；**不回被擋的那段字或名字**（反向檢查的 `hits[]` 標籤只回給工程部，這些寫入只有工打得到）。前端依 field 把游標與紅框放到那一格。
共通錯誤碼（`{ok:false,error,message}`）：unauthorized、forbidden（沒有該權限碼）、not_inited、bad_request、not_found（含作廢／清掉的、或你看不到的）、conflict（ver 不符，附 `current`）、busy（拿不到鎖）。特有：reason_required、need_reason（改原預算沒寫原因）、station_done、station_order、handover_open、has_open_defect、amount_invalid、bad_amount（簽回會讓預估總額 <0）、bad_date（日期格式不對或超出允許範圍）、bad_dept、need_signed_file、not_signed、bad_state、ops_text_leak、fin_text_leak、test_rows_left、already_live、file_invalid、file_too_large、quota、disk_full。

## C. 三種身分各回哪些欄位

**做法（後端，`Eng.gs`）**
1. `engRoles_(c)`＝`{edit: hasPerm_(perms,'platform.eng-edit'), ops: …'platform.eng-ops', fin: …'platform.eng-fin'}`；三個都 false → forbidden。
2. **白名單挑欄位**：`ENG_FIELDS`（在 `EngCalc.gs`）＝`{project, listRow, kpis, station, todo, todoItem, change, bill, diary, hvItem, defect, me}` × `{edit, ops, fin}` 的鍵陣列；輸出物件一律從空物件開始、**只對清單上的鍵呼叫建構函式**（清單外的鍵連算都不算、不讀那塊 raw），不准「先組完整物件再 delete」。巢狀陣列（todos、changes…）整個鍵也在清單裡才出現，否則**連鍵都沒有**。投影函式：`engViewProject_`、`engViewList_`、`engViewTodoList_`、`engViewTodo_`、`engViewChange_`、`engViewBill_`、`engViewStation_`、`engViewMe_`；Eng.gs 只讀 `engNeeds_(roles)` 為真的表。
3. 同時有兩種以上權限＝各自清單的**聯集**（功能清單 R-6）；有工＝全部。分頁可見性也是聯集（營＋財＝進度、待辦、預算與變更單）。
4. 營、財的路徑**不讀** `eng_owners`、`eng_diary`、`eng_hv_items`、`eng_defects`、`eng_docs`；營不讀 `eng_changes`、`eng_bills`（KPI 也不算金額）。
5. 管：roles 表 `admin` 的 perms 是 `*`（`sqlite3 -readonly` 查 roles 第 2 列；正式機 admin 帳號 1 個，其他角色、perm_map、perm_ex 都沒有 `*`），`hasPerm_` 遇 `*` 一律 true（`Auth.gs:232-235`），前端 `can()` 同（`platform/auth.js:415`），選單判斷走 `can`（`platform/shell.js:271-283`）。所以**新碼不給任何規則＝只有管看得到**：`ENG_PERM_DEFAULT_RULES = []`、engSetup 不寫 perm_map；三碼進 `PERM_GRANTABLE` 才能在「權限設定」開給人。管＝三碼都有＝工的全部。

| 欄位（輸出鍵） | 出現在 | 工 | 營 | 財 | 備註 |
|---|---|---|---|---|---|
| id, store, brand, brandCode, kind, pm, unit | List 列、Get | ✓ | ✓ | ✓ | pm＝負責工程師名（R-1、R-3 保留） |
| open, origOpen, late, lateLine{text,kind}, opened | List 列、Get | ✓ | ✓ | ✓ | 財只拿到開幕日與晚幾天，不拿各站（M 節已接受）；lateLine 見 F |
| owner{name, phone} | Get | ✓ | — | — | 只讀 eng_owners 給工 |
| stations[{idx,name,orig,plan,done,late,why,left}] | Get | ✓ | ✓ | — | why＝延後原因，營照給（受 ops_text_leak 保護） |
| progress{doneN,total,nextIdx,nextName,nextPlan} | List 列、Get | ✓ | ✓ | — | 清單的八格 |
| todos[{id,dept,deptCode,text,due,left,done,doneBy,checker,canCheck,anchor}]、todoSum{doneN,total,overdueN,soonN} | Get、List 列 | ✓ | ✓ | — | 營看全部部門、不能勾（canCheck:false） |
| todos[].ver、bills[].ver／state／voidReason、handover.items[].ver、handover.defects[].ver | Get | ✓ | — | — | 寫入要帶 ver；唯讀身分不帶〔修1-8〕 |
| budget, billed, sum{delta,est,over,countedN,waitN,waitAmt,unbilled,billedPct,line} | Get、List 列 | ✓ | — | ✓ | D 節算 |
| changes[{id,no,title,amt,days,vendor,state,opened,waitDays,signed,notified,finished,signedFiles[]}] | Get | ✓ | — | ✓ | 財拿整張單（R-3 接受），signedFiles 只有檔號、型態、大小 |
| changes[].quoteFiles, ver, voidReason | Get | ✓ | — | — | 廠商原始報價單只給工 |
| bills[{id,on,amt,note}] | Get | ✓ | — | ✓ | — |
| diary[]、handover{}、docs 資料夾連結 | Get | ✓ | — | — | — |
| ver, test | Get | ✓ | — | — | — |
| can{edit} | Get | ✓ true | ✓ false | ✓ false | 營、財明寫 can.edit=false〔修1-9〕 |
| kpis: live, firstOpen{id,store,open}, late[{id,store,late}], overdueN, soonN | List | ✓ | ✓ | — | 財**沒有** live、firstOpen〔修1-9〕 |
| kpis: waitN, waitAmt | List | ✓ | — | ✓ | — |
| kpis: overBudgetN, overBudgetSum, billedTotal | List | ✓ | — | ✓ | — |
| engTodoList items[{projectId,store,id,dept,deptCode,text,due,left,done,canCheck}]（工另帶 ver） | TodoList | ✓ | ✓ | forbidden | — |
| engTplGet、engDocFolders、engDocList、engHistory | 各自 | ✓ | forbidden | forbidden | 文件圖面只給工 |
| engAlerts items | Alerts | 工的句子 | 營的句子 | 財的句子 | G 節；聯集去重 |
| eng-file-get | svc | 全部已綁定的檔 | **一律 forbidden** | 只有 bound_type＝change_signed、且單未作廢 | 每次（每一段）都重驗；沒權限與檔不存在一律 forbidden（不讓人探測檔號），token 壞才是 unauthorized〔修1-12〕 |

**自由文字會不會夾帶**（盡力而為；**真正的保證是營、財的讀取路徑拿不到金額與加盟主欄位**，見 M 節）〔修1-1、1-2〕
- **營看得到的字**＝待辦名稱、延後原因、店名、負責人名。寫入這幾欄（engTodoSave、engStationPlan／Done 的 reason、engTplSave／Import、engProjectCreate／Save 的 store_name）時 `engTextLeak_` 擋 `ops_text_leak`：
  - 金額樣式：`\d{1,3}(,\d{3})+`（全形逗號也算）、`NT$`、`$` 接數字、數字接 `元／萬／千／K／k`（k 後面接英文字母不算，例「200kg」；**「塊」不算**，工地常寫「補 3 塊磁磚」，誤擋代價比漏擋大）；中文數字接 `萬／千`，含大寫（壹貳參肆伍陸柒捌玖拾佰仟，例「拾萬元」「壹拾萬」「伍仟元」）；「拾起」「萬一」不擋、中文數字（一二兩三四五六七八九十百）緊接 萬／千、**連續 4 位以上數字**（例外：`20xx` 後面接 年／`/`／`-` 的年份）。「萬一」「千萬不要」不擋。
  - 電話樣式：8 位以上數字（可夾空白、`-`、`.`、`/`、括號，例 `0900.123.987`、`0900/123/987`、`(03)5551234`、`(03) 555-1234`），且至少一段 ≥3 位、且（0 或 +886 開頭或中間有空白／`-` 分隔）；`YYYY-MM-DD`、`YYYY/MM/DD` 日期不算（`12/29`、`03 04 05 06 號櫃位` 也不擋）。全形數字先換半形。
  - 本專案加盟主姓名、本專案任一變更單的廠商名：整個名字（去空白後長度 ≥2）出現在句子裡就擋。
  - 訊息：「這一句營運部看得到，不能寫金額、電話、加盟主姓名或廠商名」。「變更單 03」「2/6」「晚 8 天」「2 台」「第 3 期」照給。
- **財看得到的字**＝變更單 title、vendor、已請款 note、店名。寫入時 `engFinTextLeak_` 擋本專案加盟主姓名與電話樣式（**金額不擋**），錯誤碼 `fin_text_leak`，訊息「這一句財務部看得到，不能寫加盟主姓名或電話」。
- **反向檢查** `engReverseLeak_(name, items, code)`：寫入變更單 vendor（engChangeCreate／Save）→ 掃 `engOpsTexts_(raw)`（待辦 text、延後 why、店名），命中回 `ops_text_leak`；改加盟主姓名（engProjectCreate／Save）→ 掃 `engOpsTexts_` 回 `ops_text_leak`、再掃 `engFinTexts_`（變更單標題與廠商、請款備註、店名）回 `fin_text_leak`。message 寫明是哪幾段（例「這個名字出現在待辦「等示範鐵件行來量」、點交的延後原因，那段文字營運部看得到，請先把那段字改掉」），另帶 `hits[{kind,id,label}]`。
- 變更單內容、日誌、缺失文字營根本拿不到，不必擋；財看得到變更單標題與廠商（交辦允許）。

## D. 數字怎麼算（後端 `EngCalc` 純函式，前端只顯示）

- 金額一律整數元：budget 0～999,999,999；變更單 amount 非 0、絕對值 ≤99,999,999；請款 amount 1～99,999,999。只收 number 型別整數（`38000`），字串、小數、`"38,000"` → amount_invalid（逗號由前端拿掉）。
- **已同意的變更 delta**＝state ∈ {signed, work, done} 的 amount 加總（含負數）；wait、void 不計。countedN＝張數。
- **預估總額 est**＝budget＋delta；over＝est−budget。line 依序：billed>est「已請款超過預估總額 {billed−est}」bad〔修1-14〕；over>0「超出原預算 {over}」bad；over<0「比原預算少 {−over}」ok；over=0「在原預算內」''（其餘照 refined `budgetLine`）。
- waitN／waitAmt＝wait 的張數與金額合計（顯示「簽回後才計入」）。billed＝有效請款加總；unbilled＝est−billed（**可為負**）；billedPct＝est>0 ? Math.round(billed×100/est) : null（前端顯示「—」；照實，可 >100）〔修1-14〕。
- 簽回會讓預估總額 <0 → 擋 `bad_amount`〔修1-14〕。已請款可大於預估總額（不擋）。
- 跨專案（清單 KPI）只算進行中（第 8 站未完成、未作廢）的專案。

| # | 輸入 | 預期輸出 |
|---|---|---|
| D1 | 示範竹北店 budget 2,800,000；04 wait +38,000、03 work +52,000、02 done −14,000、01 done +48,000；請款 1,120,000 | delta +86,000（3 張）、est 2,886,000、over 86,000「超出原預算 86,000」、waitN 1 waitAmt 38,000、billedPct 39 |
| D2 | 示範中壢店 2,600,000；02 done +66,000、01 done +58,000；請款 2,180,000 | est 2,724,000「超出原預算 124,000」、billedPct 80 |
| D3 | 示範南屯店 3,200,000；沒有變更單；請款 320,000 | delta 0、countedN 0、est 3,200,000「在原預算內」、billedPct 10 |
| D4 | 示範永康店 2,400,000；01 done −30,000；請款 2,370,000 | est 2,370,000「比原預算少 30,000」、unbilled 0、billedPct 100 |
| D5 | D1 再對 04 做 engChangeSign | delta +124,000（4 張）、est 2,924,000、waitN 0 |
| D6 | budget 1,000,000；+20,000 signed、−20,000 work、+5,000 void | delta 0、countedN 2、「在原預算內」 |
| D7 | 請款 +300,000、+200,000，再作廢第一筆 | billed 200,000 |
| D8 | budget 0、沒有變更 | est 0、billedPct null |
| D9 | amount 送 `"38,000"`、`1.5`、`0` | 都回 amount_invalid，不寫 |
| D10 | 清單 KPI（D1～D4 四家，永康已開幕） | 財：超出原預算 2 家合計 210,000、等簽回 1 張 +38,000、已請款合計 3,620,000（財沒有 live、firstOpen） |
| D11 | budget 1,000,000；01 done −50,000；請款 1,000,000 | est 950,000、unbilled −50,000、billedPct 105、「已請款超過預估總額 50,000」bad〔修1-14〕 |
| D12 | 預估總額 50,000 時簽回一張 −60,000 | bad_amount；−50,000 剛好 0 可以 |

## E. 流程擋點（全部在後端）

變更單：`wait →(engChangeSign)→ signed →(engChangeNotify)→ work →(engChangeDone)→ done`；`wait →(engChangeVoid)→ void`。

| 呼叫 | 條件（不符就擋） | 錯誤碼 |
|---|---|---|
| engChangeSign | state＝wait；files ≥1 張、每張 **owner＝呼叫者本人**〔修1-7〕、state uploaded、kind photo 或 doc、還沒綁別的；signed_on ≤今天且 ≥opened_on；簽回後預估總額 ≥0 | 沒檔＝need_signed_file；檔不對＝file_invalid；狀態不對＝bad_state；日期＝bad_date〔修1-13〕；預估總額 <0＝bad_amount〔修1-14〕 |
| engChangeNotify | state＝signed **且** signed_files 至少一張仍有效（bound、未 purged）；notified_on（有給時）≥signed_on 且 ≤今天 | wait＝not_signed；其他狀態＝bad_state；檔不見＝need_signed_file；日期＝bad_date〔修1-13〕 |
| engChangeDone | state＝work；finished_on ≥notified_on 且 ≤今天 | 狀態＝bad_state；日期＝bad_date〔修1-13〕 |
| engChangeSave／Void | state＝wait（簽回後金額以簽回的報價單為準；要取消就開一張負數變更單） | bad_state |

判斷式全在 `EngCalc.gs engChangeGate_(action, change, input, today)`（檔案本身的 owner／kind／未綁由 EngFiles.gs `engFilesCheck_` 驗）。
簽回不分金額一律要檔（主管定案）；簽回時檔案綁成 change_signed，之後財讀得到。開單時的廠商報價單（quote_files）選填、只給工。

點交：engHvStart（設 hv_started_at、建項目）→ 每項 engHvItemCheck：ok 要 ≥1 張照片；bad 要 ≥1 張照片＋defect.text，同時開一筆缺失 open（項目 result＝bad）。缺失 `open →(engDefectFix)→ fixed →(engDefectRecheck pass)→ closed`；複查不通過 `fixed → open`（note 必填）。某項的缺失全部 closed → 該項自動改 ok（`engHvItemAuto_`）。有 open 或 fixed 缺失的項目不能作廢（`has_open_defect`，防止靠作廢繞過複查）〔修1-6〕。engDefectFix 的 fixed_on ≤今天（bad_date）。
**點交這一站（第 5 站）已標完成後**：新增點交項目（engHvItemSave 新增）、把項目判「有問題」（engHvItemCheck result bad，會開新缺失）一律擋 `station_done`，message「點交這一站已經標完成，要先取消完成才能再加」；判「沒問題」、改項目名稱不擋；判斷式在 `engHvItemGate_(…, hvDone)`（2026-12-25 審查 NOTE 1）。前端點交頁在該站完成時不顯示「有問題」鈕，改顯示這一句。
**點交完成**＝已開始、項目 ≥1、全部 ok、沒有 open／fixed 缺失（`engHandoverState_` 算，回 `handover.state`＝todo／doing／done；作廢與 purged 的項目、缺失不算）。engStationDone 第 5 站（點交）在點交未完成時擋 handover_open。

## F. 延後連動（後端 `engShift_`，日曆天，不跳假日）

**改預計日 engStationPlan(idx, plan, reason)**——**只有這支會連動**〔修1-16〕
1. 該站已完成 → station_done。新 plan 早於前一站（done 或 plan）→ station_order。delta＝新 plan − 舊 plan；delta＝0 什麼都不做（回 ok）。預計日可以早於今天（補登用），不擋〔修1-13〕。
2. delta≠0 時 reason 必填（去空白後 1～200 字，過 ops_text_leak）→ 否則 reason_required，**一格都不寫**。
3. 該站 plan＝新日、late += delta（提前時 late 會變小、可為負）、why＝reason。後面各站 j>idx **未完成的** plan += delta；已完成的不動；**所有 orig 不動**。
4. 未完成、未作廢、anchor_idx ≥ idx 的待辦 due += delta；已完成的不動。沒有錨站的待辦（舊資料）不動——新增待辦時後端一律補錨站＝當時下一個未完成站、offset＝due−該站 plan；**手動改待辦 due＝錨站不變、重算 offset_days**，之後連動以新的 offset 為準〔修1-16〕（`engTodoAnchor_`）。
5. 寫一列 eng_delays（含 moved 前後值）＋eng_log；專案 ver+1，被推的待辦各自 ver+1。

**標完成 engStationDone(idx, done)**——**不論早晚都不推任何站與待辦**〔修1-16〕
- done 晚於 plan → reason 必填（同上 1～200 字、過 ops_text_leak），該站 late += 差、why＝reason，寫一列 eng_delays（kind done、moved 空）；後面的站要不要跟著延，由工程師另外用 engStationPlan 改（要寫原因）。提早或準時完成：只記 done、不用原因。**取消完成**（done 空）時，把標完成當初加的晚幾天扣回該站 late（plan 在已完成時不能改，差得回來），再標完成不會重複累加（2026-12-25 審查 NOTE 3）；改預計日累積的 late 不動。「plan 在已完成時不能改」也包含 engProjectSave 改原訂日（origs）：已完成的站只改原訂日、預計日不動，所以準時或提早完成的站不會因為改原訂日而在取消完成時被扣成負數（2026-12-25 第四輪）。
- done 不可晚於今天（bad_date）、不可早於前一站完成日（station_order；前一站沒完成就不比）。**站點不要求照順序完成**〔修1-16〕。
- 已完成的站：同一天重送＝什麼都不做；換別天＝station_done（要先取消完成）。取消完成（done 空）不回推日期、late 不退。
- 第 5 站（點交）在點交未完成時擋 handover_open（E 節）。
- **最後一站（第 8 站＝開幕）要前 7 站都完成才能標完成**，否則擋 `earlier_open`，message「前面還有站沒完成，不能標開幕（還沒完成：…站名）」；只擋第 8 站，其他站順序不限（工地會交錯）；已完成的第 8 站同一天重送照舊什麼都不做。判斷在 `EngCalc.gs engLastStationGate_`，由 `engShift_` 在寫入前呼叫（2026-12-25 工程部驗收，M 節「替主管做的決定」）。
- **開幕（第 8 站）已完成後，不能取消第 1～7 站的完成**：擋 `opened_locked`，message「已經標開幕了，要先取消開幕才能改前面的站」；取消第 8 站本身照舊可以，取消後前面的站又可以取消。判斷在 `EngCalc.gs engOpenedLockGate_`，由 `engShift_` 取消完成那段在任何寫入前呼叫（2026-12-25 第四輪審查 NOTE 1，M 節「替主管做的決定」）。前端以後端回的第 8 站狀態為準：第 8 站已完成時，前面各站的「取消這一站的完成」入口收起、改顯示同一句。

專案 late＝(第 8 站 done 或 plan) − 第 8 站 orig（可為負）；opened＝第 8 站已完成。顯示句 `lateLine`：late>0「比原訂晚 N 天」bad、late<0「比原訂早 N 天」ok〔修1-16〕、0「照原訂日期」。
樂觀鎖與重送：`engVerCheck_(row, ver, reqId)`（I 節）。

| # | 情境（示範資料） | 預期 |
|---|---|---|
| F1 | 竹北：圖面定稿 plan 11/17 改成 11/20，原因「加盟主要求改吧台位置（變更單 01）」，再於 11/20 標完成（〔修1-16〕後連動只走改預計日） | 圖面定稿 late 3；進場施工 11/24→11/27、設備進場 12/21→12/24 … 開幕 1/29→2/1；orig 全不動；標完成那一步不推、不要原因 |
| F1b | 同 F1 起點，但沒改預計日、直接 11/20 標完成 | 沒原因＝reason_required；有原因＝圖面定稿 late 3，**後面各站與待辦都不動** |
| F2 | 接 F1：設備進場 12/24→12/29，原因「排煙風管改道（變更單 03）」 | 設備進場 late 5；點交 1/17、教育訓練 1/24、試營運 2/4、開幕 2/6；專案 late 8（＝原型數字）；錨在第 4～8 站的未完成待辦 +5，已完成的「店長人選確認」不動 |
| F3 | 接 F2：改點交 plan 但 reason 空白 | reason_required；所有日期與 ver 不變 |
| F4 | 南屯：圖面定稿 12/30→12/27，原因「加盟主提早確認」 | delta −3；後面各站與錨站 ≥2 的未完成待辦都 −3；簽約（已完成）不動；圖面定稿 late −3、專案 lateLine「比原訂早 3 天」 |
| F5 | 南屯：圖面定稿改成 12/07（早於簽約完成日 12/08） | station_order，不寫 |
| F6 | 中壢：已完成的設備進場改 plan | station_done |
| F7 | 兩人同時：甲用 ver 5 推 +3 成功（ver→6），乙也用 ver 5 推 +2 | 乙 conflict＋current（不會變成 +5） |

## G. 首頁提醒

用殼現有機制：模組匯出 `alerts(ctx)` 與 `badge(ctx)`，兩者共用一次 `ctx.api.call('platform','engAlerts',{})`（同一輪首頁只打一次；HOME_FAST 開時自動併進 batchRead）。句子與數字由後端組好；前端不另算。每則 `{level, when, text, sub, view, params}`；**每一則都帶 sub**（店名以外的差異放 sub），避免手機合併時把天數加總或連結掉 id（功能清單 3.4）。badge＝error＋warn 的則數。

| 類 | 給誰 | level／when | text（例） | sub | 去哪 |
|---|---|---|---|---|---|
| 逾期待辦（每項一則） | 工、營 | error／overdue | 示範竹北店：開店物料下單 逾期 4 天 | 採購部・期限 12/20 | projects?id&tab=todo |
| 等簽回 | 工、財 | warn／today | 示範竹北店：變更單 04 等加盟主簽回，第 4 天 | 工：單的標題；財：同 | 工 tab=changes；財 tab=budget |
| 已簽回未通知廠商 | 工 | warn／today | 示範竹北店：變更單 05 已簽回，還沒通知廠商 | 單的標題 | tab=changes |
| 點交缺失待修／等複查 | 工 | warn／today | 示範中壢店：點交缺失：吧台檯面右側有刮痕 | 廠商・期限 | tab=handover |
| 開幕延後 | 營 | warn／today | 示範竹北店：預計 2/6 開幕，比原訂晚 8 天 | 晚在哪幾站 | projects?id |
| 超出原預算 | 財 | warn／today | 示範中壢店：超出原預算 124,000 | 已請款 80% | projects?id&tab=budget |
| 7 天內到期 | 工（全部）、營（營運部的） | info／week | 7 天內到期的待辦 6 項／營運部 7 天內到期的待辦 2 項 | 最近一項的店名與期限 | todo（營帶 dept=ops） |

營的句子只用店名、待辦名稱、部門、日期、天數，**不含**金額、廠商、變更單內容；財沒有待辦類。有多種權限＝各類聯集、同一句去重（管三種都有，所以也會收到營的「開幕延後」與財的「超出原預算」）。只算進行中專案。實作 `engAlerts_(roles, views, today)`：吃已裁切的 engViewProject_ 結果，排序 error→warn→info；「已簽回未通知廠商」與點交缺失只給工。工程部是否也收「開幕延後」「超出預算」：照原型不給（見 M）。

## H. 檔案存法（不多花錢：本機磁碟＋已授權的公司雲端硬碟）

| 項目 | 定案 |
|---|---|
| 兩種 kind | **photo**：施工日誌、點交項目、缺失照片。只收 JPEG ≤180KB、長邊 ≤4000（前端照 `modules/approvals/photo.js` 的壓法縮圖；後端用 apv.js 匯出的 `cleanJpeg` 去 EXIF／定位）。**doc**：圖面、簽回的報價單。收 PDF ≤20MB（開頭 `%PDF-`、結尾附近有 `%%EOF`）、JPEG／PNG ≤8MB（JPEG 一樣 cleanJpeg、PNG 用 checkPng）。不收 HEIC、Office 檔（前端拍照一律轉 JPEG） |
| 上限理由 | 照片 180KB＝照片庫現值、一次請求就送完；PDF 20MB 涵蓋 CAD 匯出與多頁掃描圖面，再大請對方壓縮；簽回報價單拍照轉 JPEG 約 0.5–2MB |
| 上傳方式 | **分段**（不放大請求上限）：`POST /platform/svc/eng-file-put`，op＝`one`（≤1 段）或 `begin`→`part`×N→`end`。每段原始 184,320 bytes（180KiB），base64 後 245,760 字＋JSON 外殼 <256KB。begin 帶 kind、mime、size、sha256、name（原檔名 ≤80 字）→ 回 id、parts；part 帶 id、n、b64（同一段重送＝覆寫同位置，冪等）；end 驗總大小、sha256、格式 → 搬到正式路徑 → engFileCommit_ → uploaded。每一次呼叫都帶 token、都經 engFileAuthorize_（要工；**管可以上傳**，owner 記 `U:<帳號id>`，不像照片庫擋管）；part、end 一律要求該檔 owner＝呼叫者〔修1-7〕；本人的上傳階段已被收掉或清掉 → `upload_expired`（前端丟掉舊階段、下次從 begin 重傳），沒權限、別人的、沒出現過的檔號仍是 `forbidden`〔12/28〕。前端節流 ≤80 段／分鐘（同來源限流 120 次／分鐘與 /api 共用），遇 429 退避重送該段；20MB 約 114 段、約 1.5 分鐘 |
| 為什麼不用 maxBodyByAction | 它只放大 /api，svc 路由一律 256KB（`kit/runner/server.js:221-223` 只用在 /api；svc 在 `:459`、`:464` 用 maxBody）；改 kit 核心風險大；分段同時給手機斷線續傳與「只重傳那一張」 |
| 存放 | `<dataDir>/eng-files/YYYY/MM/<檔號>.<副檔名>`（jpg、png、pdf）（600），暫存 `eng-files/tmp/`。索引在 `eng_files`。**舊版保留**：新版是新檔號＋新 eng_docs 列，舊檔永不覆蓋；作廢只改列、不刪檔 |
| 綁定 | 上傳完是 uploaded（只有上傳者看得到）；綁定（engFilesCheck_）只收 owner＝呼叫者本人的檔（不再是「本人或工上傳都能綁」）〔修1-7〕；業務 action 在鎖內把它綁成 bound（engChangeSign、engDiarySave、engHvItemCheck、engDefectFix、engDocAdd、engChangeCreate）。uploaded 超過 24 小時沒綁 → 04:50 清除（putting 超過 1 小時也清）；bound 永不清 |
| 讀回 | `POST /platform/svc/eng-file-get {token, id, part}`，每段原始 1MiB，回 `{mime, size, sha256, parts, part, b64}`。**每一段**都先 engFileCanRead_(token,id)：工＝所有 bound 與自己的 uploaded；財＝只有 change_signed 且單未作廢、專案未清；營與其他人＝forbidden；**檔不存在也回 forbidden**（不讓人探測檔號）〔修1-12〕；token 壞才是 unauthorized。標 `readOnlySafe`（回退唯讀時照讀） |
| 每日額度 | 每人每天 300 個檔、合計 400MB（`eng-files/quota.json`）；磁碟剩 <10GB 一律 disk_full |
| 本機備份 | 04:30 增量 tar（上次之後新綁定的檔）到 `<dataDir>/eng-backup/eng-YYYYMMDD.tar`，含 manifest（檔號、sha256、綁到哪），留 30 份；同 apv.js runBackup 的水位＋pending 重試 |
| 公司雲端 | 04:40（**預設關，要設 `ENG_OFFSITE_ON=1` 才開，上線步驟會開**）增量逐檔送 Google 雲端硬碟資料夾 `dzy-eng-files`（檔名 `<檔號>.<副檔名>`，不分享）：沿用 `kit/offsite/gdrive.js GDriveSink`（已授權、每日 05:30 異地備份在用，8MiB 分段續傳），用同一組 `~/offsite-backup/google/client.json`／`token.json`（範圍 drive.file、權限 600、同一個使用者跑）。GDriveSink 加一個選填參數 `nameRe`（沒給＝原行為）。送前先列一次雲端檔名，已有就跳過（冪等）；水位＋pending 與 apv offsite 相同。**不走照片庫的通用備份端**：它只收 jpg／png、一次 ≤8MB（`kit/gas/backup/Code.js:26-27,66-67`），改它是紅燈第 7 條；**不併進每日加密整包**：整包保留 30 日＋13 月，大檔會被存 43 份 |
| 雲端保留空間 | 送雲端前先查雲端硬碟剩餘空間（GDriveSink 既有的 `checkSpace`，`about?fields=storageQuota`）：剩餘 < 這批要送的大小＋**保留 5GB**（常數 `ENG_OFFSITE_MIN_FREE_GB_DEFAULT`，環境變數 `ENG_OFFSITE_MIN_FREE_GB` 可覆寫，小數可）就**整批不送**、記 `offsiteErr=NO_SPACE`、health 亮 `eng_offsite_error`（soft）。為的是工程檔案（永不刪）不把空間吃到讓 05:30 每日整包異地備份 E_NO_SPACE。每日整包備份的程式與行為不動（2026-12-25 審查 NOTE 6） |
| health | eng_offsite_off、eng_offsite_stale（48 小時沒送完）、eng_backup_problem 第一批先列 **soft**（只列原因、不讓 update-all 退版），穩定一個月再升 warn |
| 還原步驟 | ①本機：從 eng_files 查該檔的綁定日，`tar -tf eng-YYYYMMDD.tar` 列出找到 `files/<檔號>.pdf` → `tar -xf … files/<檔號>.pdf -C <暫存>` → `shasum -a 256` 對 manifest。②雲端：`node apps/dzy-platform/tools/eng-restore.js --id <檔號> --dest <暫存>`（GDriveSink.get，比對 eng_files 的 sha256）。驗收：上線當天把測試上傳的一個 PDF 從雲端還原到 scratchpad 比對 sha256，**不覆蓋正式檔** |

## I. 資料不遺失與可退回

- 上鎖：所有寫入（含 EngFiles.gs 的 register／commit）在 `engWithLock_`（ScriptLock tryLock 20 秒，拿不到回 busy）內讀—檢查—寫。
- 重複送出：新增類用前端產生的編號，同編號同人重送（這次沒帶 ver）回 `{dup:true}` 原筆、不改內容（待辦、日誌、點交項目也一樣，2026-12-25）；同編號不同人 → conflict。修改類帶 `ver`（**必填**，沒帶＝不符〔修1-3〕）＋`req_id`：ver 不符但該列 `last_req`＝這次 req_id **且上次改的人（updated_by）＝這次的人** → 視為已成功、回現況（斷線重按不會變兩次）；不同人用同一個 req_id → conflict；否則 conflict。打勾、簽回這類一律「設成某值」而不是切換。
- 多人同時改：**樂觀鎖**（選它不選後寫覆蓋：延後連動一次改很多格，覆蓋會吃掉別人的改動）。conflict 回 `current`（該身分裁切後的專案），前端提示「剛被別人改過，已更新成最新的」並保留使用者打的字。
- 退回上一版：新表只增不改舊表；上一版 Code.gs 沒有 eng action（回「不支援的操作」），新表留著不影響；前端上一版沒有這兩個模組。重新部署新版即恢復。eng_* 15 張**全部列入 backupExclude**（dzy-minikit `apps/dzy-platform/app.json` 以 `eng_*` 一條涵蓋）：備份端單批上限 60 張分頁、超過整批失敗（12/24 曾因 61 張整晚失敗），platform 現送 53 張，再加 15 張會變 68 張；eng_* 改由每天 05:30 加密整庫異地備份（涵蓋 platform 的 app.db）與本機快照保護，加盟主電話也不會送到試算表備份端。**工程資料表（eng_*）不送每日試算表備份**；單獨救回工程資料沒有現成工具：要用 `kit/offsite/restore.js` 把整庫解到測試資料夾，再手動挑 eng_* 的列回來；把資料寫回正式庫屬紅燈，要主管同意。**eng 檔案本體（圖面、照片）**：04:30 本機增量備份每天都做；04:40 雲端備份預設關，要設 `ENG_OFFSITE_ON=1` 才開（上線步驟會開）；沒開之前，檔案本體只有同一顆硬碟上的本機備份。新增 eng 分頁時有測試把關（`test/eng-backup-sheets.test.mjs`、minikit `test/apps/eng-backup-exclude.test.js`）。
- 清測試資料（只限管）：engSetup 後 `live` 未設＝每一列 test＝TRUE。上線當天順序：管跑一輪正式模式冒煙測試（真的寫入並讀回）→ `engPurgeTest {confirm:'清除測試資料'}`：所有 test＝TRUE 的列**只填 `purged`＝batch 編號、不動 state**〔修1-4〕，綁到它們的檔改 purged（磁碟檔留著、讀不到），回各表筆數與 batch 編號；`undo_batch` 只把該 batch 的 purged 清空（state 原樣回來）→ `engGoLive`（還有 test=TRUE 且 purged 空的列就拒絕 `test_rows_left`，回各表筆數）→ 主管按第一筆真實資料（之後新列 test＝FALSE，purge 碰不到）。live=TRUE 之後 engPurgeTest 與 undo_batch 一律拒絕 `already_live`〔修1-5〕。沒有 test 欄的子表跟著父專案隱藏（A 節）。

## J. 工作分包與介面

| 包 | 範圍（新增／修改的檔；互不重疊） | 測試 | 驗收指令 |
|---|---|---|---|
| A 後端資料與 action（dzy＋minikit 登記） | 新：`apps-script/platform/Eng.gs`、`EngCalc.gs`（純函式：C 裁切、D、E 判斷式、F、G、自由文字防漏；**介面以檔頭「介面」段為準**，含「寫入時該呼叫哪些」對照）。改：`Code.gs`（白名單、分派、batch）、`Perms.gs`（PERM_GRANTABLE 在 aihelp 前插三碼、PERM_LOCKED、PERM_NAMES）、`AiHelpPages.gs`（四列）、`modules/perms/lib.js`（FEATURE_ORDER、FEATURE_NAMES、FEATURE_DESC、PERM_WORK＝store）、`platform/dryrun.js`（READ_ACTIONS、BATCH_READ_ACTIONS）、dzy-minikit `apps/dzy-platform/app.json`（gas、gasSource 加 Eng.gs、EngCalc.gs、EngFiles.gs；readActions 加 9 支） | 新：`test/eng-calc.test.mjs`（D1–D10、F1–F7）、`test/eng.mock.test.mjs`（每支 action、擋點、冪等、conflict、purge）、`test/eng-perms.mock.test.mjs`（三身分＋營財聯集＋無權限打每支讀取，**掃回應全文**：營不得出現金額樣式、廠商名、加盟主名、`0900-`、owner／changes／bills／diary／handover 鍵；財不得出現加盟主、todos、stations、diary、handover、docs 鍵）。改：`perms.mock.test.mjs:114`、`perms-front.test.mjs:48`（34→37 列）、`e2e/e2e_t11_perms.py:24`、`batch-read.mock.test.mjs` | `node test/eng-calc.test.mjs && node test/eng.mock.test.mjs && node test/eng-perms.mock.test.mjs && node test/perms.mock.test.mjs && node test/batch-read.mock.test.mjs` |
| B 檔案上傳與備份 | 新：dzy `apps-script/platform/EngFiles.gs`（jobs 專用 8 支＋給 A 的三個介面）、minikit `apps/dzy-platform/eng-files.js`（svc 兩路由、04:30 tar、04:40 雲端、04:50 清除、health、quota）、`apps/dzy-platform/tools/eng-restore.js`。改：minikit `jobs.js`（routes、health、start、stop 接上）、`kit/offsite/gdrive.js`（nameRe 選填） | 新：minikit `test/apps/eng-files.test.js`（分段、亂序重送、sha 不符、20MB 邊界、PDF 尾巴、配額、讀回每段驗權限、營 forbidden、財只拿 change_signed、tar、雲端假伺服器冪等、還原）、`test/offsite-gdrive-namere.test.js`；dzy `test/eng-files.mock.test.mjs` | 同左逐支 `node`；minikit 既有 `test/apps/apv-jobs.test.js` 照過 |
| C 前端畫面（另一工作樹 `~/dev/_wt/eng1-dzy-ui`） | `modules/eng-newstore/`、`modules/eng-docs/`、`modules/eng-shared/`（以 refined 為底）；`platform/registry.js`、`platform/line-icons.js`、`tools/make-icons.py`、`assets/icons/eng-*.png`；`node tools/gen-preload.mjs` | `test/eng-ui.test.mjs`、`test/e2e/eng_backend.mjs`（先用本節 JSON 當假資料，A 合併後改跑真的 Eng.gs，同 `inspect_backend.mjs`）、`preload-map.test.mjs` | `node test/eng-ui.test.mjs && node test/preload-map.test.mjs`；390／1280 截圖 |
| D 驗收與審查 | 不改程式：功能清單 210 項、三身分截圖、洩漏掃描、還原演練、獨立審查 | — | 交辦第 7 節逐項 |

順序：A、B、C 同時開工（B 先寫死 A 的三個介面假函式；C 先用下方 JSON）；A 合併後 B、C 接真的；最後 D。整套 e2e 一次一組。

**A↔B 介面**：B（EngFiles.gs）提供、A 在鎖內呼叫：`engFilesCheck_(ids, actor, kinds)` → `{ok:true, items}` 或 `{ok:false, error}`（檔要 uploaded、**owner＝actor 本人**〔修1-7〕、kind 對、未綁）；`engFilesBind_(items, boundType, boundId, projectId, folder)`。A（Eng.gs）提供、B 的 engFileCanRead_ 呼叫：`engFileReadable_(c, fileRow)` → boolean（C 表最後一列的規則，放 A 是因為要看變更單與專案狀態）。

**A↔C 介面（前端只換資料來源）**：回傳鍵名刻意照原型 `data.js`（store、brand、kind、pm、owner、budget、billed、late、origOpen、open、stations、todos、changes、diary、handover），另加 id、ver、sum 等。前端改動只限：① `data.js` 換成 `source.js`（呼叫下列 action、快取、把沒拿到的陣列補成空陣列以免畫面報錯——**內容從不在前端補**）；② `calc.js` 的 `TODAY`（改用 engMe.today）、`utc()` 與 `d()`（改吃 `YYYY-MM-DD`）、`changeStats()`／`budgetLine()`（改讀 `p.sum`）；③ 按鈕呼叫寫入 action、用回傳的 project 重畫。日誌 photos 由「張數」改成檔號陣列（畫面用 `.length`）；dept 給中文名＋deptCode。

```jsonc
// engMe（工；營、財＝沒有 trades、docCats、limits，canUpload:false）
{"ok":true,"data":{"today":"2026-12-24","roles":{"edit":true,"ops":false,"fin":false},"isAdmin":false,"canUpload":true,"live":true,
 "stations":["簽約","圖面定稿","進場施工","設備進場","點交","教育訓練","試營運","開幕"],"depts":[{"code":"eng","name":"工程部"},{"code":"ops","name":"營運部"}],
 "trades":["拆除","泥作","水電","木作","油漆","空調","消防","設備","清潔"],"docCats":[{"code":"plan","name":"平面圖"}],"limits":{"partBytes":184320,"photoMax":184320,"docMax":20971520}}}
// engProjectGet（工；營＝少 owner、budget、billed、sum、changes、bills、diary、handover、docs、ver、test，can.edit:false；財＝少 owner、stations、progress、todos、todoSum、diary、handover、docs、ver、test，can.edit:false）
{"ok":true,"data":{"id":"EP-MJ3K2A-7Q4X","store":"示範竹北店","brand":"小辛辣","brandCode":"mala","kind":"加盟店","pm":"示範工程師甲","unit":"",
 "owner":{"name":"示範加盟主甲","phone":"0900-000-001"},"open":"2027-02-06","origOpen":"2027-01-29","late":8,"lateLine":{"text":"比原訂晚 8 天","kind":"bad"},"opened":false,
 "stations":[{"idx":4,"name":"設備進場","orig":"2026-12-21","plan":"2026-12-29","done":"","late":5,"why":"排煙風管改道（變更單 03），等材料到","left":5}],
 "todos":[{"id":"ET-MJ3K2B-0001","dept":"採購部","deptCode":"purchase","text":"開店物料下單","due":"2026-12-20","left":-4,"done":"","doneBy":"","checker":"eng","canCheck":true,"anchor":{"idx":4,"offset":-9},"ver":2}],
 "todoSum":{"doneN":3,"total":13,"overdueN":1,"soonN":2},"budget":2800000,"billed":1120000,
 "sum":{"delta":86000,"est":2886000,"over":86000,"countedN":3,"waitN":1,"waitAmt":38000,"unbilled":1766000,"billedPct":39,"line":{"text":"超出原預算 86,000","kind":"bad"}},
 "changes":[{"id":"EC-MJ3K2C-0004","no":"04","title":"加裝一組冷藏展示櫃電源","amt":38000,"days":0,"vendor":"示範水電行","state":"wait","opened":"2026-12-20","waitDays":4,"signed":"","notified":"","finished":"","signedFiles":[],"quoteFiles":[]}],
 "bills":[{"id":"EB-MJ3K2D-0001","on":"2026-12-10","amt":1120000,"note":"第一期","state":"","ver":1,"voidReason":""}],
 "diary":[{"id":"ED-MJ3K2E-0001","date":"2026-12-23","by":"示範工程師甲","trades":["空調","木作"],"text":"天花板骨架完成約七成","photos":["EMJ3K2F0000AB"],"issue":""}],
 "handover":{"state":"todo","date":"2027-01-17","items":[],"defects":[]},"ver":12,"test":false,"can":{"edit":true}}}
// engProjectList（財；財沒有 live、firstOpen〔修1-9〕；rows 的 sum 是完整 9 鍵，下例只列幾個）
{"ok":true,"data":{"kpis":{"overBudgetN":2,"overBudgetSum":210000,"waitN":1,"waitAmt":38000,"billedTotal":3620000},
 "rows":[{"id":"EP-MJ3K2A-7Q4X","store":"示範竹北店","brand":"小辛辣","kind":"加盟店","pm":"示範工程師甲","open":"2027-02-06","origOpen":"2027-01-29","late":8,"opened":false,"budget":2800000,"billed":1120000,"sum":{"est":2886000,"over":86000,"billedPct":39,"waitN":1,"waitAmt":38000}}]}}
// engTodoList（營，dept=ops）
{"ok":true,"data":{"items":[{"projectId":"EP-MJ3K2A-7Q4X","store":"示範竹北店","id":"ET-MJ3K2B-0006","dept":"營運部","deptCode":"ops","text":"人員招募","due":"2026-12-31","left":7,"done":"","canCheck":false}]}}
// engTplGet
{"ok":true,"data":{"ver":"tpl-v1","items":[{"id":"EK-MJ3K00-0003","text":"消防安檢申請","dept":"工程部","deptCode":"eng","anchorIdx":5,"offset":-20,"rule":"點交 前 20 天"}]}}
// engDocFolders／engDocList
{"ok":true,"data":{"folders":[{"folder":"P:EP-MJ3K2A-7Q4X","store":"示範竹北店","brand":"小辛辣","note":"新店・施工中","files":7,"updated":"2026-12-22"},{"folder":"U:demo-gf","store":"示範光復店","brand":"小辛辣","note":"營業中","files":0,"updated":""}]}}
{"ok":true,"data":{"folder":"P:EP-MJ3K2A-7Q4X","name":"示範竹北店","cats":[{"cat":"plan","name":"平面圖","docs":[{"group":"EG-MJ3K10-0001",
 "current":{"id":"EV-MJ3K11-0003","title":"平面配置圖","ver":3,"date":"2026-12-02","by":"示範工程師甲","type":"PDF","bytes":2400000,"why":"吧台改到入口右側","fileId":"EMJ3K120000CD"},"olds":[{"id":"EV-MJ3K11-0002","ver":2,"date":"2026-11-20","fileId":"EMJ3K130000EF"}]}]}]}}
// engAlerts（營）
{"ok":true,"data":{"badge":2,"items":[{"level":"warn","when":"today","text":"示範竹北店：預計 2/6 開幕，比原訂晚 8 天","sub":"圖面定稿晚 3 天、設備進場晚 5 天","view":"projects","params":{"id":"EP-MJ3K2A-7Q4X"}},
 {"level":"error","when":"overdue","text":"示範竹北店：開店物料下單 逾期 4 天","sub":"採購部・期限 12/20","view":"projects","params":{"id":"EP-MJ3K2A-7Q4X","tab":"todo"}}]}}
// engHistory
{"ok":true,"data":{"items":[{"at":"2026-12-22T09:12:00Z","by":"示範工程師甲","action":"engChangeSign","target":"變更單 03","summary":"簽回 +52,000"}]}}
// 寫入（例 engTodoCheck）
{"ok":true,"data":{"id":"ET-MJ3K2B-0001","ver":3,"project":{ "…同 engProjectGet 該身分的形狀…": true }}}
// 錯誤
{"ok":false,"error":"need_signed_file","message":"要先上傳加盟主簽回的報價單"}
// svc eng-file-put begin → {"ok":true,"data":{"id":"EMJ3K2F0000AB","parts":12,"partBytes":184320}}；end → {"ok":true,"data":{"id":"EMJ3K2F0000AB","bytes":2100000}}
```

**要登記的所有地方**：Perms.gs `PERM_GRANTABLE`（:12-25，插在 `platform.aihelp` 前）、`PERM_LOCKED`（:28）、`PERM_NAMES`（:859 起）；Eng.gs `ENG_PERM_DEFAULT_RULES=[]`；`AiHelpPages.gs`（:49 後加 eng-newstore／projects、todo、tpl 與 eng-docs／stores 四列）；`modules/perms/lib.js` 四處（:8、:27、:394、:629）；Code.gs `CODE_ALLOWED_ACTIONS`（:17）、分派（:393 前）、`CODE_BATCH_READ_ACTIONS`（:100）；`platform/dryrun.js`（:51、:91）；app.json `gas`、`gasSource`、`readActions`；`platform/registry.js`、`platform/line-icons.js`、`tools/make-icons.py`、`assets/icons/`；`node tools/gen-preload.mjs`。中文名：`新店工程：工程部（看全部、可修改）`、`新店工程：只看進度與待辦`、`新店工程：只看預算與變更單`。

## K. 交辦項 → 規格節

| 交辦項 | 節 | 交辦項 | 節 |
|---|---|---|---|
| §4-1 新店專案（先填店名、之後對應門市） | A eng_projects.unit、B Create／Save | §6-1 「通知廠商」「複查通過」按鈕 | B engChangeNotify、engDefectRecheck；E |
| §4-2 時間線、延後原因、連動 | A stations／delays、F | §6-2 圖面檔名點得開 | H 讀回、B engDocList.fileId |
| §4-3 檢核表、範本 14 項、可匯入、首頁提醒 | A todos／tpl＋匯入格式、B、G | §6-3 三張整頁表單、打過的字還在 | C 包（前端）；I conflict 保留打的字 |
| §4-4 變更單四步 | A changes、E | §6-4 基本資料、待辦期限與部門可改；R-7 | B engProjectSave、engTodoSave、engDocSave；M |
| §4-5 預算、簽回才計入、已請款手動 | D、A bills | §6-5 上傳失敗講清楚、只重傳那張 | H 分段與逐檔綁定 |
| §4-6 施工日誌 | A diary、B DiarySave | §7-1 金額 | D 算例→eng-calc.test |
| §4-7 點交與缺失 | A hv／defects、E | §7-2 沒簽回打後端被擋 | E→eng.mock.test |
| §4-8 文件圖面、舊版保留、專案連得到 | A docs、H、C 表 | §7-3 延後 | F→eng-calc／eng.mock |
| §4-9 加盟主只給工程部 | A eng_owners、C | §7-4 權限比對回應、聯集、直接打後端被擋 | C、J eng-perms.mock.test |
| §7-5 功能清單 210 項 | J 包 D | §7-6 手機 390／電腦 1280 截圖 | J 包 C、D |
| §7-7 平台層只動三檔＋白名單 | J 登記清單（dryrun.js 是必要白名單）。平台層 `platform/` 只動 registry.js、line-icons.js、dryrun.js（唯讀白名單）；Code.gs、Perms.gs、AiHelpPages.gs、modules/perms/lib.js、app.json 是後端與權限設定的必要登記，全部純新增〔修1-19〕 | §7-8 備份並實際還原一檔 | H 還原步驟 |
| §7-9 新模組測試全過、整套對主線 | J 各包驗收指令 | §0 不搶打卡／薪資 | J 順序；長測試走 bg-test |

## L. 未確認（上線前怎麼驗）

1. Google 雲端硬碟剩餘空間：未確認 → 上線前跑唯讀的 `kit/bin/offsite-backup.sh gdrive-check --config ~/offsite-backup/offsite.json` 看 storageQuota；估第一年 eng 檔 1–1.5GB。
2. Cloudflare 櫃台：請求本文先整包收（`dzy-cf-gateway prod/src/index.js:35`，註解寫上限 100MB，官方方案上限未查證）；本設計每段 <256KB 不受影響。回應 1MiB 分段經櫃台是否穩：未確認 → 上線後用測試 PDF（20MB）實際傳一次、讀一次，再清掉。
3. 同一份 OAuth token 給兩個排程（04:40 eng、05:30 每日整包）同時使用：依 Google 文件 refresh token 可重複使用，未實測 → B 包測試用假伺服器，上線第一晚看兩邊 log。
4. iPhone Safari 開 blob 網址的 20MB PDF 是否順：未確認 → C 包手機實測。
5. 平台回退 Apps Script（ROLLBACK.md）時檔案讀不到（同照片庫）：已知限制，不處理。

## M. 替主管做的決定

| 題目 | 選了什麼 | 為什麼 | 要改回怎麼改 |
|---|---|---|---|
| 權限碼名稱 | 沿用 eng-edit／eng-ops／eng-fin | 原型、功能清單都用它；營運部已停用但碼是「能力」不是部門 | 改三碼字串與登記處 |
| 三碼鎖碼 | 進 PERM_LOCKED（只有管能開） | 保證「先只有管看得到」，含加盟主電話與金額 | 從 PERM_LOCKED 拿掉（之後人資調部門才不會被擋） |
| 財看得到開幕日、負責人、整張變更單與廠商 | 照原型（R-3） | 對帳要知道是哪張、哪家廠商；不含加盟主、待辦、時間線 | ENG_FIELDS.change.fin 拿掉 vendor 等鍵 |
| 營看得到全部部門待辦、延後原因、負責人 | 照原型（R-1），寫入時擋金額／電話／廠商 | 營運要接訓練與開幕 | ENG_FIELDS.todo.ops 加 dept 過濾 |
| eng_* 分頁不送每日試算表備份 | 15 張全進 backupExclude（`eng_*`） | 備份端上限 60 張、現送 53＋15＝68 會整批失敗；改由 05:30 加密整庫異地備份與本機快照涵蓋；電話也不上雲端試算表 | 請主管同意調高備份端上限（要動另一個帳號的 Apps Script）後，從 backupExclude 拿掉 `eng_*` |
| 加盟主存哪 | 獨立 eng_owners 表 | 營、財的路徑根本不讀，漏不出去 | 併回專案表（不建議） |
| 其他部門待辦誰勾 | checker 欄＝eng | 主管定案先工程部勾，欄位留好 | checker 改 dept＋engTodoCheck 加「同部門」判斷 |
| 待辦期限跟哪站走 | 錨站＋天數；手動新增也自動補錨站 | 延後時才知道要不要推 | anchor_idx 設空＝固定日期 |
| 延後算法 | 日曆天；**只有改預計日會連動**（提前也連動）；標完成不論早晚都不連動〔修1-16〕；late 可為負、顯示「比原訂早 N 天」 | 簡單可預期；廠商已排的不自動提前；晚完成時後面要不要跟著延，由工程師改預計日並寫原因 | engShift_ 一處 |
| 自由文字防漏 | 樣式＋名字比對＋反向檢查〔修1-1、1-2〕 | **盡力而為**：擋得住常見寫法，擋不住刻意拐彎的寫法；真正的保證是營運部的讀取路徑拿不到金額與加盟主欄位、財務部拿不到加盟主欄位（C 節白名單＋engNeeds_）〔修1-18①〕 | engTextLeak_／engFinTextLeak_ 的樣式 |
| 簽回報價單檔案 | 財務部看得到簽回的報價單檔（交辦明定）；檔案本身可能印有加盟主姓名電話——**列為已接受**〔修1-18②〕 | 對帳要看簽回的證據 | eng-file-get 的財規則拿掉 change_signed |
| 財看得到開幕日與晚幾天 | 照原型 R-3：給 open、origOpen、late、lateLine，不含各站時間線〔修1-18③〕 | 對帳要知道何時開幕 | ENG_FIELDS.project.fin 拿掉這幾鍵 |
| ver 必填 | 改既有列一律帶 ver〔修1-3〕 | 斷線重送與多人同時改都靠它 | — |
| 變更單影響工期 | 只記天數，不自動推時間線 | 推不推、推哪站由工程師在時間線決定並寫原因 | engChangeNotify 時呼叫 engShift_ |
| 簽回後能不能改金額／作廢 | 不能，改開負數變更單 | 簽回的報價單是證據 | engChangeSave／Void 放寬狀態 |
| 點交 | ok 要照片；缺失全複查通過項目才 ok；點交未完才能標第 5 站完成 | 交辦「修好、複查過才算完成」 | 拿掉 handover_open 擋點 |
| 日誌 | 一天一筆、可補寫過去日期、最多 12 張照片；**照片選填（0 張可存）**，工種必填。同一天第二個編號＝改那一篇（要帶 ver），後端回 conflict，前端改說「今天的日誌已經寫過了，已打開讓你接著改」並把剛打的字、這次已上傳的照片合進那一篇的改字表單（資料行為不變：要按存檔才寫入；原本的照片留著、合計 ≤12 張，超過前端擋下並提示） | 每天一筆；照片配額；交辦寫「可附照片」 | 常數 |
| 開幕（最後一站）完成的前提 | 前 7 站都完成才能標第 8 站完成（只擋最後一站，其他站不限順序）；錯誤碼 earlier_open〔2026-12-25 工程部驗收，替主管做的決定〕 | 防止直接打後端或誤按，把專案標成已開幕卻還有站沒做完；工地實際會交錯，所以其他站不加限制 | 拿掉 `engShift_` 裡的 `engLastStationGate_` 呼叫 |
| 開幕後能不能取消前面的站 | 不能：第 8 站已完成時，取消第 1～7 站擋 `opened_locked`（要先取消開幕，也就是取消第 8 站，再改前面的站）〔2026-12-25 第四輪，替主管做的決定；連同上一輪「開幕前各站要完成」〕 | 上一輪只擋「標開幕」，取消前站仍能做出「已開幕但有一站沒完成」，專案會掉進已開幕清單、提醒也不再出現；先取消開幕再改，狀態才一致 | 拿掉 `engShift_` 裡的 `engOpenedLockGate_` 呼叫 |
| 原訂日能不能改 | 只在還沒有延後紀錄時（打錯用）；已完成的站只改原訂日、預計日不動（取消完成要用它算回晚的天數） | 原訂是比較基準 | engProjectSave 放寬 |
| 改原預算 | 要寫原因（need_reason），eng_log 記前後值〔修1-15〕 | 原預算是超支判斷的基準 | engBudgetGate_ |
| 首頁提醒誰收 | 照 refined：工不收開幕延後與超支 | 工程部自己就是延的人；避免重複 | ENG_ALERTS 表加角色 |
| 檔案 | 另開 eng 檔案庫（不用照片庫） | 照片庫每人每天 60 張會被點交日用完、要改 Approvals.gs、擋管上傳 | photo kind 改綁照片庫 |
| 上傳 | 分段 180KiB，不放大上限 | 不改 kit 核心、可續傳 | kit 加 svc 版 maxBody |
| 雲端備份 | GDriveSink 逐檔增量到 dzy-eng-files | 已授權、免費、不碰紅燈的備份端 | 改備份端收 PDF（要主管同意） |
| 單檔上限 | 照片 180KB、PDF 20MB、JPEG／PNG 文件 8MB | 見 H | 常數 |
| 清測試資料 | live 旗標＋purged 欄（不實刪、不覆寫 state、可整批救回）〔修1-4〕；上線後不能清、還有測試列不能上線〔修1-5〕 | 資料不遺失、undo 能原樣救回 | — |
| 已開幕的專案 | 照樣可改（補請款、補文件） | 開幕後還有尾款與保固 | 寫入時擋 opened |

## N. EngCalc.gs 實作時定的細節（2026-12-25；原文沒寫死或有兩種讀法的地方）

| # | 原文 | 讀法／定案 | 為什麼 |
|---|---|---|---|
| N1 | C「本專案任一變更單的廠商名（長度 ≥2 的子字串比對）」 | **整個廠商名**（去空白後 ≥2 字）出現在句子裡才擋；不是「廠商名的任兩個字」 | 後者會讓「示範水電行」擋掉「水電圖送審」、「示範」擋掉所有店名 |
| N2 | C 電話樣式「8 位以上數字（可夾空白或 -）」 | 另要求至少一段 ≥3 位，且（0／+886 開頭或中間有分隔）；`YYYY-MM-DD` 不算 | 不誤擋「03 04 05 06 號櫃位」、日期；財的「請款 12000000」是金額不是電話 |
| N3 | 修1-1c「數字接 K／k／萬／千／元／塊」 | **拿掉「塊」**（2026-12-25 大腦定案）：「補 3 塊磁磚」「換 2 塊層板」不擋，「多花 300 塊」因此擋不到（列為已知漏擋）；k 後面接英文字母不算（「200kg」不擋） | 工地常寫「N 塊」當數量，誤擋代價比漏擋大 |
| N4 | F「late += delta」 | 提前時 late 會變小、可為負（F4 圖面定稿 late −3、專案 late −3） | 照公式；顯示用 lateLine |
| N5 | 修1-16 只說標完成不推 | 晚完成仍要原因、該站 late += 差、寫 eng_delays（moved 空） | 晚在哪一站仍要看得到原因（開幕延後提醒的 sub 要用） |
| N6 | 已完成的站再標完成 | 同一天＝什麼都不做（重送無害）；換別天＝station_done | 防止 late 被算兩次 |
| N7 | 站完成日晚於今天、缺失修好日晚於今天 | bad_date | 與修1-13 同一類 |
| N8 | waitDays | 今天 − 開單日（當天開＝0）；提醒句寫「第 max(1, waitDays) 天」 | 照 JSON 例（12/20 開、12/24＝4）與原型 `waitDays || 1` |
| N9 | 輸出鍵 | 另給 brandCode（全身分）、progress（Get 也有）、lateLine（全身分）、todoItem 的 id／deptCode／canCheck（JSON 例有） | JSON 例或原型用得到；都不是敏感欄位 |
| N10 | 待辦名稱長度 | 1～200 字（bad_request） | 與原因同上限 |
| N11 | KPI 形狀 | firstOpen＝{id, store, open}（進行中最早開幕）；late[]＝{id, store, late}（只列 late>0） | 原文只有鍵名 |
| N12 | 清單 KPI 怎麼算 | 只用該身分讀得到的那幾塊算（營不碰 changes／bills、財不碰 todos），算完再依白名單挑 | 與 C.4「營、財的路徑不讀」一致，測試用 getter 驗證 |
| N13 | 驗收後補強（2026-12-25） | ①所有會回錯誤的檢查都在第一個寫入之前（回錯誤＝eng_* 一格都沒變；eng.mock 用前後全表快照通用斷言涵蓋 32 支寫入）②`eng_files` 表頭在函式內取 `ENG_FILES_H`，Eng／EngCalc／EngFiles 三檔不論載入順序都能跑 ③`engVerCheck_`、`engHvStartGate_` 的 req_id 重送要求同一人 ④缺失（eng_defects）的廠商名也算廠商名：待辦、延後原因等營運部看得到的字不能寫；寫缺失廠商前反向掃營運部可見文字 ⑤電話樣式分隔符、中文大寫金額如上 | 防漏與資料不遺失 |

### N14. 2026-12-25 審查建議與畫面缺口補強（fix2）

| 項 | 做法 |
|---|---|
| 審查 NOTE 1 | 第 5 站完成後擋新增點交項目、判有問題（`station_done`）；見 E 節 |
| 審查 NOTE 3 | 取消完成扣回晚完成的天數；見 F 節 |
| 審查 NOTE 4 | `engFileBackupList_` 在 `eng_files` 還沒建時回 `{ok:false,error:'not_inited'}`（原回空陣列，mini 端把「問到空清單」當成已在用，提早亮 `eng_offsite_off`）；mini 端 NOT_DEPLOYED 本來就吞 not_inited，未初始化＝health 不多任何原因 |
| 審查 NOTE 6 | 雲端保留 5GB；見 H 節 |
| 負責工程師 | engMe.staff＋專案 `pmEmp`（工）；前端用膠囊點選（含「先不選」），名單空時顯示「工程部還沒有同仁」；目前負責人不在名單（離職、調部門）也列出來，免得存檔被清成空 |
| 正式使用日期 | engGoLive 另記設定 `live_at`；engMe.liveAt；上線準備區顯示「已於 M/D 開始正式使用」 |
| 防漏指出哪一格 | 錯誤多 field（B 節）；範本項目含加盟主姓名時 field＝`owner.name`（要改的是姓名那一格） |
| 沒修（主管決定或只是提醒） | NOTE 7、8、9、10、11、12、13、14、15、16；NOTE 2（ai-help 合併後已全過）不用修 |
| 審查 NOTE 5（備份） | I 節原寫「eng_* 不列 backupExclude」，改成 15 張全部排除（`eng_*`），理由見 I、M 節；分頁清單與排除同步由兩支測試把關（為的是備份端單批 60 張上限） |
| 第四輪（2026-12-25） | ①開幕後不能取消前面的站（`opened_locked`，F、M 節）②改原訂日不動已完成站的預計日，取消完成不會把 late 扣成負數（F、M 節）③同一天第二篇日誌：這次已上傳的照片帶進改字表單的照片區，按存檔才一起加進那一篇（原本的照片不動、合計 ≤12 張）④後端 engDiarySave 工種空陣列擋 `bad_request`＋field `trades`（M 節「工種必填」）⑤備份文字修正（I 節） |

## O. 負責工程師名單可由主管自己增減（2026-12-26，主管要求）

原本負責工程師的選項＝工程部在職同仁，寫死。改成主管（工）可以在畫面上把別部門的在職同仁加進名單、把不該出現的人移除、之後再加回。**不加新表**，用既有 `eng_settings`（key／value）兩個 key：

| key | 內容 |
|---|---|
| `pm_extra` | 手動加入的員工編號，JSON 陣列字串（例 `["T001"]`）。只記「不屬工程部」的人 |
| `pm_hidden` | 手動移除的員工編號，JSON 陣列字串。只記「屬工程部」的人 |

- **有效名單**＝（工程部在職同仁 ∪ `pm_extra`）− `pm_hidden`，且人員狀態為在職（離職、停用、待審的人自動不出現；`pm_extra` 裡殘留的離職者也不算）。工程部＝部門代號 eng 或兼任 eng。`engStaffList_(c, st)` 回這份名單，形狀不變 `[{emp,name}]`，所以 `engMe.staff` 與前端 `Store.staffList()` 不用改。
- **engMe**：payload 帶 `pmAdmin:1` 且呼叫者有工身分（管也算）時，多回 `pmAdmin:{ candidates:[{emp,name,dept,inEng}], extra:[], hidden:[] }`。candidates＝全公司在職同仁，**只有員編、姓名、部門名、是否屬工程部**，沒有電話、職稱、權限、薪資任何其他欄位。營、財（沒有工身分）帶了也**沒有**這個鍵；不帶參數時 engMe 回應與原本完全相同（鍵集合不變）。
- **engPmSave**（寫入，入口 `engEnter_(token,'edit')`，與建立專案同一層；`engWithLock_` 內讀—改—寫）：payload `{op:'add'|'remove', emp}`。
  - add：emp 必須是在職同仁（否則 `bad_request`＋`field:'emp'`）；若在 `pm_hidden` 就拿掉；若不屬工程部且不在 `pm_extra` 就加進去。
  - remove：若在 `pm_extra` 就拿掉；若屬工程部就加進 `pm_hidden`（離職者的殘留項也能清）。
  - 冪等（重複 add／remove 不報錯、不產生重複項）；**有變動才寫設定與 eng_log**（摘要「負責工程師名單加入／移除 <姓名>」，action `engPmSave`）。回 `{staff:[…有效名單], extra, hidden}`。op 不對＝`bad_request`＋`field:'op'`。
- **建立專案**（engProjectCreate）：`pm_emp` 從「任何員工編號」收緊成「必須在有效名單內」，不在＝`bad_request`、訊息「找不到負責工程師」、`field:'pm_emp'`。重送同一個專案編號（dup）不重驗，照回原筆。
- **修改專案**（engProjectSave）：`pm_emp` 必須在有效名單內，**或等於這個專案原本的 pm_emp**（被移除或離職的人，舊專案不改負責人時照樣能存其他欄位）；改成另一個不在名單的人＝同上錯誤。清空（先不選）可以。
- **從名單移除某人不改任何 `eng_projects` 資料**：舊專案的 `pm_emp`、`pm_name` 快照照舊；專案表單的膠囊仍會列出該專案目前的負責人（forms.js `pmField` 的 extra），所以編輯時不會被清成空。
- **權限**：engPmSave 只有工（管也算）；營、財、沒碼、沒登入一律 forbidden／unauthorized；它不是讀取 action，不進 app.json `readActions`、`dryrun.js READ_ACTIONS`（試跑模式照中央規則攔下，不寫入）。
- **畫面**：新增專案、改基本資料的「負責工程師」欄位下方有「管理名單」入口 → 整頁 `?form=pm-manage&from=proj-new|proj-edit[&id=…]`：上半「目前的名單」每人一列＋「移除」，下半「加人」搜尋框（姓名或員編即時過濾，已在名單的不列；被移除的工程部同仁標「工程部（之前被移除）」可加回），點一列就加入；送出中全部按鈕停用；名單空時有白話說明。進入前把已填的內容存進草稿（draft.js），回來還在；成功後 `Store` 的 `ME.staff` 即時更新，回表單時膠囊是新的。
- 為什麼這樣選：不改資料表結構（eng_* 15 張、備份排除清單都不動）；用「例外清單」而不是整份名單，工程部新進同仁仍自動出現；移除不動舊專案，資料不遺失。
