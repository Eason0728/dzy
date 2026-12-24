# 規格：表單簽核「輪到你簽」LINE 私訊通知

版本：v1.3.1（2026-12-24：新增 K 節「招呼語規則三端對齊」，只收緊自訂招呼語的檢查，預設招呼語與其他行為不變）。v1.3（2026-12-24：新增 J 節「每天彙整」，名單上的人改每天 07:00 一則）。v1.2（2026-12-23：新增 I 節「待辦總覽」，只對名單上的人生效；以下 A–H 仍是 v1.1）。v1.1（2026-12-23 設計稿；同日依主管「改回行政群綁定」修訂：A.1／A.2／B.2／C 的打卡對照改為選填、請求多帶 `emp_no`，見各節標「v1.1」）。適用：管理系統表單簽核（個人代墊、單位請款、差旅餐費、人事異動、個人代墊月底彙整清單；舊單種請購、費用請款若還有簽核中的單也一併適用）。
⚠ dzy 是 public repo：本檔、程式與測試一律不寫真名、金鑰、LINE userId、群組 id、官方帳號 id；例子一律用 DZY9xx 假編號。

## 0. 定案與探到、會改變設計的事
| 事 | 證據 | 設計因此 |
|---|---|---|
| 主管 12-23 定案（v1.1 改）：**行政群綁定**——免打卡主管在打卡端另一張綁定表以 DZY 編號登記；有打卡對照的人仍可走打卡名冊 | 大腦交辦 | 平台**不先判斷有沒有打卡對照**：輪到誰就送，每筆帶 `emp_no`（DZY 編號），打卡對照 `to` 可為空；打卡端先用 `to` 查名冊、查不到再用 `emp_no` 查綁定表，都沒有才回 `no_line` |
| 「現在輪到誰」是**讀取時才算**的（懶式重解），不一定有事件 | `Approvals.gs:430-433` `apvEffOf_`、`ApprovalRoute.gs:395-425` `apvAdvance_`；寫回只在寫入動作與 09:40 對帳（`Approvals.gs:1699`） | 不從 `apv_events` 推導；改成**定時掃「現在輪到誰」＋已發紀錄比對**（第 B 節） |
| 平台只有 LINE 雜湊（`staff_clock.line_h`），原始 userId 只在打卡端名冊 `line_user_id` | `StaffClock.gs:27`、mala-clock-in `Code.gs:68` | 平台只送「DZY 編號的打卡對照（店代碼＋打卡工號）」；打卡端查名冊後發送 |
| 光復打卡後端讀得到九店名冊 | `LineHub.gs:20-35`（`LINE_HUB_STORES_CONFIG` 各店 ss_id，`openById`）、`:289` `lineHubSS_` | userId 解析放光復；不需要部署其他八店 |
| LINE 單一入口（LineHub.gs）只有光復部署 | mala-clock-in `Code.gs:299-302` 註解「只有光復部署」 | 新程式放光復新檔 `ApvNotify.gs`，其他店沒有這個檔＝沒有這個動作 |
| 現成私訊做法：機器人權杖 `LINE_HUB_BOT_TOKEN`＋`/v2/bot/message/push` | `LineHub.gs:238-262` `lineHubBindAwayNotify_` | 沿用同一把權杖，不新增金鑰 |
| mini 對光復的服務呼叫：`svc('gf', action, …)`，金鑰＝mini `.env` 的 `CLOCK_KEY_GF`＝光復 `STAFF_SVC_KEY` | minikit `jobs.js:156-198`、`:463-476`；mala-clock-in `SvcStaff.gs:29-35` `svcAuth_` | 新動作用 `svcAuth_` 驗，不新增金鑰 |
| kit 在 `/api` 寫入成功後會叫 `jobs.onApi(action)` | minikit `kit/runner/server.js:389-392`、`jobs.js:525-530` | 用這個掛勾提早掃，但**不加進 `TRIGGER_ACTIONS`**（那個會開打卡撿單 90 秒短輪詢，與本功能無關） |

## A. 資料流與兩邊契約
```
同仁送單／主管核准／退回再送／改派／月底清單產生（平台 .gs，照舊，完全不知道有通知這回事）
        │（不經任何新程式碼）
mini apv-notify.js（每 5 分鐘＋寫入動作後 90 秒，只在 08:00–21:59）
   ├─ runGas('apvNotifyClaim_', nowMs, 20)  → 平台算「現在輪到誰」、比對 apv_notify 已發紀錄、回待發清單（含訊息全文與打卡對照）
   ├─ svc('gf', 'line_hub_apv_notify', {items})  → 光復查名冊／行政群綁定表、push、回每則結果（不回 userId）
   └─ runGas('apvNotifyMark_', results, nowMs) → 平台記 sent／no_line／重試
```

### A.1 平台 jobs 專用全域函式（新檔 `apps-script/platform/ApprovalNotify.gs`；**不准進 Code.gs 分派表、不准進 minikit `readActions`、不進 dryrun**）
**`apvNotifyClaim_(nowMs, limit)`** → 
```
{ ok:true, items:[ { emp:'DZY901', op:'<32 hex>', keys:['f:APV-261223-004#1#2#DZY901', …],
                     to:[{store:'hq', emp_id:'HQ-09'}, …],      // 只放 confirmed 對照，主店（role home）在前，最多 6 筆；v1.1：可為空陣列（沒有打卡對照的人照樣送）
                     text:'【表單簽核】…' } ],
  stat:{ due:<現在輪到人的關數>, pending:n, failed7d:n, noLine7d:n } }
```
或 `{ok:false, error:'busy'|'not_inited'}`。limit＝一次最多幾人（mini 給 20）。
**`apvNotifyMark_(results, nowMs)`**：results＝`[{op, keys:[…], result, code?}]`，result ∈ 下表；回 `{ok:true, marked:n}`。

