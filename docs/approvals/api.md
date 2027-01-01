# API 契約：表單簽核（正本；spec §14.13）

共通：`POST /platform/api`，body `{action, token, payload}`，回 `{ok:true, data}` 或 `{ok:false, error, message?}`（平台既有形狀）。
錯誤碼（error 字串）：`unauthorized`（token 失效）、`forbidden`、`bad_request`（欄位錯，message 說哪一欄）、`bad_amount`、`not_found`、`conflict`（rev／step／ver 不符）、`no_files`（請款沒收據）、`file_invalid`、`busy`（寫入鎖逾時，既有）。
時間一律毫秒數字；金額整數元；DZY 編號大寫字串。

## 型別
```
Form = {
  id, type, status, rev, step, sender:{emp,name,unit_name}, subject?:{emp,name},
  amount, body, files:[FileRef], route: Route, handler_dept, created_at, updated_at,
  stuck: boolean,            // signing/handling 超過 72h、exception 當天即 true；例外：advance、unitpay 的 handling 看 remit_due（到期日當天過完還沒匯才 true；沒有 remit_due 照舊 72h）
  remit_due?: 'YYYY-MM-DD',  // 只有 status=handling 才有：advance＝這一版送出月份（台北）的次月 10 日；unitpay（2027-01-02）＝希望付款日，空白或壞值就沒有這欄。畫面到期前顯示「預計 M/D 匯款」
  can: { decide, sign, resubmit, withdraw, handle, reassign, void }   // 伺服器算好，前端只拿來顯示按鈕
}
Route = { v:1, thr_ver, row:{seq,max,role}|null, steps:[Step], handler }
Step = { role:'head'|'brand_dir'|'ceo'|'gm'|'chair'|'direct'|'self_sign', scope, status:'pending'|'done'|'skipped',
         by?:emp, at?, candidates?:[{emp,name}], override?:{to,by,reason,rev,at} }
FileRef = { id, kind:'receipt'|'sign', bytes }
Event = { at, rev, actor:{emp,name}, action, note }
ThrRow = { seq, max:number|null, store_role, hq_role }
```
`candidates` 只在 apvGet、apvRoutePreview 回；其他列表不回。

## 讀取
| action | payload | data |
|---|---|---|
| apvThresholdGet | `{}` | `{ver, rows:[ThrRow]}`；**只有系統管理者**（role admin）另有 `log`、`log_total`（見下方「核決權限修改紀錄」） |
| apvRoutePreview | `{type, amount?, subject?, kind?}` | `{steps:[Step 含 candidates], handler}` |
| apvMine | `{status?}` | `{forms:[Form 不含 body]}`（新到舊，最多 200） |
| apvTodo | `{}` | `{sign:[Form 不含 body], handle:[Form 不含 body], exception:[...] (只給 platform.staff/admin)}` |
| apvGet | `{id}` | `{form:Form, events:[Event], revisions:[{rev,at,sha256}]}` |
| apvList | `{month?:'YYYY-MM', type?, status?}` | `{forms:[Form 不含 body]}` |
| apvExport | `{month:'YYYY-MM'}` | `{rows:[{id,rev,type,unit_name,sender_name,amount,category?,vendor?,desc,created_at,approved_at,done_at,handle_note,cost_unit_name}]}`；`unit_name` 是送件人單位，`cost_unit_name`（品牌・單位）每列都有：有填歸屬＝歸屬單位、沒填＝送件人單位，是 CSV 最後一欄「費用歸屬單位」 |
| apvExport（單位當月總表） | `{month:'YYYY-MM', summary:true}` | `{month, units:[{unit,unit_name,brand_name,done_count,done_amount,pending_count,pending_amount,no_amount,forms:[{id,type,sender_name,amount,category?,status,done_at,sender_unit_name?}]}], total:{同五個數字}}`；分列依費用歸屬單位，`sender_unit_name`（品牌・單位）只有送件人單位不同時才有；後端啟用單位全回（沒單＝0），畫面只列筆數大於 0 的單位並依品牌排序（順序取自 `orgOptions`）。權限同匯出，口徑見 spec §14.12 |
| apvFileMeta | `{id}` | `{id,kind,bytes,form_id}`（權限同 apvGet） |

