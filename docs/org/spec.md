# 規格：鼎兆元組織架構改版（spec）

- 日期：2026-10-14　狀態：已確認（Eason 2026-10-14：1A、2B、3B、4A；見第 10 節）
- 依據：requirements.md 第 3、7 節。程式行號以 2026-10-14 main（4d7270b）為準。

## 1. 架構總覽
不新增系統、不新增分頁。改動集中在平台後端 `apps-script/platform/Staff.gs`、`StaffClock.gs`、`Code.gs` 與前端 `org-fields.js`（兩份）、`modules/staff`、`modules/me`。
組織資料仍是 org 分頁（欄位 `kind,code,name,parent,ladder,rank,order,active`），**只改資料列與一個新的 ladder 值，不改欄位**。

## 2. 組織資料（org 分頁改成這樣）
| kind | code | name | parent | ladder | 變化 |
|---|---|---|---|---|---|
| brand | ck | 中央工廠 | | | 改名（原「央廚」） |
| unit | ck | 中央工廠（央廚） | ck | store | 改名；打卡、薪資代碼 CF 不動 |
| unit | mzt-hq | 墨竹亭品牌辦公室 | mzt | **office** | 改名＋改 ladder（代碼不變） |
| unit | mala-hq | 小辛辣品牌辦公室 | mala | **office** | 同上 |
| unit | yiwu-hq | 一悟燒肉品牌辦公室 | yiwu | **office** | **新增** |
| unit | mzt-wx／mzt-rg／mzt-mc | （原名） | mzt | store | active＝FALSE |
| dept | training | 訓練部 | dzy-hq | | 保留（第 10 個部門） |

- **代碼一律不改**（mzt-hq、mala-hq 沿用）→ 同仁資料、打卡對照、佈告欄對照都不用搬。
- 中央工廠＝單位 ck，不在 dzy-hq 底下另開「中央工廠」部門列（避免同一個部門出現在兩個地方）。組織圖上畫在總部底下、與其他 9 部門並列。
- 品牌辦公室 ladder＝`office`，**有自己的一套職稱**（Eason 3B），不選部門：

| kind | code | name | parent(ladder) | rank |
|---|---|---|---|---|
| title | os | 品牌專員 | office | 1 |
| title | osv | 品牌督導 | office | 2 |
| title | obd | 品牌總監 | office | 3 |

- 門市那套的「督導 sv」「品牌總監 bd」保留不動（已有人用就照用）；升級報告會列出「掛在門市、職稱是督導／品牌總監」的人，建議人資改派到品牌辦公室。

### 2.1 程式要認 `office`
- 職稱下拉與後端驗證本來就依 unit.ladder 篩職稱（org-fields.js:47-52、Staff.gs:209），office 職稱列存在後**自然生效，不用改**。
- `STF_UNIT_VIEW_MIN_RANK`（Staff.gs:33）加 `office: 2`（品牌督導以上算品牌辦公室主管，給單位通訊錄用）。
- 部門下拉只在 ladder＝hq 出現（org-fields.js:48），office 不出現，不用改。

## 3. 兼任部門
- staff 分頁尾端新增一欄 `extra_depts`（逗號分隔的部門代碼），照 `clkEnsureStaffExtra_` 的做法補在 hire_date、last_day 之後（StaffClock.gs:201-215）；**不改 STF_HEADERS**（改了會撞既有尾端欄）。
- 只有 `platform.staff`（人資）與 admin（BOSS）能寫：`staffEdit` 多收 `extra_depts`；驗證每個代碼是 dzy-hq 底下 active 的部門、不得等於主要部門、不得重複。
- 同仁「我的資料」唯讀顯示；認領畫面不出現。
- **不影響審核**（審核只看主要部門）。

## 4. 審核規則（Eason 2B：只有正上一層能審，再上面找人資）
新函式 `stfReviewScope_(reviewerRow, org)` 與 `stfCanReview_(scope, pendingRow, org)`。`stfManagerScope_` 保留給單位通訊錄與打卡端（只多認 office 門檻）。
被審的人看「送出的」單位／部門／職稱（p_unit、p_dept、p_title）。

| 被審的人 | 誰可以審（全部要 status active） |
|---|---|
| 門市同仁（三品牌各店） | 同單位職級≥店長；**該品牌辦公室**職級≥品牌督導 |
| 中央工廠（央廚）同仁 | 同單位職級≥店長（＝中央工廠主管） |
| 中央工廠主管（ck 職級≥店長） | 執行長以上 |
| 品牌辦公室同仁（任何職稱） | 營運部主管 |
| 總部部門同仁 | 同主要部門的部門主管 |
| 總部部門主管 | 執行長以上 |
| 執行長以上 | 只有人資 |
| 任何人 | 人資（platform.staff）、BOSS |

- 「營運部主管」＝單位 dzy-hq、主要部門 ops、職稱＝部門主管(hm)。「執行長以上」＝單位 dzy-hq、hq 職級≥執行長。
- **營運部主管、執行長不能審門市同仁**；部門主管不能審其他部門。
- 職級比審核者高→不能審：同一階梯才比較（例：區經理送出、店長審 → 擋，轉人資）。同級可以審。
- 不能審自己。
- 登入時「待審核」分頁（衍生權限 platform.review）：審核資格＝上表任一列的審核者身分（店長以上、品牌督導以上、營運部主管、部門主管、執行長以上），改用新規則判斷。

## 5. 停用門市與不合規資料
- org active＝FALSE 的單位：認領、改資料下拉不再出現（現有行為，Staff.gs:237）。
- 同仁名單：單位已停用的人，名字旁標「所屬門市已停用」；另加「需處理」篩選（含：單位停用、職稱不屬於該單位階梯）。
- 人資改資料時重選單位（現有行為，org-fields.js:43）。