### A.2 打卡端新服務動作（光復；`ApvNotify.gs`，在 `LINE_HUB_HANDLERS` 加一行）
`line_hub_apv_notify`，請求：
```
{ action:'line_hub_apv_notify', v:1, svc_key:<CLOCK_KEY_GF>,
  items:[ { op:'<32 hex>', keys:[1–20 個字串，各 ≤80 字], emp_no:'DZY901', to:[0–6 個 {store, emp_id}], text:'…' } ] }   // items 1–10 筆；v1.1：多 emp_no（必填，^DZY\d{3,4}$），to 由 1–6 改 0–6
```
驗證：`svcAuth_`（`unauthorized`／`bad_version`）→ 開關 `APV_NOTIFY_ON` 不是 `'1'` 回 `{ok:false,error:'off'}` → 沒有 `LINE_HUB_BOT_TOKEN` 回 `no_token` → 格式錯回 `bad_input`（整批不發；v1.1：`emp_no` 必填且為 DZY 編號、`to` 可空）。text 規則：以「【表單簽核】」開頭、≤1000 字、內含網址只准 `https://dzy.mozhuting.com/` 開頭（其他 `http` 一律 `bad_input`，防止被拿來發任意連結）。store 只認 `gf mztjs mztgf mztlzl mztmc mztrg mztwx hq cf`（`gf` 對到設定裡 code 為空字串那家）。
回應：`{ ok:true, results:[{op, result, http?}] }`，**任何情況都不回 userId、姓名、名冊內容**。

| result | 意思 | 平台怎麼記 |
|---|---|---|
| `sent` | push 回 200，或 LINE 回 409（同一個重試鍵已收過） | sent（完成） |
| `dup` | 這個 op 6 小時內已送成功（光復 CacheService `apvn:<op>`） | sent（完成） |
| `no_line` | to 裡每一列都在職但沒綁 LINE，或都不在職、查無，**且行政群綁定表用 `emp_no` 也查不到**（v1.1） | no_line（完成，不重試；同一把鍵之後不補發，之後新輪到的單才發） |
| `push_rejected` | LINE 回 400／403（多半是沒加官方帳號好友或已封鎖） | rejected（完成，不重試） |
| `quota` | LINE 回 429（額度或頻率） | 重試 |
| `cap` | 本月已達 `APV_NOTIFY_MONTH_CAP` | capped（完成，不重試；health 提示） |
| `push_error` | 5xx、逾時、例外 | 重試 |
| `unreadable` | 該人的店名冊這次讀不到 | 重試 |

整批錯（`off`、`unauthorized`、`bad_version`、`unknown_action`＝光復還沒部署、`not_configured`、`timeout`、`network`、`bad_response`）：mini 把這批 op 全回 `{result:'hub_'+代碼}` 給 `apvNotifyMark_`；`hub_off／hub_unauthorized／hub_bad_version／hub_unknown_action／hub_not_configured` **不加 tries**、30 分鐘後再試；`hub_timeout／hub_network／hub_bad_response` 照一般重試。

### A.3 冪等鍵
- **一關一人一把鍵**：表單 `f:<單號>#<rev>#<關卡序號>#<DZY>`；月底清單 `m:<清單 id>#<rev>#<關卡序號>#<DZY>`。關卡序號用 `apvAdvance_` 回的 `index`。
  - 退回再送 rev+1 → 新鍵 → 再發；改派給別人 → 新 DZY → 再發；改派回原來那人 → 舊鍵 → 不重發；同一人同一張同一關只發一次。
  - 已知極端情況：懶式重解在「算出來」與「寫回」之間遇到人事異動，序號可能位移一格 → 同一人最多多收一則。可接受。
- **op**＝`sha256(排序後 keys 以 '\n' 串接)` 前 32 字。光復用它做 6 小時去重，並轉成 UUID 形式放 LINE 的 `X-Line-Retry-Key` 標頭（LINE 對同一重試鍵 24 小時內不重送、回 409；**此 LINE 規格實作時要對官方文件再核一次＝未確認**）。

## B. 平台端
### B.1 怎麼判斷「新輪到誰」：選「掃現況＋已發紀錄」，不選「事件佇列」
- 每次 claim 在 `apvWithLock_` 內：
  1. `c = apvEnter_Anon_()`；`apv_forms` 每張 `status==='signing'` 的單算 `eff = apvEffOf_(c, f)`；`eff.status==='signing'` 才看；`apv_adv_monthly` 每張 signing 清單算 `apvAdvmEff_(c, o)`。
  2. 該關 `role==='self_sign'`（離職單本人簽名）**不發**（主管簽核才發；本人簽名多在送單當下已簽）；`exception`、`handling` 不發。
  3. 每個候選人（`eff.candidates`，最多取 5 位）產生一把鍵。送件人本人、本人自核那關本來就不會是候選人（`apvRCtx_` 的 exclude、自核關 status done），不必另判。
  4. 新鍵 → `apv_notify` 加一列 pending，`next_at = now + 60 秒`（等 1 分鐘讓連續核准的幾張合併成一則）。
  5. 紀錄裡 pending／sending 但**已不在現況**的鍵（已核准、撤回、作廢、改派走、換人）→ state `gone`，不發。
  6. 取 `next_at <= now` 的 pending，加上 `sending` 超過 15 分鐘的（mini 中途掛掉）——**後者沿用原 op、自成一組**，讓光復去重；其餘每人一組、新算 op。改成 sending、記 `claim_at`，回 items（最多 limit 人）。
- 為什麼不會漏發：每次都從「現在輪到誰」重算，任何讓簽核人改變的路徑（送出、核准往下一關、退回再送、改派、月底清單產生、人事異動造成換人、懶式略過）都會在下一輪被看見；不需要在每個寫入動作埋程式。
- 為什麼不會重發：同一把鍵只會有一列；sent／no_line／rejected／capped／failed／gone 都是終態。
- 為什麼不選事件推導：輪到誰是讀時重算的（§0 第 2 列），人事異動、懶式略過都不寫事件，從事件推會漏；另外要在 6 個以上寫入動作各埋一次，改到簽核主流程，失敗也可能影響送單。
- 不寫回單子（不呼叫 `apvPersistEff_`），只寫 `apv_notify`；所以就算 claim 出錯，單子本身不受影響。

### B.2 新分頁 `apv_notify`（第一次 claim 才建，用 `apvRemitEnsure_` 同做法；**不放進 `apvBootSpecs_`／`setupApprovals`**，開關沒開就永遠不會出現）
`key, kind(f|m), ref_id, rev, step, emp, state, op, tries, next_at, last_code, created_at, claim_at, done_at`
state：`pending → sending → sent｜no_line｜rejected｜capped｜failed`；任何時候可變 `gone`。（v1.1：拿掉 `no_map`——沒有打卡對照的人照樣排進去、照樣送，由打卡端用 `emp_no` 查行政群綁定表；是否有綁定只有打卡端知道。）
保留：終態超過 120 天的列由 claim 順手刪（一次最多 200 列）；估計一年數千列，記憶體影響可忽略。