## 寫入（全部進 MUTATING_ACTIONS）
| action | payload | data |
|---|---|---|
| apvSubmit | `{client_id, type, body, files:[id], subject?}` | `{id, status, route}`（同 client_id 重送回原單） |
| apvResubmit | `{id, rev, step, body, files:[id]}`（rejected 單的 step 是 null，要送 null） | `{id, rev, status, route}` |
| apvWithdraw | `{id, rev, step}` | `{status:'withdrawn'}` |
| apvDecide | `{id, rev, step, decision:'approve'|'reject', note?}` | `{status, step}` |
| apvSign | `{id, rev, step, sign_file}` | `{status, step}` |
| apvHandle | `{id, rev, step, result:'done'|'return', note?, leave?}`（handling 單的 step 是 null，要送 null）；離職單 done 可帶 `leave:{last_day:'YYYY-MM-DD'}`（登記離職＋結案）或 `leave:{skip:true}`（只結案，note 必填），見下方「離職單承辦」 | `{status, leave?:{registered, last_day?, immediate?, already?}}` |
| apvReassign | `{id, rev, step, to, reason}` | `{status, step}` |
| apvVoid | `{id, rev, step, reason}`（順序：看得到→rev／step→權限） | `{status:'voided'}` |
| apvSetup | `{}`（只有 role admin；建表＋預設權限表，重按無害） | `{inited:true}` |
| apvThresholdSave | `{expected_ver, rows:[ThrRow]}` | `{ver, diff:[{seq, before, after}]}` |

## body 形狀（伺服器驗；spec §4＋§14.6、§14.9）
```
purchase:  {items:[{name,qty,unit,price}], vendor?, purpose, need_date:'YYYY-MM-DD'}
expense:   {spend_date, category:'repair'|'food'|'misc'|'transport'|'supplies'|'other', amount, desc,
            payee:'self'|'vendor', vendor_name?, purchase_id?}
unitpay:   {pay_date, spend_date?, category, amount, desc, vendor_name}   // spend_date＝費用日期（2027-01-01）；畫面必填、後端選填；沒帶就不存
personnel: {kind:'leave'|'transfer'|'raise', effective, from:{unit,title,pay?}, to:{unit?,title?,pay?}, reason,
            sign_file?, paper_files?:[id]}
            // 離職：對象已開通 → 只能本人線上簽名，帶 paper_files 回 bad_request「對象已開通帳號，請改用線上簽名」；對象未開通 → 附 1～2 張紙本簽名照
```
category 中文：repair 設備維修、food 食材臨時採購、misc 雜支、transport 交通、supplies 文具耗材、other 其他。
個人代墊（advance）、單位請款（unitpay，2027-01-02 起）可另帶選填 `category_note`（2026-12-15）：自訂類別名稱。只有這兩種單且 `category='other'` 才收；去頭尾空白、連續空白與換行併成一個空白，最多 20 字（以字元計），含控制字元、零寬或雙向控制字元、或跟內部代碼（repair、other…）同字 → `bad_request`；空字串＝沒有自訂（存成原本的「其他」）。名稱跟既有中文名相同（例「交通」）→ 後端直接把 `category` 記成 `transport`、不存 `category_note`。其他種類、其他類別帶了這欄一律忽略、不存。損益科目仍照 `category`（other→A107）。顯示名稱＝有 `category_note` 就用它，否則照上面的中文名（匯款清單、匯出、月底清單的 `category` 欄都回這個顯示名）。

## 照片路由（jobs.js；body ≤256 KB）
| 路徑 | body | 回 |
|---|---|---|
| `POST /platform/svc/apv-file-put` | `{token, kind:'receipt'|'sign', mime, b64}` | `{ok:true, data:{id, bytes}}`；錯 `file_invalid`／`file_too_large`／`quota`（每人每天 60） |
| `POST /platform/svc/apv-file-get` | `{token, id}` | `{ok:true, data:{mime, b64}}`；看不到 → `forbidden` |

## jobs 專用全域函式（不進 Code.gs 分派表）
`apvFileAuthorize_(token)→{emp}`、`apvFileRegister_(emp, meta)→{id,path}`（登記成 state `putting`，此時不能綁、不能讀、不進備份）、`apvFileCommit_(id)`（jobs 把檔 rename 到位後呼叫：`putting`→`uploaded`，重複呼叫無害）、`apvFileAbort_(id)`（rename 失敗後呼叫：`putting`→`deleted`，只動 putting）、`apvFileCanRead_(token, id)→{ok,path,mime}`、
`apvFileSweepList_()（uploaded 超過 24 小時、putting 超過 1 小時）／apvFileSweepDone_(ids)`、`apvBackupList_(afterSeq)→[{seq,id,path,sha256,form_id,rev}]`、
`apvDigest_()→{count, title, text}`、`apvReconcile_()→{skipped}`。

## 個人代墊核決表與月底彙整清單（2026-12-14）
`apvAdvMonthlyList`／`Get`／`Decide`／`Resend`、`apvTodo.data.monthly`、`apvThresholdGet.data.adv`、`apvRoutePreview.data.matrix`、jobs 專用 `apvAdvMonthlyRun_(when)`：形狀見 `adv-matrix.md` 第 4、6 節（正本）。