## 6. 一次性升級（搬家）
新增 admin 專用 action `orgUpgrade2026`（只有 admin，人資也不行），**可重跑**：
1. 先把 org 分頁整份複製成 `org_bak_20261014`（已存在就不覆蓋）。
2. 照第 2 節改 org 列：改名、改 ladder、停用三店、補 yiwu-hq；已是目標值就跳過。
3. 補 staff 的 `extra_depts` 欄。
4. clock_stores 的 hq 列 unit_code 若恰好是 `dzy-hq,mzt-hq,mala-hq` → 補成 `dzy-hq,mzt-hq,mala-hq,yiwu-hq`（自訂過的不動）。
5. 補三個 office 職稱列（os／osv／obd）。
6. 回傳報告：改了哪幾列、需處理名單（單位停用的人；品牌辦公室裡職稱不屬於 office 的人；掛在門市、職稱是督導／品牌總監的人）——**只列，不自動改**。
- 回退：新增 `orgRollback2026`（admin）把 `org_bak_20261014` 整份蓋回；extra_depts 欄留著無害。
- 新安裝的預設值 `STF_DEFAULT_ORG`、`CLK_DEFAULT_STORES` 同步改成新樣子。

## 7. 下游
| 系統 | 處理 |
|---|---|
| 打卡（總部那套） | 第 6 節第 4 步補 yiwu-hq；其餘不動。打卡端 clkActor_ 只認 store 階梯，品牌辦公室主管在打卡端沒有店長權限＝與現在兩個品牌總部相同 |
| 電子佈告欄 | 不改：mzt-hq／mala-hq 代碼沒變，對照照舊；yiwu-hq 沒有對應組別＝與一悟各店相同（不動）。驗：跑佈告欄 `test/staffdzy.test.js` |
| 稽核／宿舍節點（Users.gs） | 不動 |
| Mac mini 同名 .gs | 照 dzy-admin 流程 `sync-gas.sh dzy-platform` |

## 8. 部署順序（Eason：做好就切）
1. 後端（mini 同步＋重啟）：新程式對舊資料完全相容。
2. 推前端：新前端對舊資料也相容。
3. BOSS 帳號執行 `orgUpgrade2026`（後台「同仁名單」加一顆只有 admin 看得到的按鈕）→ 看報告。
4. 驗：認領下拉、同仁名單、各角色待審核。出事→`orgRollback2026`＋revert。
（office 職稱是資料列，舊前端也能正確列出，順序顛倒也不會壞；仍照這個順序做。）

## 9. 測試
- 更新：`test/staff.mock.test.mjs`（部門 10 個、審核 A 段）、`test/staff-clock.mock.test.mjs`（總部四單位）、`test/staff-front.test.mjs`（兩份 org-fields 一致）。
- 新增：審核規則表每一列各一正一反＋職級高於審核者＋自己＋停用單位；升級可重跑（跑兩次結果一樣）、回退後與備份逐格相同。
- 全部 node 測試＋e2e 八支；真瀏覽器點一次（dzy-admin 規矩）。

## 10. Eason 2026-10-14 規格確認
1. A：中央工廠＝單位 ck 改名，不另開部門列。
2. **B：只有正上一層能審**（第 4 節已改）。
3. **B：品牌辦公室另一套職稱**（第 2 節已改）。
4. A：升級／回退只有 BOSS（admin）能按。

## 11. 設計審修正（GPT 2026-10-14，原文 design-review-gpt.md；以本節為準，前文衝突處以此覆蓋）
| # | 採納 | 修法 |
|---|---|---|
| 1 | 部分 | 待審列若已有「目前身分」（匯入時帶入的 unit／title），審核者必須同時夠格審「目前」與「送出」兩個身分，取嚴者。首次認領沒有目前身分＝只看送出的 |
| 2 | 是 | 跨階梯限制：品牌辦公室審門市同仁時，只能核准門市職稱 pt／ft／sm／am；送出門市 sv／bd → 只有人資 |
| 3 | 是 | 審核者本身的單位、職稱必須 active，且職稱屬於該單位階梯；否則沒有審核資格 |
| 4 | 是 | 「待審核」分頁出現條件＝有審核者資格 **或** platform.staff **或** admin（前後端一致） |
| 5 | 待 Eason | 見下方「升級預覽」：切換前先看會受影響的人（Q：要不要自動對應職稱） |
| 6 | 是 | 升級／回退包在既有寫入鎖；org 列以 (kind, code) upsert，不會重複新增；每一步寫完驗後置條件，重跑從頭比對、已是目標值就跳過 |
| 7 | 是 | 升級同時備份 org 整份＋clock_stores 整份；回退兩份都還原；回退報告列出「切換後被改成新單位／新職稱、回退後會變孤兒」的人 |
| 8 | 是 | 備份分頁名帶時間：`org_bak_YYYYMMDDHHmm`、`clk_bak_YYYYMMDDHHmm`；Script Properties `ORG_UPGRADE_STATE`＝{backup 名、升級後 org 雜湊}。回退前比對雜湊，切換後 org 有人改過 → 拒絕整表覆蓋並列出差異 |
| 9 | 是 | 新增列完整八欄見下表 |
| 10 | 是 | clock_stores hq 列 unit_code 拆成集合，沒有 yiwu-hq 就加（保留自訂值與順序）；佈告欄 yiwu-hq＝不對應任何組別（與一悟各店相同，明文）；未知 ladder 一律當無主管權限 |
| 11 | 是 | extra_depts 只在後端以目前身分判斷 platform.staff；沒帶＝保留；只寫該格不整列覆寫；主要部門有任何變動（核准、後台改）時自動從兼任裡移除新的主要部門 |
| 12 | 是 | extra_depts 允許特別代碼 `ck`（顯示「中央工廠」），代表兼任中央工廠；不新增部門列 |