### B.3 訊息全文（平台組字，光復不改字）
```
【表單簽核】有 2 張單輪到你簽（目前共 5 張待簽）
・個人代墊｜墨竹亭某某店｜$1,250
・單位請款｜總部｜$32,000
請到管理系統「表單簽核 → 待我簽」：
https://dzy.mozhuting.com/#/approvals/sign
```
- 每行：單種（`APV_TYPE_NAME`）｜送件單位（`apvUnitName_`）｜金額（`apvMoneyText_`）。月底清單一行「月底代墊彙整 2026-12｜<單位>｜共 N 筆 $合計」。
- **人事異動不寫金額也不寫異動類別**（只寫「人事異動｜<單位>」），避免調薪、離職從 LINE 外流。不寫送件人姓名、不寫單號、不寫事由。
- 最多列 6 行，其餘寫「…另 N 張」；全文 ≤ 1000 字。「目前共 M 張」＝該人此刻所有輪到他的關數（含已通知過的），M 等於 N 時省略括號。
- 連結：前端沒有單張單的直達網址（`modules/approvals/manifest.js` 只有分頁），固定連「待我簽」分頁；月底清單也在這一頁（`views/sign.js:3`）。不改前端。

### B.4 開關、排程、重試、health（全在 mini；平台 .gs 不讀任何新設定）
- 開關：dzy-platform `.env` 的 **`APV_LINE_NOTIFY_ON`**，恰好 `'1'` 才開；預設沒設＝關。關著時 mini 不呼叫任何新函式、不建分頁、不打光復＝行為與現在完全相同。因為 .gs 不讀它，**不需要 `GAS_PROP_` 前綴、不用改 `app.json` props**。改完要 `update-all.sh --restart dzy-platform`（jobs 讀啟動時的 env）。
- 新檔 `apps/dzy-platform/apv-notify.js`（`createApvNotify({gas, svc, env, log, now, setTimer})`），由 `jobs.js` 建立；`svc` 用 jobs.js 既有那支（金鑰 scrub 規則沿用）。
- 時間：每 5 分鐘一輪；`onApi(action)` 收到 `apvSubmit apvResubmit apvDecide apvSign apvReassign apvAdvMonthlyDecide apvAdvMonthlyResend` → 90 秒後跑一輪（防抖，只留一個計時器）；`apv.js` 23:30 月底清單產生後也會在隔天 08:00 第一輪被掃到。**只在台北 08:00–21:59 送**，其他時間不 claim（排隊到 08:00）。
- 重試：可重試結果 tries+1，`next_at` 依序 +5 分、15 分、45 分、2 小時、6 小時；第 6 次失敗＝`failed` 終態。
- health（全部是 **normal 等級＝只列原因、不讓 health 變黃**，不會讓 update-all 因為這個功能退版）：`apv_notify_hub`（光復回 off／unauthorized／unknown_action／not_configured）、`apv_notify_failed`（7 天內有 failed）、`apv_notify_cap`（本月到上限）、`apv_notify_stale`（開著、送信時段內 30 分鐘沒有一輪成功 claim）。detail `apvNotify:{on, lastRun, lastOk, sent24h, noLine24h, failed7d}`，只有數字。
- log 只記人數、則數與代碼；不記 DZY 以外的身分資訊、不記訊息全文。

## C. 打卡端（光復）
- 新檔 `apps-script/ApvNotify.gs`；`LineHub.gs` 的 `LINE_HUB_HANDLERS` 加一行：`line_hub_apv_notify: function (b) { return typeof apvNotifyHandle_ === 'function' ? apvNotifyHandle_(b) : { ok: false, error: 'off' }; }`。**不新增、不改任何分頁與欄位；`AttAlert.gs`、webhook、綁定流程都不動。**
- 解析（v1.1）：先照下面的 `to` 名冊查；`to` 空或查不到可發的人，再用 `emp_no` 查「行政群綁定表」（另一張表，由打卡端自己維護；平台不知道它的內容）；兩邊都沒有才回 `no_line`。名冊查法：每次呼叫內，同一家店名冊只讀一次（`lineHubSheetRows_(lineHubSS_(st), 'roster')`）；依 to 的順序找 `emp_id` 相同、`lineHubActive_` 為真、`line_user_id` 非空的第一列，取那個 userId；**一個人只發一則**。
- 發送：`POST https://api.line.me/v2/bot/message/push`，`Authorization: Bearer LINE_HUB_BOT_TOKEN`、`X-Line-Retry-Key: <由 op 轉的 UUID>`、`{to, messages:[{type:'text', text}]}`，`muteHttpExceptions:true`；結果對照 A.2 表。成功才寫 CacheService `apvn:<op>`（21600 秒）。
- 開關（光復指令碼屬性）：**`APV_NOTIFY_ON`**（恰好 `'1'` 才發）、**`APV_NOTIFY_MONTH_CAP`**（每月上限，沒設＝100；數字待主管依官方帳號方案定，見 F）。計數存在指令碼屬性 `APV_NOTIFY_N_<YYYYMM>`；**不上 LockService**（唯一呼叫者是 mini、一次一批，避免跟打卡搶鎖）。
- 只部署光復：機器人權杖、跨店名冊設定、mini 呼叫對象都只在光復；其他八店沒有 LineHub.gs，也不會被呼叫。部署照 `deploy_attalert.py` 的「只換指定檔」做法，`--files ApvNotify,LineHub`，**要確認腳本會把新檔 ApvNotify 加進專案**；避開打卡尖峰與既定禁止時段（mala-clock-in skill 的部署硬擋表）。

## D. 免打卡主管怎麼綁定（給本人的步驟＋要先處理的事）
### D.1 先查：他有沒有打卡帳號
- 免打卡職稱（`StaffClock.gs:2062` `CLK_NO_CLOCK_TITLES`：部門總監 hm、品牌辦公室總監 odir、廚藝總監 rdd、執行長、總經理、董事長）**只是不提醒**；同一行註解寫「不停用既有打卡帳號」（`:2061`），所以**有些人可能早就有總部帳號**（11-04 之前建的）。逐人看：管理系統「同仁名單 → 點這個人 → 打卡對照」有沒有 confirmed 的店與工號。
- 他的「主店」：單位在總部或品牌辦公室 → 總部打卡（hq；`StaffClock.gs:48` hq 店涵蓋總部與三個品牌辦公室）；廚藝總監（單位央廚）→ 央廚打卡（cf）。

