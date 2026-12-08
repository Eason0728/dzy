# 匯款清單「薪資」分頁（做法 C）進度

跨三個 repo 的同一件事（分支都叫 `feat/remit-salary-tab`）：
- mala-clock-in：薪資後端純讀 action（payroll_net_list／payroll_bank_get／payroll_bank_reveal）、主檔匯款帳戶欄（bank_json）＋修改 action（payroll_bank_set，留紀錄）、薪資頁員工設定的帳戶編輯
- dzy：代轉白名單、匯款清單「薪資」分頁、已匯款標記（新檔 RemitSalary.gs，不碰 Approvals.gs）
- dzy-minikit：平台副本（gas/RemitSalary.gs、Auth.gs、Code.gs）、app.json、SOURCE.sha256

硬規則：不推損益（不經 apv_remit_extra、apv_pnl）；Payroll.gs 金額邏輯不動；不合併、不部署。

## 定案 10 題（主管 2026-12-09「照推薦開工」）
1 只在鎖月（run 全部 final）後出現　2 platform.remit＋該店 payroll.store@X 都要（財務部／admin 的「全部門市」算有）
3 一人一筆　4 帳戶存薪資主檔、沿用門市權限、每次修改留紀錄　5 沒帳號照列、可標記
6 計時／正職／離職當月都列，實付 0 不列，負數列出標紅不可標記　7 兩店分兩筆
8 標記存當下金額，之後不同紅字「金額已變動」　9 不做網銀檔　10 薪資單上的獎金都已含在實付（補充：只有沒列進薪資單、另外發的不放）

## 進度
- [x] 薪資後端（mala-clock-in PR #324）
- [x] 平台後端（dzy apps-script）：Auth.gs 代轉白名單＋專用授權、RemitSalary.gs（apvSalaryPaidList／Mark／Unmark）、Code.gs 註冊
- [x] 前端 modules/remit 薪資分頁（views/salary.js、salary-lib.js）
- [x] minikit 副本與清單（dzy-minikit PR #154）
- [x] 三個 repo 全部測試

## 這個 repo 改了什麼
- `apps-script/platform/Auth.gs`：PROXY_READ_ACTIONS.payroll 加 payroll_net_list、payroll_bank_reveal、payroll_bank_get；PROXY_WRITE_ACTIONS.payroll 加 payroll_bank_set；
  proxyAuthorize_ 在 staff 第二期分支前加一條：payroll_net_list／payroll_bank_reveal 要 platform.remit＋（payroll.store@X 或 admin／payroll.admin），用薪資金鑰、scope 照 proxyWithOperator_ 強制帶。
- `platform/dryrun.js`：READ／WRITE_ACTIONS 同步（test/proxy-authorize 比對）。
- `apps-script/platform/RemitSalary.gs`（新檔）：apv_salary_paid（ym, store, emp_id, name, amount, paid_date, by, at, state, note, updated_at）＋ apv_salary_paid_log。
  只能碰自己負責的薪資門市；金額要正整數；匯款日不能未來；整批全有或全無；重複標記 conflict；取消要原因。不寫 apv_pnl、不寫 apv_remit_extra、不對外連線。
- `apps-script/platform/Code.gs`：三支 action 白名單；Mark／Unmark 上鎖。
- `modules/remit`：manifest 加 salary 分頁（requires platform.remit；薪資門市權限由後端擋，畫面顯示原因）、views/salary.js、salary-lib.js。
- 產生檔：AiHelpPages.gs（tools/gen-aihelp-pages.mjs）、platform/preload-map.js（tools/gen-preload.mjs）。

## 畫面
- 依門市分組；月份預設上個月；沒鎖定的店只一行狀態；負數紅字不能勾；標記後金額不同紅字「金額已變動」（含重算後不在名單的人）。
- 帳號預設遮中段（前 3 碼＋•＋後 4 碼）；「看帳號全碼」一家店一次、薪資後端每次記操作紀錄；匯出 CSV 一律只有遮中段帳號。
- 「其中獎金」＝薪資單上獎金分頁的業績／績效／專案獎金（bonus_*）加總，滑過看明細；全勤（attend_bonus）不算（主管 2026-12-09 定案）。欄位只是顯示，實付照 run.net。

## 驗收修正（2026-12-09）
- 薪資後端 payroll_bank_get 改成只回遮中段（mala-clock-in #324）；全碼只能經 payroll_bank_reveal（platform.remit＋薪資門市，每次留紀錄）。這裡只改 Auth.gs 註解。
- 殘餘風險（不修）：apvSalaryPaidMark 不比對實際 net（只信畫面送來的金額；只有 remit＋該店薪資權限的人能標，影響只在標記表，金額不同會紅字）；同店同工號 run 兩列＝名單兩筆。

## 測試
- `node test/remit-salary.mock.test.mjs`（93 項）；`node test/remit-front.test.mjs`、`node test/proxy-authorize.test.mjs` 等全部 112 個檔通過。