### 11.1 新增 org 列完整八欄（kind, code, name, parent, ladder, rank, order, active）
```
['unit','yiwu-hq','一悟燒肉品牌辦公室','yiwu','office','',3,'TRUE']
['title','os','品牌專員','office','',1,1,'TRUE']
['title','osv','品牌督導','office','',2,2,'TRUE']
['title','obd','品牌總監','office','',3,3,'TRUE']
```
（職稱列的 parent＝ladder 名，與既有 title 列 `['title','pt','計時同仁','store','',1,1,'TRUE']` 同格式）
改動列：`['brand','ck','中央工廠',…]`、`['unit','ck','中央工廠（央廚）','ck','store',…]`、`['unit','mzt-hq','墨竹亭品牌辦公室','mzt','office',…]`、`['unit','mala-hq','小辛辣品牌辦公室','mala','office',…]`、`mzt-wx／mzt-rg／mzt-mc` active＝`FALSE`；其他欄維持原值。

### 11.2 升級預覽
`orgUpgrade2026` 加參數 `dryrun:true`：不寫任何東西，回傳同一份報告（會改哪些列、todo 名單）。BOSS 按「切換組織」時先顯示預覽，再按一次「確定切換」才寫入。

## 12. Eason 2026-10-14 職稱定案（覆蓋第 2 節 office 職稱、第 4 節與第 11 節第 2、5 條）
- **營運部（品牌辦公室＋各門市）共用一套職稱，由低到高：計時同仁 pt(1)、正職同仁 ft(2)、店長 sm(3)、區經理 am(4)、區督導 sv(5)、品牌總監 bd(6)。**
- 職稱列 sv 改名「區督導」。**不新增 os／osv／obd**（11.1 的三個 title 列作廢）。
- 品牌辦公室 ladder 仍是 `office`（審核規則要分辨），但**職稱階梯＝store**：程式加 `stfTitleLadder_(unit)`（office→store、空白→store），前端 org-fields.js 兩份同步（`titleLadder(unit)`）、後端 Staff.gs:209 改用它。
- `STF_UNIT_VIEW_MIN_RANK.office＝5`（區督導以上算品牌辦公室主管）。
- 審核表修正：門市同仁 → 同店 rank≥3，或該品牌辦公室 rank≥5；同階梯所以「職級比審核者高→擋」直接適用（區督導不能核准品牌總監），第 11 節第 2 條的跨階梯限制取消。
- 升級對應（設計審第 5 條，照推薦 A）：品牌辦公室（mzt-hq／mala-hq）同仁職稱是 hq 階梯的，自動對應 hs 部門同仁→ft 正職同仁、hm 部門主管→sv 區督導；其他 hq 職稱（ceo／gm／chair）不動、列入 todo。預覽要逐人列出「從→到」。回退時一併還原這些人的 title（升級前備份 staff 受影響列的 emp_no＋title）。

## 13. Eason 2026-10-14 職稱最終定案（覆蓋第 12 節與前文所有職稱相關內容）
**門市（三品牌各店＋中央工廠 ck）職稱 ladder＝store，只剩三級：**
| code | name | rank | active |
|---|---|---|---|
| pt | 計時同仁 | 1 | TRUE |
| ft | 正職同仁 | 2 | TRUE |
| sm | 店長 | 3 | TRUE |
| am／sv／bd | 區經理／督導／品牌總監 | 4／5／6 | **FALSE**（停用不刪，舊資料照顯示） |

**品牌辦公室（mzt-hq／mala-hq／yiwu-hq，ladder＝office）自己一套四級，title 列 parent＝office：**
```
['title','ofs','行政同仁','office','',1,1,'TRUE']
['title','oam','區經理','office','',2,2,'TRUE']
['title','osv','區督導','office','',3,3,'TRUE']
['title','odir','總監','office','',4,4,'TRUE']
```
- 第 12 節的 stfTitleLadder_（office→store 對應）**取消**：office 職稱是資料列，既有「依 unit.ladder 篩職稱」邏輯原生適用；org-fields.js 不用改。
- `STF_UNIT_VIEW_MIN_RANK.office＝2`（區經理以上算品牌辦公室主管）。

**審核（Eason 2B：只有正上一層）最終表：**
| 被審的人 | 誰可以審 |
|---|---|
| 門市計時／正職同仁 | 同店店長 |
| 門市店長 | 該品牌辦公室區經理以上（oam／osv／odir） |
| 中央工廠計時／正職 | 中央工廠店長（ck 的 sm） |
| 中央工廠店長 | 執行長以上 |
| 品牌辦公室任何人 | 營運部主管 |
| 總部部門同仁 | 同主要部門的部門主管 |
| 總部部門主管 | 執行長以上 |
| 執行長以上 | 只有人資 |
| 任何人 | 人資、BOSS |
- 不同階梯不比職級（上表已經保證審核者在上一層）；同階梯職級比審核者高→擋。
- 送出的職稱是停用職稱（am／sv／bd）→ 驗證就擋，不會進待審。

**升級對應：**
- 品牌辦公室同仁原 hq 職稱：hs 部門同仁→ofs 行政同仁、hm 部門主管→osv 區督導；ceo／gm／chair 不動、列 todo。
- 門市同仁職稱是 am／sv／bd → **不自動搬**，列 todo（flag `title_ladder`），預覽逐人列出，由人資改派到品牌辦公室。
- flags 只剩 `unit_inactive`、`title_ladder`（職稱停用或不屬於單位階梯）；`store_sv_bd` 取消。