### D.2 沒有帳號時怎麼建（a）
- 「在主店建打卡帳號」（`clockAddHome`）後端只限總部帳號呼叫，**不擋免打卡職稱**（`StaffClock.gs:1271-1297` 沒有職稱判斷），但**畫面上的按鈕不會出現**：按鈕只在 `no_home===true` 時顯示（`modules/staff-shared/clock-lib.js:115`），而免打卡職稱被排除在 no_home 之外（`StaffClock.gs:2069`）。所以現在三條路：
  1. （建議）另開一小包：同仁資料面板對免打卡職稱也顯示「在主店建打卡帳號」（只在打開該人時出現，不進首頁提醒、不改 no_home 判斷）。由總部人資按。CLOCK_WRITE 已開，建單後幾秒內建好、打卡對照自動 confirmed。
  2. 總部打卡後台直接新增人員 → 當晚 00:10 同步後在管理系統「打卡對照」確認對到他 → 隔天才可用。
  3. 大腦直接呼叫 `clockAddHome`（後端允許）＝改正式資料，要主管同意。

### D.3 本人怎麼綁（b）
1. 手機 LINE 把「鼎兆元打卡」官方帳號**加為好友**（人在行政群裡不等於加了好友；沒加好友或封鎖，私訊會失敗＝`push_rejected`）。
2. **人要到主店的打卡地點**（總部辦公室；廚藝總監到央廚）。第一次綁定一定要定位在某個打卡地點範圍內（`LineHub.gs:114-121` 不在範圍回 `not_at_store`）。
3. 在官方帳號聊天室點選單「打卡」→ 允許定位 → 畫面「第一次使用」輸入全名 → 綁定。綁好就會出現打卡按鈕，**不用按打卡**。
4. **不要在別家門市綁**：在非主店綁，系統會確認「你是總部的某某嗎」後綁主店那一列，**同時把他加進那家店名冊當支援**（`LineHub.gs:148-158` 註解、7A 自動加入）。
- 不到場能不能綁：**第一次綁不行**。`LINE_BIND_HOME_ON`（光復指令碼屬性，程式預設關，只有恰好 `'1'` 才開）是「已在別店綁過 LINE、再加綁主店帳號」用，幫不了從沒綁過的人；`HQ_JOIN_ON`（dzy-platform `.env`）是已綁 LINE 的總部同仁在申請頁選別家店，也不是第一次綁定。兩者目前值未查（不印值；要看就看光復專案指令碼屬性與 dzy-platform `.env` 是否有這兩個鍵）。

### D.4 綁完多久生效（c）
- 平台 `staff_clock.line_h` 每晚 00:10 同步（minikit `jobs.js:10`、`StaffClock.gs:27`），但**本功能不看 line_h**：平台只送打卡對照，光復發送當下即時讀名冊 `line_user_id`。所以只要打卡對照已 confirmed，**綁好之後下一張輪到他的單就收得到**，不必等晚上。
- 綁定前已經通知過（結果 no_line）的那幾張不會補發；之後新輪到的才會發。

### D.5 建了打卡帳號的副作用（d）——要回報主管
| 會不會 | 內容 | 根據 |
|---|---|---|
| 會 | 總部（或央廚）打卡名冊多一位在職同仁：值班核定頁、員工名冊、LINE 綁定紀錄看得到他 | 名冊本身 |
| 會（在別店綁才會） | 被自動加進那家門市名冊當支援 | D.3 第 4 點 |
| 會 | LINE 申請頁（加班、請假）對他開放；打卡後機器人會提醒「開通管理系統」（若他平台帳號還沒開通） | `LineHub.gs:1981-1990` |
| 不會 | 「沒有主店打卡編號」提醒本來就不列他，建了也不變 | `StaffClock.gs:2069` |
| 不會（他不打卡就不會） | 考勤異常提醒 #2、#3、#4、#5、沒排班卻出勤：都要有打卡或核定紀錄才會列；#10 總部那一行本來就不列總監層級 | att-alert skill「9 項規則」「總部那一行不列總監」 |
| **未確認** | 考勤異常 #8「總部下一期沒填完」會不會因為班表名冊多他一位而一直亮 | 班表名冊來源沒查（營運系統 schedule） |
| **未確認（紅燈）** | 薪資：他若在總部薪資主檔裡，名冊多一列並對上 `payroll_xmap` 後，當月工時 0 會不會改變應發（缺勤、工時不足、全勤） | `Payroll.gs:1335-1488` 有缺勤與全勤判斷，沒逐行查他們這種情況；建議建帳號前先看這幾位在不在總部薪資主檔，在的話下次試算前比對應發 |
| 不會 | 曠職扣款：只能由主管在核定頁按「認定曠職」產生 | `Payroll.gs:2504-2515` |

## E. 風險與紅燈檢查、退回
- 沒動到：薪資金額、加班費、權限（不加權限碼、不改誰能簽、不改 `apvCan_`）、打卡規則、簽核路線與狀態。訊息裡的金額是讀既有欄位，不新算。D.5 的薪資影響只在「另外替免打卡主管建打卡帳號」時才可能發生，不是本功能本身。
- 失敗不影響送單／簽核：送單、核准的請求路徑沒有新程式碼；mini 掛勾只排計時器（try 包住）；claim 只寫 `apv_notify`。claim 會短暫拿 `apvWithLock_`，實作要讓 500 張簽核中的單一輪 < 1 秒（測試量）。
- 額度：push 用的是官方帳號的每月額度，和 `lineHubBindAwayNotify_` 等既有私訊共用；用完後所有私訊都失敗（回覆型的行政群提醒、打卡卡片不受影響）。所以要有月上限（C 節）＋合併一則。
- 退回（乾淨）：最快＝把光復 `APV_NOTIFY_ON` 刪掉或 mini `APV_LINE_NOTIFY_ON` 改 0 重啟，任一個就停。退程式＝對 dzy、minikit、mala-clock-in 的 squash commit 各開 revert；`apv_notify` 分頁會留在平台資料庫但沒有任何程式讀它（無害，可留可刪），打卡端沒有新分頁、只多兩個指令碼屬性。**唯一退不回來的是已送出的 LINE 訊息**；所以開開關前先跑 dry 模式（E.1）看量。
- E.1 dry 模式：`APV_LINE_NOTIFY_ON=1` 且 `APV_LINE_NOTIFY_DRY=1` 時，只呼叫唯讀版 `apvNotifyPreview_(nowMs)`（同 claim 的算法但不建表、不寫入），log 只記「N 人、M 行」，給大腦開開關前看量。