## 核決權限修改紀錄（2026-12-24，只讀）
- `apvThresholdGet` 只在 role admin（`users.role` 恰好 `admin`；`*` 權限但角色不是 admin 不算）時多回兩欄；已開通同仁、`platform.staff` 等其他讀得到這支的人，回應**沒有**這兩個鍵（不是空陣列），鍵清單與值與改版前相同。`batchRead` 不收這支。
- `log`：讀 `apv_threshold_log`（每次 `apvThresholdSave` 成功附加一列，寫入不變），只看 `form_type` 為 `spend` 的列，依分頁列序最新在前、最多 20 筆：`{at, by, by_name, before, after}`。
  - `at`＝毫秒數字（有限數字，否則 0；`Infinity`、`1e999`、非數字字串、空白都是 0），`by`＝當時操作者（員編；沒有 staff 列的帳號是 user id），`by_name`＝姓名（查不到＝原編號、`system`＝系統），與 `apvTravelCfgGet.data.log` 相同。
  - `before`／`after`＝存檔前後整張表的快照：`[{seq, max, store_role, hq_role}]`（同 ThrRow；`seq`／`max` 非數字＝null，角色字串原樣、數字與布林轉成字串、其他給 ''，最長 40 字，多的欄拿掉）。解析失敗、不是陣列、有元素不是物件、超過 100 個元素 → 那一邊 `null`，不讓整支失敗。
  - 沒有版本號：紀錄列不記 ver，建表時的預設表也不在紀錄裡。
- `log_total`：`form_type` 為 `spend` 的總列數（含沒列在 `log` 的舊紀錄）。分頁不存在 → `log: []`、`log_total: 0`。
- 例：`log:[{at:1734660900000, by:'DZY940', by_name:'測試管', before:[{seq:1,max:5000,store_role:'head',hq_role:'head'},…], after:[…]}], log_total:1`

## 離職單承辦（2026-12-15）
- `apvHandle` result=done 對 personnel／leave：`leave:{last_day}`＝先走既有離職登記的全部檢查（權限、職級、不能登記自己、日期上下限、對象未停用），過了才寫離職（≤今天當場踢登入）再結案；對象取單上 subject，不收前端編號。失敗回 `{ok:false, error:'leave_failed', message, code}`（code 為既有離職登記錯誤碼：no_perm／self_leave／already_disabled／not_found／bad_input／last_day_past／last_day_far），單子仍 handling、名單不動。`leave:{skip:true}`＝只結案，note 必填，否則 `bad_request`。非離職單帶 `leave` → `bad_request`；不帶 `leave`＝舊行為。
- 事件 note：`已登記離職，最後上班日 YYYY-MM-DD[；承辦備註：…]`／`未登記離職：<原因>`。
- `apvGet` 對能承辦這張 handling 離職單的人多回 `data.leave_info:{last_day, disabled, block}`；其他人沒有這個欄位。

單位請款固定三關（2026-12-23，開關 `APV_UNITPAY_V2_ON`）：`Step.gate`、`Step.label`、`Step.vacant_skip`、`Route.unitpay`、`apvRoutePreview.data.unitpay`（可不帶 `amount`）、`apvThresholdGet.data.unitpay_v2_on`：形狀見 `spec.md` 第 18.2 節（正本）。

個人代墊費用歸屬單位（2026-12-28，開關 `APV_ADV_COST_UNIT_ON`）：`apvCostUnits`、`body.cost_unit`、`Form.cost_unit`、匯款清單列的 `sender_unit`／`cost_brand_name`、月底清單的 `cost_unit`／`by_unit`、`apvExport` 的 `cost_unit_name`（「品牌・單位」）：形狀見 `adv-cost-unit.md` 第 5、6 節（正本）。

個人代墊 `apvSubmit`：同一人＋同一個 `client_id` 但內容不同 → `{ok:false, error:'duplicate_mismatch', message, id}`，不寫入；`payload.sent_files`（選填）只供這個比對。規則見 `adv-cost-unit.md` 第 7 節。

單位請款比照個人代墊（2027-01-02）：`body.cost_unit`、`body.category_note`、`payload.batch`、`apvRoutePreview` 的 `cost_unit`、`apvCostUnits.data.unitpay`（能力旗標，含不可選的 `no_acct`）、錯誤 `bad_request`＋`reason:'unit_no_acct'`（歸屬單位沒有有效的單位會計）、`reason:'cost_unit_not_sent'`（原單歸別單位、再送沒帶）、送單與再送回應的 `charge_unit`（實際歸屬單位）：形狀見 `unitpay-cost-unit.md` 第 4 節（正本）。

單位請款、人事異動、差旅餐費同樣的情形，只有開關 `APV_DUP_CHECK_TYPES` 列到的單種才擋（多帶原單 `status`）；`payload.retry: true` 回原單時多回 `data.existing: true`，而且這次內容真的跟第 1 版比過相同時（含個人代墊）再多回 `data.compared: true`。規則見 `adv-cost-unit.md` 第 13 節。