## 14. 追加：管理部（Eason 2026-10-15，mgmt-confirm.html 三題全照推薦）
- 新增部門列：`['dept','mgmt','管理部','dzy-hq','','',10,'TRUE']`。總部部門＝人資、工程、加盟招商、資訊、行銷、財務、採購、營運、訓練、管理（10 個 dept 列）＋中央工廠（單位 ck）。升級（orgUpgrade2026）的目標列也要補這一列（照 G5 完整八欄 upsert）。
- 執行長、總經理、董事長（ceo／gm／chair）應掛「鼎兆元總部 dzy-hq／管理部 mgmt」。管理部其他人用「部門同仁 hs」。
- **審核（1A、2A）：**
  | 被審的人 | 誰可以審 |
  |---|---|
  | 管理部的部門同仁（hs） | 執行長以上（不設部門主管） |
  | 執行長以上 | 只有人資（不變） |
  - 管理部**不產生**部門主管審核資格：dzy-hq＋主要部門 mgmt＋職稱 hm 的人，不得審管理部同仁（也不得審其他部門）。
  - 其他部門的部門主管→執行長以上（不變）。
- **掛錯地方的執行長以上（3A）**：職稱是 ceo／gm／chair，但單位不是 dzy-hq 或主要部門不是 mgmt → 名單 flags 加 `exec_misplaced`、升級預覽 todo 列出（flag `exec_misplaced`），**不自動搬**；畫面標「建議改到鼎兆元總部／管理部」。若同時符合 title_ladder（例：掛品牌辦公室），兩個 flag 都列。
- **管理部不設部門主管（追加）：** 單位 dzy-hq＋主要部門 mgmt＋職稱 hm（含送出待審的 p_*）→ flags 加 `title_ladder`（職稱需重選），升級預覽 todo 也列；org 裡沒有啟用的 mgmt 部門列時（切換組織之前）不產生 `exec_misplaced`，也不產生此 `title_ladder`，切換後才出現。

## 15. 職稱調整（Eason 2026-10-20；覆蓋第 13 節的門市／品牌辦公室職稱與審核表、第 4 節中央工廠列）
**職稱**
| code | name | ladder | rank | 適用單位 | 變化 |
|---|---|---|---|---|---|
| am | 區經理 | store | 4 | 門市（不含中央工廠） | **重新啟用**（從品牌辦公室移回門市） |
| oam | 區經理 | office | 2 | — | **停用**（不刪；目前沒人用，有人用就出「職稱需重選」） |
| fm | 廠長 | store | 3 | **只有中央工廠** | 新增，＝店長同等 |
| rdd | 研發總監 | store | 4 | **只有中央工廠** | 新增，廠長之上 |
- 中央工廠只能選 pt／ft／fm／rdd（不能選店長、區經理）；廠長、研發總監只能在中央工廠。
- 機制：`Staff.gs STF_UNIT_TITLES = { ck: ['pt','ft','fm','rdd'] }`、`STF_TITLE_UNITS = { fm: ['ck'], rdd: ['ck'] }`，判斷一律走 `stfTitleFitsUnit_`／`stfTitleUnitOk_`（驗證、名單旗標、審核、主管範圍、考勤、`permCompute_` 共用）；前端由 orgOptions 的 `unit_titles`／`title_units` 過濾（`org-fields.js titlesForUnit`，兩份同步；店長新增同仁的職稱下拉也用它）。
- **生效條件**：某單位清單裡的專屬職稱（fm／rdd）在 org 裡存在且啟用，限定才生效。後端先上線、還沒跑 orgUpgrade202610 前，中央工廠店長照舊有效。

**審核（只往上一層；同階梯職級要更高）**
| 被審的人 | 誰可以審 |
|---|---|
| 門市計時／正職 | 同店店長、同店區經理 |
| 門市店長 | 該品牌辦公室（osv／odir）**或同店區經理** |
| 門市區經理 | 該品牌辦公室（osv／odir） |
| 中央工廠計時／正職 | 中央工廠廠長、研發總監 |
| 中央工廠廠長 | 研發總監 **或** 執行長以上 |
| 中央工廠研發總監 | 執行長以上 |
（其他列同第 13、14 節。實作：`stfReviewNeed_` 回 `alt` 備選種類，`stfScopeMeets_` 任一符合即可。）

**表單簽核（請購請款）**：單位主管 head＝店長 sm／廠長 fm（`STF_STORE_HEAD_TITLES`），**區經理不進請購請款**；brand_dir＝品牌辦公室總監，中央工廠＝研發總監（`ApprovalRoute.gs APV_UNIT_DIR_TITLE`）。中央工廠預設門檻＝廠長 0–5,000 → 研發總監 5,001–10,000 → 總經理／董事長照門檻。人事單「直屬主管」照上面審核表。

**考勤（出勤核定，StoreOps.gs）**：~~區經理、廠長、研發總監＝店長同等（核同店計時正職與自己）；研發總監另可核廠長~~ → **2026-10-21 改由第 15.1 節取代**。區經理、廠長、研發總監仍要打卡、有考勤管理選單、是營運系統管理單位（units_managed）。

**權限預設**：am／fm／rdd 與店長同一套（audit.read.own、store.void；PERM_DEFAULT_RULES 第 21–26 條）。研發總監沒有另外加碼（spec 沒提，照店長）。