## F. 需要主管決定、大腦沒定到的事
1. **開開關當下已經在等的單要不要補發**：建議要（每人合併一則「目前共 N 張等你簽」，這正是卡在執行長、總經理那批）；不要的話第一輪把現有的全記成已發。
2. **每月私訊上限**：要先在 LINE 官方帳號後台看方案的每月免費／可用則數（**未確認**），再定 `APV_NOTIFY_MONTH_CAP`。
3. **免打卡主管要不要建打卡帳號、用哪條路建**（D.2 三選一），並接受 D.5 的副作用（尤其薪資那列未確認）。

## G. 實作切分（兩包互不相依，只共用一份契約檔）
共用：`test/fixtures/apv-notify-contract-v1.json`（請求、回應、result 代碼、text 規則的範例），minikit 與 mala-clock-in 各放一份，**兩份必須逐字相同**（測試比雜湊）。

### 包 1：平台（dzy＋dzy-minikit）
- dzy：新 `apps-script/platform/ApprovalNotify.gs`（`apvNotifyClaim_`、`apvNotifyMark_`、`apvNotifyPreview_` 與純函式：鍵、組字、分組）；新測試 `test/apv-notify.mock.test.mjs`（用 `fixtures/apv-adv-harness.mjs`）。不改 `Approvals.gs`、`Code.gs`、前端。
- minikit：`apps/dzy-platform/gas/ApprovalNotify.gs`（與 dzy main 逐字相同）、`gas/SOURCE.sha256` 加一行、`app.json` 的 `gas`／`gasSource` 在 `ApprovalAdvMonthly.gs` 之後加這檔（`readActions` 不加）；新 `apps/dzy-platform/apv-notify.js`；`jobs.js` 接線（require、建立、`onApi` 先轉給 apvNotify 再判 `TRIGGER_ACTIONS`、health 的 soft 清單、stop、ready 裡 start）；新測試 `test/apps/apv-notify.test.js`；docs 補 `.env` 鍵說明。
- 測試清單（指令＋預期）：
  - `node test/apv-notify.mock.test.mjs`（dzy）全過，至少涵蓋：①送個人代墊 → claim 回第一關候選人一則、鍵格式對；②同一輪再 claim → 空；③核准第一關 → 只回第二關的人；④送件人自核的關不發、直接回下一關；⑤改派 → 新人一則；改派回原人 → 不重發；⑥退回再送 → rev+1 再發；⑦還沒發就撤回／作廢 → `gone`、不回；⑧月底清單產生 → 每關候選人一則、月底行字樣；⑨本人簽名關、exception、handling 不發；⑩同一人兩張在 60 秒內 → 一則兩行、「目前共」數字對；⑪沒有任何 confirmed 對照的簽核人照樣送出（`to` 空陣列、帶 `emp_no`）、光復回 ok 記已發、回 no_line 才記 no_line、同一把鍵不補發（v1.1）；⑫mark：sent／no_line／重試間隔／第 6 次 failed／sending 逾 15 分鐘沿用原 op 自成一組；⑬人事異動那行沒有金額、沒有類別；⑭全文不含假資料裡任何姓名、≤1000 字、超過 6 行有「…另 N 張」；⑮`grep -n "apvNotify" apps-script/platform/Code.gs` 無結果；⑯500 張簽核中的單 claim 一輪 < 1 秒。
  - dzy 既有：`for f in test/apv-*.mjs; do node "$f" || echo "FAIL $f"; done` 與改前結果相同（不能多出 FAIL）。
  - minikit：`node --test test/apps/apv-notify.test.js test/apps/apv-jobs.test.js test/apps/clock-sync.test.js` 全過，至少涵蓋：開關沒設 → runGas／svc 呼叫數 0；22:00–07:59 不 claim；onApi 防抖（連 5 次只排 1 個計時器、90 秒）；光復回 `off`／`unknown_action` → 不加 tries、health soft 有 `apv_notify_hub`、`level` 不是 warn；網路錯 → mark 為重試；回應裡非預期欄位不轉進 log；dry 模式只呼叫 `apvNotifyPreview_`；`TRIGGER_ACTIONS` 內容不變。全套 `npm test` 綠；`shasum -a 256 -c gas/SOURCE.sha256`（在 apps/dzy-platform 下）全 OK；`cmp ~/dev/dzy/apps-script/platform/ApprovalNotify.gs apps/dzy-platform/gas/ApprovalNotify.gs` 無輸出。

### 包 2：打卡端（mala-clock-in，只部署光復）
- 新 `apps-script/ApvNotify.gs`（`apvNotifyHandle_`）；`LineHub.gs` 的 `LINE_HUB_HANDLERS` 加一行；新測試 `tests/line-hub-apv-notify.test.js`（vm 載 `SvcStaff.gs`、`LineHub.gs`、`ApvNotify.gs`，假 `UrlFetchApp`／`SpreadsheetApp`／`CacheService`／`PropertiesService`）。
- 測試清單（`node tests/line-hub-apv-notify.test.js` 全過）：錯金鑰 → `unauthorized`、UrlFetch 0 次；開關沒設 → `off`；text 沒前綴／含別的網址／超長、keys 或 to 超量、未知店代碼 → `bad_input`、0 次 push；`gf` 對到本機試算表、`hq` 走 openById；同店兩人只讀一次名冊；離職列不算、沒綁 → `no_line`；200 → `sent` 且帶 `X-Line-Retry-Key`；409 → `sent`；400 → `push_rejected`；429 → `quota`；500／例外 → `push_error`；同 op 第二次 → `dup` 且 0 次 push；達月上限 → `cap`；回應物件深掃不含任何 userId 字串。既有 `node tests/line-hub-bulletin.test.js`、`node tests/line-hub-v2.test.js`、`node tests/att-alert.test.js` 照過。

### 上線順序（大腦做；兩個開關都預設關）
光復部署（`APV_NOTIFY_ON` 不設）→ 平台 minikit 合併、`update-all.sh`（`APV_LINE_NOTIFY_ON` 不設）→ 主管設光復 `APV_NOTIFY_ON=1`、`APV_NOTIFY_MONTH_CAP` → mini 先開 `APV_LINE_NOTIFY_DRY=1`＋`APV_LINE_NOTIFY_ON=1` 看 log 的人數與行數 → 拿掉 DRY 重啟 → 看第一則真訊息（請主管或一位已綁定的主管確認收到）。

## H. 可照抄的做法（之後其他「狀態變了要通知某人」的功能）
1. 不要在每個寫入動作埋通知；寫一支 jobs 專用的 claim：從**現況**重算「此刻該通知誰」，每件事一把冪等鍵（對象＋版次＋關卡＋人），新鍵進一張紀錄分頁，不在現況的舊鍵記 gone。
2. claim／mark 兩段式（同 `apvPnlClaim_`／`apvPnlMark_`）：claim 改 sending 並帶 op；mark 依結果進終態或排重試；sending 逾時沿用原 op 重送，靠接收端 op 去重。
3. 開關放在 mini `.env`（.gs 不讀時就不需要 `GAS_PROP_` 與 app.json props），關著＝一個新函式都不呼叫；health 用 normal 等級，免得新功能讓 update-all 退版。
4. 對外發送那端只收「已組好的字＋對象代碼」，自己查真實身分、限制字頭與網址、回結果代碼，絕不回身分資料。

## I. 待辦總覽（v1.2，2026-12-23）：名單上的人（董事長、執行長）收「招呼語＋全部等他處理的事」一則
⚠ 本節與程式只用 DZY9xx 假編號；真實編號只放 mini `.env`（`APV_EXEC_NOTIFY_EMPS`）。設計正本與查證（誰核得了哪些出勤、量、件數估算）在大腦的設計文件，不在本 repo。

### I.1 做什麼、不做什麼
- 名單（mini `.env` `APV_EXEC_NOTIFY_EMPS`，最多 5 人）上的人，原本的「【表單簽核】有 N 張單輪到你簽」改成：招呼語＋三段（一、表單簽核　二、出勤申請　三、工時核定），沒東西的段整段不印，段的編號依序排。
- 其他人的訊息與行為**逐字不變**；名單沒設、是空的、或不含該人時，`apvNotifyClaim_` 回的 items（`emp／op／keys／to／text` 與欄位順序）與 v1.1 逐字相同（`test/apv-notify-exec.mock.test.mjs` 第 1 組，用凍結的 v1.1 副本 `test/fixtures/apv-notify-v1.1.gs.txt` 比對）。
- 表單「待我辦」（承辦）不列；工時未核定天數只列一行、**不觸發發送**；出勤每行只寫「種類｜打卡店名｜M/D」，**不寫姓名、假別（病假、生理假屬健康資訊）、事由、時數**。
- 沒有新的 Script Property、不改簽核規則、不改營運系統、不改打卡端契約 v1（只在 GREET_FIRST＝1 時才需要打卡端放寬，見 I.5）。

### I.2 資料流（只多一段，其餘同 A）
```
mini apv-notify.js tick（08:00–21:59，每 5 分鐘＋寫入後 90 秒）
  ├─ 名單有設才做：對名單上每人向營運系統 POST（att-alerts 的 reqPending 與 attAlerts），只留白名單欄位 → opts.exec.att
  │     金鑰：runGas('apvNotifyAttSecret_')（module_secrets attendance/read；不印、不進 log）
  ├─ runGas('apvNotifyClaim_', now, 20, {backfill, exec:{emps, greet, greetBy, greetFirst, slots, hoursLine, att:{DZYxxx:{ok, reqs:[{store,id,kind,date}], hours:{approve, ym, prevApprove, prevYm, wait}}}}})
  ├─ items 分兩批送光復：一般人一批（照舊）；fmt==='exec' 另一批（exec 的字出問題只影響這一批）；fmt 不送給光復
  └─ runGas('apvNotifyMark_', …) 照舊
```
- `att[emp].ok` 不是 true（讀不到、partial、pending、被拒、逾時）＝這輪「讀不到」：該人不產生任何 r 鍵、**既有 r 列不判 gone、不選進這一輪**（sending 逾時的也不重送），訊息的出勤段寫「暫時讀不到，請到管理系統查看」。
- 未列入名單的人、名單沒給（含 mini 退回舊版）：r 列照現行規則判 gone（不再發）；已發（sent／no_line…）的終態不動。

### I.3 出勤申請的冪等鍵與時段
- 鍵：`r:<店>|<id>#<DZY>`（`kind='r'`、`ref_id='<店>|<id>'`、rev／step＝0）。店只認 `APV_NOTIFY_STORES`（空字串＝`gf`，大小寫不拘轉小寫）；種類只認 `leave／ot／trip／miss`（請假／加班／出差／忘打卡）；日期要 `YYYY-MM-DD`；其他整筆丟。id 符合 `^[A-Za-z0-9_.:-]{1,40}$` 原樣放，否則換成 `~`＋sha256 前 24 字；整把鍵 ≤80（打卡端上限）。
- 核定、退回、作廢、別人先核掉 → 下次抓不到 → 還沒發的判 gone、已發的維持；同一件消失又出現：發過不重發、沒發過復活；退回後同仁重送＝新 id＝新鍵＝再通知。
- **新 r 列的 `next_at`＝下一個觸發時段**（`slots`，台北時間 08:00–21:30 之間的 HH:MM，最多 4 個，預設只有 `09:30`（v1.3 起預設 07:00、範圍 06:00–21:30，且表單也等時段，見 J 節）；今天最後一個時段過了就明天第一個），不是 1 分鐘。表單類（f／m）照舊 1 分鐘合併後就發。
- 分組照舊：同一人 pending 且 `next_at` 到了的鍵，連同他其他 `tries=0` 的 pending 鍵一起帶走。所以表單觸發時，還沒到時段的出勤新鍵會一起發、記 sent。
- 開啟當下已經在等的出勤申請：算新事項（`apv_notify` 分頁已存在時），在下一個時段併成一則；分頁還沒建且 `backfill:false` 時記 seeded（與表單相同）。
- 量：工時天數、等補單**沒有鍵、不觸發**。

### I.4 訊息格式（`apvNotifyExecText_`，純函式）
```
GREET_FIRST＝0（預設，打卡端現行檢查就能過）        GREET_FIRST＝1（要等打卡端放寬）
【表單簽核】執行長您好，目前有以下事項等您處理：     執行長您好，目前有以下事項等您處理：
待辦：表單簽核 1 張、出勤申請 3 件                   【待辦提醒】表單簽核 1 張、出勤申請 3 件
一、表單簽核（1 張，新 1）                            （以下相同）
・個人代墊｜單位名稱｜$50,000（新）
二、出勤申請（3 件，新 3）
・加班｜墨竹亭 內湖瑞光｜12/22（新）
三、工時核定
・12 月還有 1 天沒核定
請到管理系統「待處理」查看、核准：
https://dzy.mozhuting.com/#/todo
```
- 招呼語：個人覆寫（`greetBy[emp]`）→ 全體模板（`greet`）→ 預設 `{職稱}您好，目前有以下事項等您處理：`；`{職稱}` 換成 org 職稱名（董事長、執行長）；展開後 1–40 字、不准換行、網址、「【」「】」，不合格退預設。
- 表單段每行沿用 v1.1（人事異動不寫金額與類別）最多 6 行、出勤段最多 8 行（日期舊的在前），其餘「…另 N 張／件」；`（新）`＝這一則的鍵。
- 截法（≤1000 字，連結那行一定保留）：依序把出勤段降到 3 行、表單段降到 3 行、只留各段標題與件數；再不行（幾乎不可能）切正文。結尾兩行不切。
- `#/todo` 是手機「待處理」殼頁（`platform/shell.js` 的 `route()` 把 `todo` 當殼頁面，註明電腦版網址也能開）；**畫面內容沒用瀏覽器實測**（未確認）。