**正式環境切換**：admin 專用 `orgUpgrade202610`（`dryrun:true` 預覽）／`orgRollback202610`，同仁名單「職稱調整（10/20）」「退回職稱調整」兩顆鈕。
- 升級：am 啟用、oam 停用、補 fm／rdd 列；中央工廠的店長 title→fm、送出待審的 p_title（送出單位或目前單位是 ck）→fm；perm_map 把店長 sm 的**現行** active 規則複製給 am／fm／rdd（同一條已有就不補）；只寫那幾格，單位不變（不觸發調店、不寫打卡）。
- 備份：`org_bak2610_*`（org 整份）、`stf_bak2610_*`（emp_no／欄位／原值／新值）、快照 `org_upg2610_*`；狀態在 Script Property `ORG_UPGRADE_202610_STATE`（含補的規則編號）。
- 退回：org 切換後被改過、或受影響同仁那一格被改過 → 拒絕並列差異，什麼都不改；否則 org 蓋回、職稱還原、補的規則 active＝FALSE；切換後才設成 am／fm／rdd 的人列孤兒（只列不改）。
- 這次沒退回前 `orgRollback2026` 拒絕；`orgUpgrade2026` 重跑不會把 am／oam 改回去。

### 15.1 考勤誰核誰分兩張表（Eason 2026-10-21；覆蓋上面「考勤」段與 approver spec §12 表格）
營運系統「出勤核定」的**核定工時**與**申請審核（加班單／請假單／忘刷單）**分開算。實作 `StoreOps.gs attNeedOf_(target, org, mode)`／`attApproverOf_(approver, target, org, mode)`／`storeAttTargets_(…, mode)`，mode＝`'hours'`（省略＝hours）或 `'req'`；可調的對象都是檔頭常數（`STORE_HOURS_UNIT_HEAD_TITLES`、`STORE_REQ_*`、`STORE_EXEC_TITLES`）。

| 被核的人 | 核定工時（att.people） | 申請（att.req_people） |
|---|---|---|
| 門市計時／正職 | 同店店長 | 同店店長 |
| 門市店長 | 同店店長（含**自己**） | 同店區經理、或該品牌辦公室區督導 osv（**不能自己核**） |
| 門市區經理 | 同店店長 | 該品牌辦公室區督導或總監（預設，`STORE_REQ_AM_OFFICE_TITLES`） |
| 中央工廠計時／正職 | 廠長 | 廠長 |
| 中央工廠廠長 | 廠長（含**自己**） | 研發總監（不能自己核） |
| 中央工廠研發總監 | 廠長 | 執行長／總經理／董事長（預設，`STORE_REQ_RDD_HQ_TITLES`） |
| 品牌辦公室行政／區督導 | 同辦公室總監 | 同左 |
| 總部部門同仁 | 同部門主管 | 同左 |
| 管理部同仁 | 執行長以上 | 同左 |
- 區經理、研發總監**不再核工時**；同店有兩位店長時，工時互相都能核（照「所有打卡的人由店長核」字面），申請互相不能核。
- 人資主管、admin：兩張表都是全部要考勤的人、不含自己；工時的例外照舊（本人是店長／廠長才含自己），申請一律不含自己。att.extra：兩張表都是本單位要考勤的人、不含自己。
- 區督導 osv 加進考勤管理選單（`STORE_ATT_GATE_TITLES`），區經理、研發總監保留。
- 契約 `dzy-store-contract-v2.json` 的 ident 加 `att.req_people`（與 people 同形狀、同排序）；營運系統收到沒有 req_people 的舊 ident 時申請審核沿用 people，所以部署順序不會壞（先管理系統後營運系統）。

#### 15.1a 有待辦卻沒人核得到的三個補洞（Eason 2026-11-19；考勤驗收 11-10 不符 2、5、6）
- **離職 7 天內**：停用（離職）的同仁，台北今天減離職日 ≤ 7 天（離職日＝staff last_day，沒有就用 staff_log 最近一次 disable 那天），照原本會核他工時的人（打卡店店長／廠長、人資主管、admin、att.extra…）列進**工時名單**，那一筆多 `last_day`；名冊已停用的打卡帳號也列（最後打卡在離職日前 62 天內）。申請名單、只看名單不列。營運系統後端只准核到離職日（含）。實作 `StoreOps.gs storeLeftCut_／storeLeftDay_／storeLeftFill_`，只有 `storeAttLists_`（ident）給 leftCut，其他呼叫端（缺核定人提醒、打卡保護名單）照舊不列停用的人。
- **停用優先（2026-11-20 Eason「要改」）**：停用、但 last_day 在未來的人，離職日改用 min(last_day, 最近一次 disable 那天)（同沒有 last_day 的人），從停用那天算 7 天、只准核到停用那天；找不到停用紀錄＝不列。改前會照列到「未來的離職日」後 7 天、`last_day` 是未來的日子（工時名單有、申請／只看／營運系統排班核准沒有，名單不一致）。在職（沒停用）、last_day 在未來的人不受影響。
- **被設離職的帳號照列（2026-11-20 Eason「要改」）**：人在職（沒停用），某個 confirmed 打卡帳號名冊停用（roster_active=FALSE：店端「同仁異動→設為離職」，或管理系統復職沒勾那家），帳號列 updated_at 或最後打卡在台北今天往前 62 天內（`STORE_OFF_SHOW_DAYS`）→ 原本核他工時的人**工時名單**照列這個帳號（不帶 `last_day`），申請、只看名單不列；營運系統同仁異動才找得到、能按「恢復在職」。改前每晚 00:10 名冊同步寫成 FALSE 後整個帳號從名單消失（過夜就找不到）。被店端移除的首次支援（state=rejected）照舊不列。本人 self／own_clocks、缺核定人提醒、打卡保護名單照舊。
- **推算不出單位的人（orphan）**：單位／職稱空白或停用、又推算不出主店的同仁，一律進**人資主管與 admin** 的工時＋申請名單（主店單位或這個打卡帳號的店在試點才列）；取代 2026-11-15 C1-1 只補「有單位沒職稱」。其他人不因此多看到。
- **月初列上個月**：每月 1～5 號（台北），打卡端 `mgr_pending_approvals` 帶 `ym`＝上個月（Requests.gs，Code.gs 不動）、營運系統併進待核定清單與首頁；首頁文字「11 月還有 N 天沒核定」（`modules/attendance/alerts.js`，營運系統 att-alerts 回 `{kind:'approve', prev:true, ym}`）。