### I.5 與打卡端的相容（契約 v1 不改）
| 情況 | 結果 |
|---|---|
| 平台新、打卡端舊、`GREET_FIRST=0` | 正常（第一行以【表單簽核】開頭，舊規則就過） |
| `GREET_FIRST=1` 但打卡端沒放寬 | exec 那批整批 `bad_input`→ 重試 6 次後 failed；一般人不受影響（分批）。處理：`APV_EXEC_GREET_FIRST` 改 0 重啟 |
| 平台 .gs 退回 v1.1（`apv_notify` 已有 r 列） | r 列判 gone、已發的留著；不當機 |
| mini 退回、.gs 新 | opts 沒有 exec → r 列判 gone；兩位改回收現行表單通知 |
| 營運系統讀不到 | 不新增、不判 gone；表單照發；出勤段寫「暫時讀不到」 |
- v1.2 打卡端規則（另一包）：text 以【表單簽核】開頭（舊）**或**第一行 1–40 字、不含 http／`://`／「【」「】」且第二行以【待辦提醒】開頭。

### I.6 退回與開法
- 最快停：刪 mini `APV_EXEC_NOTIFY_EMPS` 重啟（兩位改回現行表單通知）；全停照 v1.1。已送出的 LINE 收不回。
- 開之前先 `APV_LINE_NOTIFY_DRY=1`：log 會多一句「名單 N 人、約 M 行」（`apvNotifyPreview_(now, opts)` 回 `execPeople／execLines`；原本的 `people／lines／keys／noMap` 不變）。
- 風險：每月私訊則數與打卡端月上限共用（兩位合計約 45–70 則／月，估算）；營運系統端點猜錯金鑰 20 次／10 分鐘會鎖全部人的首頁考勤待辦，所以 mini 收到 FORBIDDEN／RATE_LIMIT 就停 60 分鐘。

## J. 每天彙整（v1.3，2026-12-24）：名單上的人改成每天早上 07:00 一則，表單簽核不再即時發
主管原話（12/24）：「設定每天早上07點發送，所有表單簽核彙整在一則訊息。有代墊款要簽不主動發訊息」。只影響 `APV_EXEC_NOTIFY_EMPS` 名單上的人（I 節）；名單外的人、名單沒設時，一個字、一個時間點都不變。

### J.1 行為
- 名單上的人的表單簽核新事項（個人代墊、單位請款、差旅、人事異動、月底彙整；f／m 鍵）不再「1 分鐘合併後就發」，跟出勤（r 鍵）一樣，新列的 `next_at`＝下一個名單時段（`apvNotifyNextSlot_(now, slots)`；`now` 剛好等於時段也算）。`opts.exec.formInstant===true`（mini `APV_EXEC_FORM_INSTANT=1`）才維持即時；出勤永遠等時段。
- 名單時段（`opts.exec.slots`，mini `APV_EXEC_ATT_SLOTS`）：預設 `07:00`；可收 06:00–21:30（原 v1.2 是 08:00–21:30、預設 09:30）；不合格的忽略、全不合格退預設；最多 4 個。
- **有新事項才發**：時段到了，名單上的人只要有任何新事項（表單或出勤）就發一則，內容是當下全部等他處理的事（表單段＋出勤段＋工時行，新的標「（新）」）；沒有新事項那天不發，即使還有舊的沒處理；工時行不觸發。一天每人最多因時段發一則：時段之後才來的新單，next_at＝下一個時段（建列比時段晚一點的單，例如 06:59:30 送出、07:00:30 才建列，會留到隔天）。
- 錯過時段（mini 重啟中）：`next_at` 已過，下一輪 claim 就補發一次，之後不重複。發送失敗的重試、每月上限、合併、訊息格式（GREET_FIRST 0／1）、鍵格式、冪等全部不變。

### J.2 發送窗與 execOnly（最重要的不變條件）
- 一般人仍只在 08:00–21:59 claim 與送出（mini `inSendWindow`）。名單有設時，08:00 以前另有「名單時段」：從最早名單時段前 15 分鐘（預設 06:45）起，mini 每輪（含開機後 15 秒那輪、寫入後 90 秒那輪）呼叫 `apvNotifyClaim_(now, 20, {backfill, exec, execOnly:true})`。
- `opts.execOnly===true`（只認布林 true）＝只處理名單上的人：名單外的人的列不建、不判 gone、不復活、不選進這一輪、sending 逾時也不重送、不順手刪舊終態列；apv_notify 分頁還沒建時什麼都不做（不建分頁，第一次 claim 的 backfill 規則留給正常那一輪）；沒有名單（`opts.exec` 不合格）＝什麼都不做。所以 07:00 那一輪絕不會把名單外的人排隊中的表單通知提早送出，他們照舊 08:00 才發（合併、順序與「名單沒設」時逐字相同，測試有比對）。
- mini 第二道保險：名單時段若平台回了名單外的項目（舊版、出錯），一律不送光復，mark 成 `hub_off`（hold：不加重試次數、30 分鐘後再排）。
- 名單沒設＝08:00 前照舊完全安靜（不 claim、不問營運系統）。

### J.3 出勤資料取得窗
`apv-exec-att.js` 向營運系統取資料的時間窗＝最早名單時段前 15 分鐘起（預設 06:45）到 21:59；03:20–04:50（營運系統可能夜間作業）與窗外不呼叫（含不取金鑰）。取資料間隔 `APV_EXEC_ATT_EVERY_MIN` 不變（預設 15）。