#### 15.1b 離職超過 7 天的已核定紀錄「只能看」（Eason 2026-11-22 裁示）
- 原話：「核定過的人紀錄都要顯示在當天，跟有沒有離職應該不影響」。四題全照推薦（只顯示離職日〔含〕以前真的有核定的日子；申請單彙整、手機「已處理」也留；照今天的組織；新畫面文字照預覽）、**不設期限**。15.1a 的 7 天規則與天數（`STORE_LEFT_GRACE_DAYS=7`）、62 天回溯、所有寫入檢查一律不變。設計 `~/加盟名單平台/_brain_out/left-approved-view/design.md`。
- **平台**：ident 的 `att` 最後多一欄 `past_people`（形狀同 `people`、每筆一定帶 `last_day`）＝停用、離職日早於 `storeLeftCut_()`（第 8 天起）的人，由照今天的組織**本來會核他工時**的人拿到（同 `people` 的 apprH：打卡店店長／廠長／兼任店長、人資主管、admin、att.extra；本人的兼任部門主管也算），考勤作廢 att.void 持有人照 `void_hours` 的算法（扣人資主管本人）也拿到。申請名單、只看名單（督導、總監、原單位主管看支援帳號）、別店店長不給。離職日同 15.1a（last_day ≤ 台北今天；沒有或在未來＝最近一次停用紀錄那天；都沒有＝不列），差別只在不用 updated_at 省讀紀錄。打卡帳號也同 15.1a：只認 confirmed 的對照；名冊已停用（roster_active=FALSE）的帳號，最後打卡要在離職日前 62 天內（`STORE_LEFT_PUNCH_BACK_DAYS`；最後打卡日 ≥ 離職日減 62 天，或沒有打卡紀錄）才列（`StoreOps.gs storeAttAccounts_`，同 7 天名單那一行）。`people`／`req_people`／`view_people`／`void_hours`／`void_req` 一筆都不因此改變；同一個 clock|emp_id 已在 `people`／`void_hours` 就不列進 `past_people`。實作 `StoreOps.gs storeAttPastOn_／storeLeftPastFill_／storeAttPastRows_`、`storeAttLists_` 的 `opt.pastOnly`；原本的 people 物件不改（複本才帶 `past_left`），其他呼叫端（缺核定人提醒、打卡保護名單）照舊不列停用的人。
- **開關（放寬性）**：Script Property `ATT_PAST_ON`（mini＝`apps/dzy-platform/.env` 的 `GAS_PROP_ATT_PAST_ON`）**恰好是字串 `'1'`** 才開；沒設、空白、`on`、`true`、全形１、前後帶空白一律當關。關著時 ident 沒有 `past_people` 這一欄，整份跟改前逐位元組相同。退回＝開關改掉或刪掉＋重啟 dzy-platform。
- **打卡帳號停用很久也列（Eason 2026-11-23 裁示「打卡帳號停用超過二個月的人在系統也要顯示，同仁端在 LINE 上面不顯示」；交叉審查擋項 1 的答案）**：名冊停用的帳號界線是「最後打卡在**離職日**前 62 天內」，不是在職者被店端設離職用的「台北今天往前 62 天」（`STORE_OFF_SHOW_DAYS`），所以比「假設他還在職」看得寬——刻意的。只在主管端（管理系統／營運系統考勤）出現，LINE 同仁端（打卡頁、LINE 出勤班表、LINE 申請）不讀 ident，看不到。測試 `test/att-past-1122.mock.test.mjs` 7b。
- **方案 A：還沒核定的日子核到完（Eason 2026-11-23「可以，核到完」）**：`past_people` 每筆另帶選填 `can_approve: true`＝照今天的組織本來就核他工時的人（apprH）；考勤作廢（人資考勤代理）持有人那份原本不帶（只能看），**2026-12-30 主管「離職前的可核可審」起也帶**，同時 `left_req` 也給他（照人資主管的申請名單、扣人資主管本人）。營運系統只准 can_approve 的人核定（`mgr_approve`／`mgr_approve_check`）離職日（含）以前、**那天還沒核定**的日子（送出前向打卡讀那天，已核定＝擋），核完那天就只能看；其他寫入一律擋。離職後第 1～7 天照 15.1a 不變（「隔天起已核定的只能看」要改畫面文字，另案）。
- **營運系統**：只在 `mgr_day`、`mgr_req_day`、`mgr_req_month` 放行 date ≤ `last_day` 的已核定／已核准資料並標只能看；寫入只有上一條的核定那一種（`pastApprove` 獨立一份，不併進任何寫入名單），也不拿它增加可進入的店。上限：原始陣列超過 12000 筆整份不用、去重後最多 3000 筆、欄位長度上限（營運系統 `server/dzy.js`）。契約 `rules.att_past`、範例 `responses.ident_past`。上線順序：營運系統先上 → 平台上（開關關）→ 開開關。測試 `test/att-past-1122.mock.test.mjs`。
- **離職隔天起（Eason 2026-11-23「從離職日的隔天起算，不是 7 天」；第 6 題「離職多久都可核未核定日」）**：平台送出的資料不變（第 1～7 天仍在 `people` 帶 `last_day`）；營運系統在開關開著（ident 帶 `past_people` 陣列）時，把 `people`／`void_hours` 裡離職日早於台北今天的帳號也照本節規則處理（已核定只能看、`people` 那份核到完；`void_hours` 那份原本只能看，2026-12-30 起同樣核到完）。離職超過 62 天的打卡帳號照樣可核未核定日（`option-yi-platform.patch` 作廢）。被擋訊息與畫面提示新文字待 Eason 核可（先沿用第 4 題那句）。

## 16. 名稱調整（Eason 2026-10-23，對照總部組織圖；只改顯示名稱，覆蓋前文所有名稱字樣）

只動名稱，**代碼、職級、階梯、審核、權限、核決一律不變**。
- 部門 `franchise`：加盟招商部 → **加盟部**。
- 職稱 `hm`：部門主管 → **總監**（總部職稱；品牌辦公室 `odir` 本來就叫總監，兩者靠單位／階梯區分）。
- 職稱 `rdd`：研發總監 → **廚藝總監**（中央工廠專用，仍在廠長之上）。
- 品牌 `ck`：中央工廠 → **研發部**（Eason 2026-10-23 追加；**單位 `ck` 名稱「中央工廠（央廚）」不變**；兼任清單的特別代碼 ck 固定顯示「中央工廠」，不跟品牌名）。種子沿用舊名，由名稱調整改。
- 系統角色 `manager`（人員管理的角色，roles 分頁 name_zh）：部門主管 → **總監**（Eason 2026-10-24 追加；導覽列 ROLE_ZH、Setup 種子同步改）。正式環境沒有這個角色就略過、不擋其他名稱。
- 中央工廠**就是研發部**：組織不動（單位 `ck` 不變、不新增部門列）。左側選單新增部門 `rd`（研發部門，排在工程部門之後，目前沒有模組，顯示「尚無功能」）；對照＝**選單 `rd` ↔ 組織單位 `ck`**，廚藝總監＝研發部總監。選單另把加盟招商改叫**加盟部門**（共 11 個部門）。
- 營運部＋三個品牌辦公室、管理部、部門同仁、區經理（留在門市）、ceo／gm／chair 都不變。
- **正式切換**：一次性 `orgRename202610`（`dryrun:true` 預覽）／`orgRenameRollback202610`，同仁名單「名稱調整（10/23）」「退回名稱調整」按鈕（admin）。只寫 org 三列的「名稱」那一格；每列現在＝舊名才改、已是新名就略過、其他一律整批拒絕並列出；退回同理（只還原還是新名的格子，被改成別的就拒絕）。**不另建備份**（新舊名就是常數），寫 `staff_log`（`org_rename_2610`／`org_rename_2610_rollback`）。
- 種子（`STF_DEFAULT_ORG`）與 10/20 升級常數（補 rdd 列）改用新名；所以名稱調整可在 10/20 升級之前或之後跑，冪等。
- ⚠ 退回順序：名稱調整後，`orgRollback202610`（退回 10/20 職稱調整）會因組織表已不同而拒絕（列出差異），要先「退回名稱調整」。
- 使用者看得到的字樣（簽核關卡標籤「品牌總監／廚藝總監」、權限設定「人資部・總監」、訊息「總部為總監」等）同步改；系統角色 `manager` 的中文名「部門主管」是另一回事（roles 分頁），不在此次範圍。
- 部署：後端（mini）先、前端後；前端先上時按鈕會呼叫不存在的 action 而報錯但無害。

## 17. 新增品牌發展部（Eason 2026-10-23）
鼎兆元總部（單位 `dzy-hq`）新增部門 **品牌發展部**，代碼 `branddev`、父層 `dzy-hq`、順序＝現有部門最大值＋1（目前接在管理部之後＝11）、啟用。**跟一般總部部門完全一樣、沒有特例**：部門同仁 hs 由該部門總監 hm 審，總監由執行長以上審；考勤、表單簽核、權限規則照既有部門規則（權限規則本來就以部門代碼為資料，不用改程式）。
- 左側選單 `platform/config.js DEPARTMENTS` 加 `{ id: 'branddev', name: '品牌發展' }`（四字），排在行銷部門之後、資訊部門之前，共 12 個部門；目前沒有模組，顯示「尚無功能」。選單 `branddev` ↔ 組織部門 `branddev`。
- **正式切換**：一次性 `orgAddBranddev202610`（`dryrun:true` 預覽）／`orgAddBranddevRollback202610`，同仁名單「新增品牌發展部（10/23）」「退回品牌發展部」按鈕（admin）；`Staff.gs` 第 13 節。
  - 新增：org 沒有 `branddev` 列→附加一列；已有同名同父層且啟用→略過（冪等）；已有同名同父層但停用（退回造成）→重新啟用同一列；名稱或父層不同→整批拒絕並列出，什麼都不改。
  - 退回：把該列設為停用（不刪列，只寫啟用那一格）。只有「沒有任何同仁」才行：主要部門、送出待審部門 p_dept、兼任 extra_depts 任一含 `branddev` 就拒絕，只列 emp_no（不列姓名）；沒有該列或已停用→略過。
  - 寫 `staff_log`（`org_add_branddev_2610`／`org_add_branddev_2610_rollback`）；不另建備份。
- 種子（`STF_DEFAULT_ORG`）也有這一列，所以新環境直接有、apply 略過；舊環境由 apply 補。
- 部署：後端（mini）先、前端後，再在同仁名單按「新增品牌發展部（10/23）」；前端先上時按鈕呼叫不存在的 action 而報錯但無害。mini 端 `dzy-minikit` 的 `test/runner/dzy-platform.test.js` 部門數斷言同步由 10 改 11（sync-gas 之後）。