### J.4 與打卡端
不動打卡端（契約 v1、打卡端沒有時間限制）：名單上的人的訊息仍是 I.4 的格式，只是送出時間變成名單時段。
### J.5 上線影響與退回
- 切換當下若有名單上的人「已經在等、next_at 早就到」的表單列（v1.2 即時模式留下、還沒發），會在切換後第一輪名單時段發出（沒有就沒有影響）。
- 回到 v1.2 的行為：mini `APV_EXEC_FORM_INSTANT=1`、`APV_EXEC_ATT_SLOTS=09:30`；退回程式＝revert v1.3 PR。已發出的 LINE 收不回。

## K. 招呼語規則三端對齊（v1.3.1，2026-12-24）

**為什麼**：打卡端（`mala-clock-in` `apps-script/ApvNotify.gs`）是最後把關、已上線。平台與 mini 原本檢查比它鬆（例如招呼語含 tab、零寬字元、`http` 無冒號、`\r`），自訂招呼語設錯時會被打卡端判 `bad_input`、重試 6 次後 failed，那位主管當天默默收不到。

**規則（以打卡端為準；平台只能比它嚴或相同）**：招呼語（第一行）1–40 字（JS `length`）、不全是空白、沒有控制字元（U+0000–001F、007F–009F，含 tab 與 `\r`）與零寬／方向控制字元（U+200B–200F、2028–202E、2060–2064、FEFF）、沒有「【」「】」、沒有 `http`（不分大小寫）與 `://`。
全文另外要求（mini `greetFirstOk` 檢查）：≤1000 字、第二行以「【待辦提醒】」開頭、至少一個網址且都是 `https://dzy.mozhuting.com/` 開頭。

**平台**：`apvNotifyGreetOk_` 收緊成上述第一行規則；設定的招呼語（全體模板、個人覆寫）先把 `{職稱}` 換掉、`trim()`，再驗；不合格 → 試下一個（個人 → 全體 → 預設），都不合格用預設。**不擋發送。**預設招呼語與沒設名單時，訊息逐字不變。
**mini**：`greetFirstOk` 改驗全文規則（GREET_FIRST＝1 時不合格的項目就地標 `bad_input`、不送）；開機（與第一次組名單參數時）檢查 `APV_EXEC_GREET`／`APV_EXEC_GREET_<DZY>`：不管職稱是什麼都一定不合格的 → log 一行「招呼語設定不合格，改用預設」，health（normal 等級）多一個原因 `apv_exec_greet`；平台那邊本來就會退回預設，所以只是讓人看得到。
**共用檔（三個 repo 逐字相同，各自釘 sha256）**：`apv-notify-greet-v1.json`（規則＋全文範例；打卡端為正本，sha256 `8d6fda6d…`）、`apv-greet-line-cases-v1.json`（第一行判定表 55 筆，ok＝打卡端判定，sha256 `c296673a…`）。測試：dzy `test/apv-notify-greet-align.mock.test.mjs`、dzy-minikit `test/apps/apv-notify-greet-align.test.js`、mala-clock-in `tests/line-hub-apv-notify.test.js` 最後一段。
**退回**：revert 對應 PR；不影響已發出的 LINE。

## L. 名單專屬模式（v1.4，2026-12-24）：只有名單上的人收私訊，其他主管一律不發
**動機**：主管 12/24「其他主管不主動收到訊息」。J 節之後名單上的人是每天 07:00 一則，名單外的簽核主管仍在 08:00–21:59 即時收；現在要的是名單外完全不發。
**開關**：mini `.env` 的 `APV_LINE_NOTIFY_EXEC_ONLY`（node 端 jobs 讀的鍵，**不是** `GAS_PROP_` 屬性；恰好 `1` 才開，沒設或其他值＝以前的行為逐字不變）。要同時開著 `APV_LINE_NOTIFY_ON=1` 與 `APV_EXEC_NOTIFY_EMPS`。
**開著時（mini）**：每輪 claim 一律帶 `execOnly:true`（08:00–21:59 與 06:45 起的名單時段都是）→ 名單外的人不建列、不判 gone、不選、不送；名單上的人與原本相同（時段彙整、錯過補發、出勤、招呼語、`APV_EXEC_FORM_INSTANT=1` 的即時）。名單沒設或解析後是空的＝**不發任何人**（log 一行、health 多 `apv_exec_only_empty`），不會變回全發。
**平台三處（`ApprovalNotify.gs`，其餘逐字不變）**：
1. claim 的 execOnly 分支改成「清名單上的人 120 天前的終態列」（原本 execOnly 完全不清、分頁會一直變長）；名單外的列仍一個字不動。沒帶 execOnly 時行為與改前逐字相同。
2. 新函式 `apvNotifySeed_(nowMs, opts)`（jobs 專用、不進分派表）：名單外的人「現況已在等」的鍵——沒列就建成 `seeded`、列是 `pending` 或可復活的 `gone` 就改 `seeded`；不碰名單上的人、`sending`、`sent`、`gone_sending`；分頁沒建＝不做。回 `{ok:true, seeded:n}`。
3. preview 認 `opts.execOnly===true`（dry 只算名單上的人）。
**關回去不爆發**：關掉後分頁已存在、名單外的人又沒有列，若直接恢復正常 claim，這些人所有在等的單會被當新鍵、1 分鐘後一次補發。所以 mini 在開著期間於 `<dataDir>/apv-notify-execonly.json` 留記號；關掉後第一輪、第一次正常 claim **之前**先呼叫 `apvNotifySeed_`，成功才刪記號、才恢復正常 claim（即使當下是 22:00–07:59 也先記，之後新來的單照一般規則發）。失敗（含平台還是舊版、沒有這個函式）＝這輪不 claim、不送，health 多 `apv_notify_seed`，下一輪再試。**部署順序：平台 .gs 先上、再開／關開關。**
**不補發的代價**：seed 到下一個正常 claim 之間來不及發的名單外新單（最多幾分鐘）也會被記為已處理，不會收到通知。
**舊列清理**：開著時由上面第 1 點的 claim 順手清名單上的人 120 天前的終態列（每輪最多 200 列）；名單外的人沒有列。
**限制**：`apv_notify` 分頁還沒建時 execOnly 什麼都不做（正式機分頁已存在）；全新環境要先關著跑一輪正常 claim 才會建。
**退回**：把 `APV_LINE_NOTIFY_EXEC_ONLY` 刪掉或改 0、重啟 dzy-platform（不在 03:20–04:50、08:00–11:00）。已發出的 LINE 收不回。
**測試**：dzy `test/apv-notify-execonly.mock.test.mjs`；dzy-minikit `test/apps/apv-notify-execonly.test.js`。