## 18. 區域（督導負責區，2026-10-25 起草）
另見 `docs/regions/spec.md`（新分頁 regions、通訊錄「我的區域」、審核與稽核限區、REGIONS_ON 開關）。

## 19. 重新啟用墨竹亭台中美村（Eason 2026-10-29）

墨竹亭台中美村要開始用管理系統。`mzt-mc`「台中美村」在第 2 節改版時停用（停用不刪），這次只把啟用那一格改回 TRUE，名稱、品牌、順序都不動。

- 一次性 action `orgEnableMztMc202610`（`dryrun:true` 預覽，試跑模式放行）／`orgEnableMztMcRollback202610`，只有 role admin；同仁名單 `?orgtools=1` 下的「啟用墨竹亭台中美村（10/29）」「退回墨竹亭台中美村」。
- apply：停用→啟用；已啟用→略過；沒有列→新增（order＝墨竹亭現有單位最大值＋1）；名稱／品牌／階梯不符→整批拒絕。
- rollback：只有「沒有非停用同仁的 unit 或 p_unit 是 mzt-mc」才停用，否則只列 emp_no。
- staff_log：`org_enable_mztmc_2610`／`org_enable_mztmc_2610_rollback`。
- **不在這次範圍**（要用到才各自處理）：打卡（clock_stores 沒有這家店，考勤、同仁同步、LINE 重設密碼都接不上）、稽核門市清單（盤點抽查 → 門市管理）、區域劃分、人員管理系統帳號節點 `USR_VALID_NODES`、薪酬門市代碼、營運系統門市。
- 種子 `STF_DEFAULT_ORG` 刻意維持 FALSE（第 2 節切換與既有測試依賴它）。

## 20. 品牌辦公室改由總監審、停用營運部（Eason 2026-10-29；覆蓋第 13 節「品牌辦公室 → 營運部主管」）

- 起因：墨竹亭品牌總監看不到區督導的認領；同仁又常把自己誤選成「總部・營運部」。營運部實際上只有墨竹亭、小辛辣（、一悟）三個品牌辦公室。
- 審核（`Staff.gs stfReviewNeed_`，認領、人事異動第一關直屬主管、績效評核主管範圍同一套）：
  - 品牌辦公室行政同仁／區督導／區經理 → **同辦公室總監**（kind `office_head`，`STF_OFFICE_HEAD_TITLES = ['odir']`）。
  - 品牌辦公室總監 → **執行長以上**（kind `exec`，比照總部部門總監）。
  - 營運部主管（kind `ops`）不再審任何人；辦公室沒有總監時（例：一悟）只剩人資。
- 停用營運部：一次性 `orgDisableOps202610`（dryrun 預覽）／`orgDisableOpsRollback202610`，同仁名單 `?orgtools=1`「停用營運部（10/29）」「退回停用營運部」；只寫 org 那一格啟用；dept／p_dept／兼任部門有非停用同仁 → 拒絕只列 emp_no。停用後認領的部門下拉不再出現營運部；營運部的預設權限規則（Perms.gs audit.read、Inspect.gs insp-*）沒人掛就不生效，不刪。
- 考勤（StoreOps.gs）本來就是同辦公室總監，不受影響。
- 測試：`test/org-upgrade.mock.test.mjs` T3、第 20 節；`test/org-front.test.mjs` 20。

## 21. 兼任部門可選總監／部門同仁，權限等同主要部門（Eason 2026-11-02）
- Eason：「兼任要可以選部門總監還是部門同仁。有兼任的該部門權限等同於主要部門的權限。」起因：某位同仁兼任財務部，卻核不到財務同仁的工時與假單（考勤只看主要部門）。
- **存法**：staff 第 27 欄 `extra_depts` 改存 `部門:職稱`（例 `fin:hm,it:hs,ck`）；職稱只有總監 `hm`／部門同仁 `hs`；中央工廠 `ck` 不分。前端送 `[{dept, title}]`；舊格式只有代碼＝**照主要職稱**（主要是總監→總監，其他→部門同仁；管理部一律同仁）——Eason 選「照他主要職稱」。存檔當下定下職稱，之後主要職稱再變，兼任職稱不跟著變。
- **讀法**：`Staff.gs stfExtraRoles_／stfExtraCodes_／stfExtraHeadDepts_`（只有這三支解析格子）。名單、我的資料多回 `extra_titles`，畫面顯示「兼任：財務部（總監）」。
- **兼任總監等同該部門總監**：考勤核定工時與申請（StoreOps attApproverOf_ dept、考勤選單 storeAttGate_、總部班別 storeSchedDirector_）、認領審核／人事異動直屬主管／績效評核範圍（stfReviewScope_ extraHeads＋stfScopeExtraMeets_，職級比照總監）、請購請款第一關 head（ApprovalRoute，職級比照總監）。
- **功能權限**（權限設定的規則）：每個兼任部門算一個身分＝總部階梯＋該部門＋選的職稱（permCompute_ idents；權限設定人數 permAcCounts_ 同算法）；只因兼任拿到的來源標 `via:'extra'`。門市／辦公室同仁兼任總部部門也一樣拿到那個部門的權限。
- **被核的一方不變**（Eason 選「只看主要部門」）：兼任者本人的工時、假單、認領、人事異動仍由主要部門的主管核。
- 刻意沒做：單位通訊錄（stfManagerScope_）、打卡端主管鑰匙。
- 測試：att-hr-acting 第 10 節、org-upgrade T2／R2、org-front T5／#4、dd it_backend oracle、e2e t10。
