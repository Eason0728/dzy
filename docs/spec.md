# 鼎兆元餐飲集團｜管理系統 — 規格（spec.md）

版本：v2 / 2026-08-14（已完成 Eason 確認。v2 異動：稽核拆成兩個模組＝首頁兩張卡片、店長隔離採「接受前端過濾」、平台後端立即建置、新增 `ns`／`backend` 兩個 manifest 欄位）
上一份：[requirements.md](./requirements.md) v3

---

## 1. 一張圖看懂

```
                     瀏覽器（eason0728.github.io/dzy/）
┌──────────────────────────────────────────────────────────────┐
│ 平台層 platform/                                              │
│   shell.js 開機・路由(#/模組/分頁)・導覽・掛載模組              │
│   auth.js  登入・session・can(權限碼)                          │
│   api.js   後端呼叫封裝＋回傳格式轉接                           │
│   ui.js    toast／loading／confirm／簽名板   ← 全系統唯一一份    │
│   fmt.js   日期／轉義／金額                  ← 全系統唯一一份    │
│   registry.js  ★模組清單（加模組唯一要改的檔）                  │
└───────────────┬──────────────────────────────────────────────┘
                │ ctx（身分・權限・api・ui・fmt・nav）
   ┌────────────┴────────────┬───────────────────────┐
   │ modules/audit/          │ modules/dorm/         │ (未來 modules/transfer/)
   │   manifest.js           │   manifest.js         │
   │   index.js  views/      │   index.js  views/    │
   └────────────┬────────────┴───────────┬───────────┘
                │                        │
┌───────────────┴────────┐ ┌─────────────┴──────────┐ ┌────────────────────┐
│ 稽核 Apps Script（不動）│ │ 宿舍 Apps Script（不動）│ │ 平台 Apps Script（新）│
│ 容器繫結稽核試算表      │ │ 獨立 script            │ │ 帳號・角色・權限      │
└────────────────────────┘ └────────────────────────┘ └────────────────────┘
```

殼外獨立頁：`sign.html`（員工簽約，token 免登入，不經平台層）。（2026-10-18 註記：dzy 內的 sign.html 副本已移除，簽約頁只在舊站 mala-dorm。）

## 2. 檔案結構

```
~/dzy/
├── index.html                  平台唯一入口
├── sign.html                   殼外：宿舍簽約頁（token）
├── platform/
│   ├── shell.js                開機、路由、導覽、掛載／卸載模組
│   ├── auth.js                 登入、session、can()
│   ├── api.js                  後端呼叫＋回傳轉接
│   ├── ui.js                   toast/loading/confirm/dialog/簽名板
│   ├── fmt.js                  date/datetime/roc/esc/money
│   ├── registry.js             ★ 模組清單
│   └── css/
│       ├── tokens.css          設計 token（唯一色票來源）
│       ├── base.css            排版基礎
│       └── components.css      共用元件樣式
├── modules/
│   ├── audit/  manifest.js  index.js  api.js  views/*.js  css/audit.css
│   └── dorm/   manifest.js  index.js  api.js  views/*.js  css/dorm.css
├── apps-script/platform/       新增：帳號權限後端（Code.gs / Auth.gs / Users.gs / Setup.gs）
├── assets/icons/*.svg
├── test/                       node 單元測試＋Playwright e2e
└── docs/                       requirements / spec / plan / task
```

## 3. 技術決策

| # | 決策 | 理由與代價 |
|---|---|---|
| S1 | **ES modules＋動態 `import()`** 載入模組 | 瀏覽器原生、零建置、真封裝（不靠全域變數）；加模組只改 `registry.js`。代價：本機測試必須跑 http server（不能 `file://`），沿用既有 `.command` 腳本即可。備案：若日後遇到相容問題，退回「動態建立 `<script>` ＋全域註冊」，`registry.js` 介面不變 |
| S2 | **Hash 路由** `#/<模組>/<分頁>` | GitHub Pages 是純靜態，hash 不需要 404 rewrite，重新整理不會 404。例：`#/audit/ops`、`#/dorm/list` |
| S3 | **平台代管既有系統的通行碼**（見 §6.3；2026-10-12 起改由 Mac mini 代轉，瀏覽器拿不到通行碼） | 既有兩支後端**一行都不用改**，完全滿足 §0 鐵規。使用者不再知道通行碼，離職只要停用帳號、不必換碼（代轉上線後才真正成立，且上線後須換一次舊碼，見 §6.3） |
| S4 | 所有後端呼叫用 `POST` ＋ `Content-Type: text/plain` | 沿用稽核既有做法，避開 CORS preflight（Apps Script 對 OPTIONS 回應不完整） |
| S5 | Session 用 **無狀態簽章 token**（HMAC-SHA256），有效期 7 天 | 後端不必存 session 表；停用帳號的即時性靠每次呼叫查一次 `active` 旗標補上 |
| S6 | 密碼用 **每帳號隨機 salt ＋ SHA-256 迭代 10,000 次** | Apps Script 沒有 bcrypt／PBKDF2；配合「帳號僅內部發放＋錯誤 5 次鎖 15 分鐘」對內部系統足夠。**明碼永不落地** |
| S7 | 舊 repo `mala-audit`／`mala-dorm` **永久保留、不轉址** | 已發出的簽約 token 連結指向舊網址，轉址風險不對稱。舊站是靜態頁、呼叫同一支後端，零維護成本 |

## 4. 共用契約（逐字元定義——這節是跨任務對帳的正本）

> 教訓來源：2026-07-18 mala-leadfinder 因為契約只寫語意、沒寫格式，兩個平行任務各自「符合契約」卻對不上。本節所有格式都給正規式＋範例。

### 4.1 模組代號 `moduleId`、命名空間 `ns`、後端代號 `backend`

三個代號都用同一個格式：`^[a-z][a-z0-9-]{1,19}$`

| 欄位 | 是什麼 | 本期實際值 |
|---|---|---|
| `moduleId` | 一張首頁卡片＝一個模組。同時是資料夾名與路由第一段，全系統唯一 | `audit-ops`、`audit-stock`、`dorm` |
| `ns` | 權限命名空間。**多個模組可共用同一個 ns** | `audit`（前兩個模組共用）、`dorm` |
| `backend` | 對應哪一支 Apps Script／哪一組通行碼 | `audit`（前兩個模組共用）、`dorm` |

> 為什麼要拆出 `ns` 與 `backend`：Eason 2026-08-14 指定稽核在首頁要顯示**兩張卡片**（營運稽核表、月初盤點抽查），
> 但它們共用同一支後端與同一組權限。若強制「權限碼前綴＝moduleId」，就會被迫把權限與通行碼複製兩份。

**約束（2026-08-14 補，實作 §5.2 時發現的地雷）**：`backend` 必須等於 `ns`。
理由：後端下發通行碼時，是拿 `backend_id` 當前綴去查使用者有沒有 `<backend_id>.write` ／ `<backend_id>.read`。
兩者一旦不同，查到的權限碼永遠不存在，結果是**安靜地不發碼**——模組看起來載入正常，只有呼叫後端時才失敗，很難查。
本期三個模組都符合（`audit`／`audit`／`dorm`）。`manifest-check.js` 對 `backend !== ns` 一律判為
**驗證錯誤、該模組不上架**（2026-08-15 對抗審查後由「只發警告」改成錯誤——只警告等於允許違規上線，
而失敗長相是「模組載入正常、只有呼叫後端才失敗」，最難查的那一種）。
真的需要兩者不同時，要先改 §5.2 的下發邏輯並在 `module_secrets` 加對照欄，不要只改 manifest。

### 4.2 權限碼 `perm`

- 格式：`^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){1,2}$`（兩段或三段，點分隔）
- 第一段固定等於某個 `ns`，或平台自身的 `platform`
- 範例（本期全部權限碼，只有這些）：

| 權限碼 | 意思 |
|---|---|
| `audit.read` | 看稽核報表（全節點） |
| `audit.read.own` | 只看自己節點的稽核結果 |
| `audit.write` | 填稽核單、送出 |
| `dorm.read` | 看合約清單 |
| `dorm.write` | 建單、發連結、點交、終止 |
| `platform.users` | 人員管理 |

- 萬用字元：僅 `*` 一種，代表全部權限，只給 `admin` 角色。

### 4.3 角色 `role` 與角色→權限對照

- `role` 格式：`^[a-z]{3,12}$`
- 本期五個角色（存於平台試算表 `roles` 分頁，可改不必動程式）：

| role | 中文 | perms |
|---|---|---|
| `admin` | 系統管理者 | `*` |
| `manager` | 部門主管 | `audit.read`, `dorm.read`, `dorm.write` |
| `accountant` | 會計 | `audit.read`, `audit.write` |
| `storelead` | 店長 | `audit.read.own` |
| `staff` | 員工 | （不發帳號，保留代號） |

### 4.4 節點代號 `node`

沿用稽核既有代號，不得自創：

| node | 中文 |
|---|---|
| `sxl-gf` | 麻的小辛辣 光復店 |
| `ck` | 中央廚房 |
| `mzt-gf` | 墨竹亭 光復店 |
| `mzt-js` | 墨竹亭 金山店 |
| `mzt-lzl` | 墨竹亭 六張犁店 |
| `''`（空字串） | 不限節點（總部角色用） |

**2026-10-26 擴充（全資料審查 A-14，Eason 選「開放所有啟用中的門市」）**：除了上表 5 家，權限設定「店別對照」（`perm_store_map`）裡、所屬門市在組織設定仍啟用的稽核店代碼（例：會計在門市管理新增的 `st-01`）也可以當節點。`listUsers` 回 `data.nodes`（`[{value,label}]`，label＝門市名）給人員管理的下拉；`saveUser` 以同一份清單驗證。門市停用後該代碼不能再新設，但已設好的舊帳號節點不動、改其他欄位不受影響。新門市要能指派系統帳號：會計在門市管理新增 → 人資在組織設定新增門市 → 人資在店別對照對應上稽核店代碼。

### 4.5 模組 manifest（每個模組必須 default export 這個物件）

```js
// modules/audit-stock/manifest.js
export default {
  id:      'audit-stock',              // 4.1 格式，全系統唯一
  ns:      'audit',                    // 權限命名空間（與 audit-ops 共用）
  backend: 'audit',                    // 用哪一支後端／哪一組通行碼
  name:    '月初盤點抽查',              // 顯示名，2–8 字
  desc:    '品項抽查 20 項＋金庫抽查',   // 卡片副標，一句話 ≤20 字
  icon:    'audit-stock',              // 對應 assets/icons/audit-stock.svg
  requires: ['audit.read', 'audit.read.own'],  // 任一符合即可進入本模組
  views: [                             // 模組內分頁；陣列第一個＝預設分頁
    { id: 'overview', name: '總覽',     requires: ['audit.read'] },
    { id: 'fill',     name: '稽核填寫', requires: ['audit.write'] },
    { id: 'report',   name: '報告',     requires: ['audit.read'] },
    { id: 'analysis', name: '異常分析', requires: ['audit.read'] },
    { id: 'my',       name: '我的門市', requires: ['audit.read.own'] }
  ],
  entry: () => import('./index.js')    // 動態載入模組本體
};
```

- `views[].id` 格式同 4.1；路由第二段就是它。
- 選填 `dept`：左側選單掛在哪個部門（代碼見 `platform/config.js` 的 `DEPARTMENTS`，＝org 分頁 dept 代碼）；不填＝排在首頁下面、不進部門（2026-10-16）。
- 使用者看不到 `requires` 不符的分頁；模組本身 `requires` 全不符則首頁不顯示這張卡片。

**本期三個模組的 manifest 摘要：**

| moduleId | ns | backend | 卡片名 | 分頁 |
|---|---|---|---|---|
| `audit-ops` | `audit` | `audit` | 營運稽核表 | overview／fill／report／my |
| `audit-stock` | `audit` | `audit` | 月初盤點抽查 | overview／fill／report／analysis／my |
| `dorm` | `dorm` | `dorm` | 宿舍合約 | list／create／handover |

`audit-ops` 與 `audit-stock` 共用 `modules/audit-shared/api.js`（見 §6.4），
所以雖然是兩張卡片，`getAll` 只會被呼叫一次。

### 4.6 模組本體（`index.js` 必須 default export 這個物件）

```js
export default {
  mount(el, ctx)   { /* 畫進 el；回傳 unmount 函式或 undefined */ },
  unmount()        { /* 選填：清事件、清計時器 */ },
  badge(ctx)       { /* 選填：回 Promise<number|null>，首頁卡片與側邊欄的待辦數字 */ },
  alerts(ctx)      { /* 選填：回 Promise<Array<{level,text,view?,params?}>|null>，首頁「待辦與異常」的提醒列 */ },
  onRoute(ctx)      { /* 選填：同一個模組內分頁或 params 變動時，殼呼叫一次 */ }
};
```

- `badge()` **必須由模組自己算**，平台層不得內建任何業務邏輯（這是分層成不成立的判準）。
- `badge()` 回 `null` 或拋錯 → 卡片不顯示數字，不得讓首頁壞掉。
- `badge()` 逾時上限 5 秒，逾時視同 `null`。
- **讀不到要拋錯，不要回 `null`（2026-11-10）**：首頁有「上次件數」時，殼把「正常回 `null`」當成沒有待辦、會把上次的數字拿掉；逾時或拋錯才算「這一輪沒讀到」，舊數字留著標「未更新」。模組讀不到後端、或後端還在統計時回 `null`，畫面就等於顯示「沒有待辦」。考勤管理已照這條改（讀不到不可當成 0）；讀得到、真的沒有待辦時回 `0`。
- `alerts(ctx)`（2026-10-11 新增，首頁改成跟門市營運系統一樣的「待辦與異常」）：
  - 每項 `{ level: 'error'|'warn'|'info', text, view?, params? }`；首頁每個模組一組，一項一列，
    點了導到 `#/<模組>/<view>?<params>`。`view` 不存在或沒權限 → 退回第一個有權限的分頁。
  - 判斷「什麼算異常」**一律由模組自己算**（同 badge 的分層判準）；殼只負責畫。
  - 回 `null`、不是陣列、拋錯或逾時（同 5 秒）→ 該組顯示「暫時讀不到」，其他組照常。空陣列 → 「沒有待辦」。
  - 例外（2026-12-10）：**正常回 `undefined`** → 這一次當作模組沒實作 `alerts()`（見下一點），不顯示「沒有待辦」也不顯示「暫時讀不到」。
    給「模組本身還有別的功能、沒有提醒不等於沒有待辦」的模組用（目前只有營運工具）；其他模組回 `null`／空陣列的意思不變。
  - 沒實作 `alerts()` 的模組：有 badge 數字就顯示一列「N 件待處理」，否則顯示模組說明當捷徑。
  - 一組最多 8 列，多的收成「還有 N 項」。
  - **選填 `sub`、`tags`（2026-12-15，首頁「今天要處理的事」）**：每項可另給 `sub`（副標，灰色小字，最多 60 字、過長截斷加「…」）與 `tags`（小標籤字串陣列，最多 12 個、每個最多 10 字、過長截斷）。
    沒給（或清洗後是空的）＝跟以前完全一樣；舊外觀（沒有 `data-ui="new"`）不畫這兩個欄位。新外觀首頁依「已逾期／今天／這週／提醒」分段計件數（`when`／`due`／`level`，見 platform/todo.js），**件數＝清單上的行數**，
    所以模組要把「同一家店、同一種提醒」合成一項再回（營運工具巡檢的合併做法見 modules/storeops/index.js `ckRows`）；新外觀首頁不分頁截列（不收成「還有 N 項」）。
- `onRoute(ctx)`（2026-08-15 對抗審查後新增，修正原本「同模組換分頁，模組收不到通知」的缺陷）：
  同一個模組內切分頁或 query 改變時（例如稽核模組四到五個分頁互切），殼會先原地更新這個
  模組已經拿到的那個 `ctx` 物件（見 §4.7 的 `viewId`／`params`），再——如果模組有實作這個
  選填方法——呼叫一次 `onRoute(ctx)`，讓模組知道現在在哪個分頁、不必自己去讀
  `location.hash`（那等於繞過平台介面）。
  - 首次掛載（`mount()`）本身不會額外觸發 `onRoute()`；`onRoute()` 只在「模組已經掛著、
    使用者在模組內切換」時才呼叫。
  - `onRoute()` 拋錯只記到 console，不影響殼、不會把首頁弄壞。
  - 沒有實作 `onRoute()` 的既有模組（例如本期 T1 已完成的 `modules/users`）行為完全不變——
    殼只是「有實作才呼叫」，不是每個模組都得補這個方法。

### 4.7 `ctx`（平台交給模組的唯一介面，模組不得碰 ctx 以外的平台內部）

```js
ctx = {
  user:   { id: 'u001', name: '王小明', role: 'storelead', node: 'sxl-gf' },
  auditScope: ['sxl-gf'],                       // 後端 audit_scope：'all'｜'none'｜店別代碼陣列｜null（舊後端）；稽核店清單用它，沒有才退回 user.node
  can:    (perm) => boolean,                    // 例 ctx.can('audit.write')
  api:    { call(moduleId, action, payload) },  // 見 4.8
  ui:     { toast, loading, confirm, dialog, signaturePad },
  fmt:    { date, datetime, roc, esc, money },
  nav:    (viewId, params) => void,             // 模組內換分頁
  viewId: 'overview',                           // 目前分頁 id；見下方說明
  params: { },                                  // 由路由 query 帶入
  titleCode: () => Promise<string>,             // 登入者主要職稱代碼（例 'ceo'），共用側邊欄那一次 myProfile、不多發請求；系統帳號或讀不到＝''。舊殼快取可能沒有，呼叫前先檢查（2027-01-02）
  refreshBadges: () => void                     // 模組在自己做完會改變待辦數字的動作後呼叫；只重讀自己的數字與提醒，見下方說明
}
```

**`refreshBadges()`（2026-12-31）**：背景重讀**自己這個模組**的 `badge()`／`alerts()`（別的模組完全不碰），不等它、沒有回傳值；舊殼快取可能沒有這個方法，呼叫前先檢查。
- **只寫讀到的**：逾時、拋錯、`alerts()` 回 `null` 時，畫面原有的數字與提醒留著，不換成「讀不到」。
- **`badge()` 回 `null` 而 `alerts()` 還有項目，不清數字**（分不出沒有待辦還是讀不到）；回 `0` 才清。所以「沒有待辦、但 `alerts()` 還有別的項目」時，`badge()` 要明確回 `0`。
- **會呼叫這個方法的模組，`alerts()` 讀到空陣列就必須等於沒有待辦**：叫過之後，`badge()` 回 `null` 且 `alerts()` 是空陣列一律當 `0`（之後進首頁的讀取也是），側欄舊數字會清掉。
- 重算跟別輪讀取重疊時（重算之前就開始的一般讀取晚到、或兩次重算交錯），件數與提醒各自以較新、讀到東西的那一輪為準。重算之後才開始的兩輪一般讀取彼此重疊，照一般讀取原本的行為（後到的寫入），下一輪讀取會修正。

`user.id` 格式：`^u[0-9]{3,6}$`，範例 `u001`。

**`viewId`（2026-08-15 對抗審查後新增）**：目前分頁的 `id`（格式同 §4.1）。修正的缺陷是：
原本 `ctx` 完全沒有分頁狀態，同模組內換分頁時模組拿不到通知，只能自己去讀
`location.hash`——那等於繞過平台介面，分層從另一個方向破掉；Phase 2 稽核模組有四到五個
分頁，這個洞一開工就會撞上。

- `mount(el, ctx)` 拿到的 `ctx.viewId` 是掛載當下那一頁。
- 同一個模組內換分頁或 query 改變時，殼會**原地更新同一個 `ctx` 物件**的 `viewId` 與
  `params`——**不是換一個新物件**：模組可能已經把 `ctx` 存起來（例如存進閉包或模組內的
  狀態變數），換新物件會讓模組手上那份變成過期的舊資料。同一次變動之後，若模組有實作
  §4.6 的 `onRoute(ctx)`，殼會呼叫它一次；沒實作就只是這個物件的欄位悄悄改了值，模組下次
  自己讀 `ctx.viewId`（例如某個使用者互動觸發時）會看到新值。
- `badge(ctx)` 呼叫時不對應任何已掛載的分頁（首頁卡片載入 badge 時，模組根本還沒 mount），
  這種情況下 `ctx.viewId` 固定是 `null`。

### 4.8 後端呼叫與回傳（三支後端一律長這樣）

**送出**（`POST`，`Content-Type: text/plain`）：

```json
{"action":"getAll","token":"<平台 token>","payload":{"year":"2026"}}
```

**回傳**（平台 `api.js` 轉接後，模組看到的一定是這個形狀）：

```json
{"ok":true,"data":{ }}
{"ok":false,"error":"通行碼錯誤"}
```

- 稽核既有回傳 `{ok:true, config, items, records, ...}` → 轉接層包成 `{ok:true, data:{config, items, records, ...}}`
- 宿舍既有回傳 `{ok:true, contract_id, token, ...}` → 同樣包進 `data`
- 失敗回應：`{ok:false, error}`；**後端若還回了其他欄位，一律原樣放進 `data`**（2026-08-15 修）。
  原因：宿舍後端的「床位重複」是軟性警告——`{ok:false, warn:'床位重複', message:'…確定要建立嗎？'}`，
  連 `error` 欄位都沒有。只留 `error` 會讓既有的「確認後強制建立」流程整個消失，
  而且畫面只顯示「請求失敗」。訊息取用順序：`error` → `message` → 通用字。
- **轉接只在平台 `api.js` 一處做**，模組內不得再判既有格式。

**併請求 batchRead（2026-11-10，首頁少等；開關 `config.js HOME_FAST`／`?homefast=1`，預設關）**：
- 後端 `batchRead {items:[{action,payload}]}`（1～20 筆）→ `{ok:true,data:{results:[…]}}`，results 一對一同序、每格就是該 action 單筆會回的東西；每筆用同一個 token、經 `dispatchAction_` 各自驗權限、各自 try/catch。
- 只收白名單 `CODE_BATCH_READ_ACTIONS`（＝前端 `platform/dryrun.js BATCH_READ_ACTIONS`，逐字一致）：首頁 badge()／alerts() 會用到、純讀取、呼叫鏈內沒有 `UrlFetchApp`。白名單外、寫入、巢狀 batchRead 只讓那一筆回「不支援的操作」。
- 前端 `api.js`：同一輪（約 80 毫秒）發出的白名單 platform 讀取併成一次；相同讀取去重；寫入與代轉 ns 永遠不併；整批失敗退回逐筆送並暫停併 5 分鐘。模組程式零改動。
- 首頁「上次件數」（`platform/home-cache.js`，key `dzy.u.<user id>.home_badges`）只存 badge 數字，登出清除。

### 4.9 路由字串

- 格式：`#/<moduleId>/<viewId>?<key>=<value>&...`
- 範例：`#/audit/stock?node=sxl-gf&month=8`、`#/dorm/list`、`#/home`（首頁）
- 路由不合法、或權限不足 → 導回 `#/home` 並 toast「沒有權限」。

### 4.10 `ctx.ui` 與 `ctx.fmt` 的逐字元簽章

多個平行任務都會用到這兩組，所以簽章寫死在這裡，任何一方都不得自行加參數或改回傳型別。

```js
ui.toast(message, type)        // type: 'ok' | 'warn' | 'danger' | 'info'（預設 'info'）→ void
ui.loading(on)                 // on: boolean → void。可重入，內部是計數器：
                               // 呼叫 N 次 true，就要呼叫 N 次 false 才真的關閉。
                               // 理由：兩支非同步請求同時進行時，先回來的那支不該把畫面的載入中關掉。
                               // （2026-08-14 修正：本行原本寫成「兩次 true 一次 false 就關」，語意與計數器相反，
                               //   由 T1-3 執行者回報矛盾後更正。）
ui.confirm(message)            // → Promise<boolean>（取消為 false）
ui.dialog({ title, body, actions })
                               // body: 字串（自動轉義）或 DOM 元素（原樣放入，可含輸入欄位）
                               //   ——2026-08-14 補：原本只吃字串，做不出「帶表單的對話框」，
                               //   模組只好自己刻彈窗，正是本專案要消滅的重複。
                               //   放 DOM 元素時，裡面的使用者資料要由呼叫端自己先 esc()。
                               // actions: [{ label, value, variant }]，variant: 'primary'|'secondary'|'danger'
                               // → Promise<value>；使用者關掉或按 Esc → Promise<null>
ui.signaturePad(canvasEl)      // → { isEmpty(): boolean, toDataURL(): string, clear(): void }

fmt.date(d)                    // → 'YYYY-MM-DD'
fmt.datetime(d)                // → 'YYYY-MM-DD HH:mm:ss'
fmt.roc(d)                     // → '民國 YYY 年 M 月 D 日'
fmt.esc(s)                     // → HTML 轉義字串
fmt.money(n)                   // → 千分位字串，例 '1,234'
```

共同規則：**輸入無效（null／undefined／空字串／非法值）一律回空字串或安全的預設值，絕不拋例外、絕不顯示 `Invalid Date`。**
UI 元件一律使用 `platform/css/components.css` 既有的 class，不得自行內嵌樣式或新增色碼。

## 5. 平台後端（新增，`apps-script/platform/`）

### 5.1 試算表「鼎兆元管理系統｜帳號權限」

| 分頁 | 欄位（逐字元、順序即欄序） |
|---|---|
| `users` | `id`／`username`／`name`／`role`／`node`／`salt`／`hash`／`active`／`created_at`／`last_login_at` |
| `roles` | `role`／`name_zh`／`perms`（逗號分隔權限碼） |
| `module_secrets` | `backend_id`／`level`／`secret`（既有系統的通行碼，僅後端讀取） |
| `login_log` | `at`／`username`／`ip_hash`／`result`（`ok`／`bad_password`／`locked`／`disabled`） |

- `active`：`TRUE`／`FALSE`（大寫布林）
- `created_at`／`last_login_at`／`at`：`YYYY-MM-DD HH:mm:ss`（台北時間，欄位鎖文字格式）
- **`hash`、`salt`、`secret` 三欄永不出現在 repo、永不回傳給前端以外的用途**

### 5.2 API actions

| action | payload | 回傳 data | 需要權限 |
|---|---|---|---|
| `login` | `{username, password}` | `{token, user, perms}`（2026-10-12 起不再有 `secrets`） | — |
| `me` | `{}`（token 在外層） | `{user, perms}`（同上） | 有效 token |
| `listUsers` | `{}` | `{users:[…]}`（不含 salt/hash） | `platform.users` |
| `saveUser` | `{id?, username, name, role, node}` | `{id}` | `platform.users` |
| `setActive` | `{id, active}` | `{}` | `platform.users` |
| `resetPassword` | `{id, newPassword}` | `{}` | `platform.users` |
| `listRoles` | `{}` | `{roles:[{role, name_zh, perms:[...]}]}` | `platform.users` |

> `listRoles` 是 2026-08-15 對抗審查後新增的：角色清單原本硬編碼在人員管理模組裡，
> 與「roles 分頁可設定、加角色不改程式」互相矛盾——在試算表加一個角色，UI 認不得。
> 角色一律由後端讀 `roles` 分頁回傳。節點代號 2026-10-26 起也改由後端回傳（`listUsers` 的 `data.nodes`，見 §4.4）；
> 前端硬編碼的五個只當後端還沒更新時的退路。

**密碼長度規則（2026-08-15 補）**：`saveUser` 新增帳號與 `resetPassword` **都**必須檢查
`newPassword`／`password` 至少 8 個字元。原本只有 `resetPassword` 檢查，
直接呼叫 API 就能繞過前端建立一位數密碼的帳號——**前端驗證不是安全機制**。

**錯誤訊息規則（2026-08-15 補）**：`doPost` 捕捉到未預期例外時，回前端一律是通用訊息
（例「系統忙碌中，請稍後再試」），細節只寫進伺服器端記錄。原本把 `err.message` 原文送出去，
會洩漏分頁名、函式名這類內部結構。

- ~~`secrets`~~：**2026-10-12 起 login／me 不再下發任何通行碼**（改由 Mac mini 代轉，§6.3）。
  過渡期例外：ScriptProperties `LEGACY_SECRETS`＝`'1'` 時 login／me 照舊回 `secrets`（只為換版期間的舊 JS；預設不回，部署順序見 §6.3）。
- 選碼規則沿用（現在只在代轉時用，`Auth.gs pickSecretFor_`）：有 `<ns>.write` 才用 `level=write` 的碼，
  只有 `read`／`read.own` 一律用 `level=read` 的碼。
- `proxyAuthorize_(token, ns, action)` 是**全域函式、不在 doPost 分派表**，只給 mini 執行器在佇列內直接呼叫（§6.3）。
- 登入失敗 **3 次** → 該 `username` 鎖 15 分鐘，回 `{"ok":false,"error":"嘗試次數過多，請 15 分鐘後再試"}`。
  （Eason 2026-08-14 指定「給連續輸入三次錯誤的機會」，門檻由 5 改為 3。
  前端 `platform/views/login.js` 的 `THROTTLE_AFTER_FAILURES` 必須同步，兩邊不一致會出現
  「畫面還讓你按、後端已經鎖了」的錯亂。）

### 5.3 token 格式（逐字元）

`<base64url(payload)>.<base64url(hmac_sha256(payload, SECRET))>`

payload 為 JSON：`{"u":"u001","r":"storelead","n":"sxl-gf","e":1755264000}`（`e`＝到期 Unix 秒）
SECRET 存 Apps Script 的 Script Properties，**不進 repo**。

## 6. 三個關鍵機制

### 6.1 開機流程

1. `index.html` 只有一個 `<div id="app">` 與一支 `<script type="module" src="platform/shell.js">`
2. `shell.js` → `auth.restore()` 讀 localStorage token → 有效就 `me` 換取最新身分，無效就顯示登入頁
3. 登入後 `registry.js` 逐一 `import()` 各模組的 `manifest.js`（只載 manifest，很輕）
4. 依 `can(requires)` 過濾出「這個人能用的模組」→ 畫首頁卡片 → 各卡片非同步跑 `badge()`
5. 點卡片 → 路由變 `#/audit/ops` → `manifest.entry()` 才真正載入模組本體 → `mount(el, ctx)`

**加第三個模組要改的檔案：只有 `registry.js` 一行。** 這就是驗收條件那一條的實作依據。

### 6.2 導覽兩層

- 第一層（平台）：模組之間切換。手機＝底部列，桌機＝左側欄。
- 第二層（模組）：模組內分頁切換，由 `manifest.views` 動態產生——**這正是稽核 `js/app.js:163 renderNav()` 現在的做法，往上提一層而已**，既有邏輯可直接沿用。

### 6.3 平台代管通行碼（S3 的細節）——2026-10-12 起改為 Mac mini 代轉

> 2026-10-12 Eason 拍板：瀏覽器不再拿到舊後端通行碼。稽核、宿舍舊 Apps Script 後端**一行不改**。
> 契約正本：`~/dzy-minikit/apps/dzy-platform/PROXY.md`（第 2 節 `proxyAuthorize_`、第 3、4 節前端改法）。

```
瀏覽器 POST <平台主機>/platform/proxy   text/plain：{token, ns:'audit'|'dorm', action, payload}
      ↓                                  （payload 原樣；瀏覽器沒有、也不送 code／pass）
mini 執行器（kit/runner/proxy.js）：限流 → 在途上限 → 佇列內呼叫 Code.gs 全域函式 proxyAuthorize_
      ↓  proxyAuthorize_：驗 token（每次重查 active、token_after、同仁認領閘門，同 me）
      ↓                   讀清單外的 action 一律要 <ns>.write；選碼；店長回 filterNode
mini 佇列外帶通行碼打舊後端（網址在 mini .env：PROXY_URL_AUDIT／PROXY_URL_DORM）
      ↓  filterNode 不是 null → 裁成只剩自己節點（proxy-hook.js，規則＝前端 filterOwnNode_）
      ↓  回應中含通行碼子字串的值一律換成 [REDACTED]（例外：dorm 的 pdf_b64，見下）
回 200＋舊後端原本的扁平 JSON（前端 transformResponse_ 照用；前端裁切留著當第二道）
```

- **讀清單**（`Auth.gs PROXY_READ_ACTIONS`＝`platform/dryrun.js READ_ACTIONS` 的 audit／dorm，兩邊要一起改，
  `test/proxy-authorize.test.mjs` 有比對）：audit `getAll`；dorm `rooms`／`list`／`contract`／`handover`。其餘一律算寫入。
- **寫入白名單**（`Auth.gs PROXY_WRITE_ACTIONS`＝`platform/dryrun.js WRITE_ACTIONS`，同樣兩邊一起改、測試比對；不在表內一律 FORBIDDEN）：
  dorm `create`／`terminate`／`handoverCreate`／`handoverSign`／**`handoverPdf`**。
  `handoverPdf`（2026-10-26，宿舍後端 @19 起）＝點交完成後在現場把點交單 PDF 交給同仁：只讀、不改資料，但內容含同仁姓名、賠償與簽名，
  所以比照寫入要 `dorm.write`（試跑模式下鎖鈕不送出）。後端只給已簽且有 PDF 的點交單、≤8MB，回 `{name, mime, pdf_b64}`；
  前端 `modules/dorm/views/handover.js`：觸控手機走系統分享選單＋「直接下載」，電腦直接下載。
  mini 代轉的通行碼遮蔽對 dorm 的 `pdf_b64` 例外（app.json `backends.dorm.redactSkipKeys`，只放過 `JVBERi0` 開頭的純 base64），
  否則 PDF 內容碰巧含通行碼子字串會被換成 `[REDACTED]`、檔案壞掉。
- **HTTP 狀態 → 前端訊息**（`platform/api.js`）：401 登入已失效（清本機 token、回登入頁，**不打後端 logout**）／
  403 沒有權限／429・503 系統忙碌／504 舊系統回應逾時／502 舊系統暫時無法連線／501 代轉尚未啟用。逾時 35 秒。
- `sign.html`（簽約頁，簽署人只有簽約 token、本來就不帶通行碼）照舊直接打宿舍舊後端，不經代轉。
- **「離職只要停用帳號、不必換碼」現在才真的成立**：停用帳號後下一次代轉立刻 401，瀏覽器手上也沒有碼可以拿去開舊網址。
  **但代轉上線後必須換一次舊碼**（稽核、宿舍舊後端的設定值與 `module_secrets` 同步換新）：
  上線前通行碼已下發到各瀏覽器記憶體、可能被抄走，不換等於舊碼還在外面。換碼後，舊碼才真正收回。
- 既有後端的 `REQUIRE_PASSCODE` 開關維持 `true`，不動。
- **部署順序**（2026-10-12 GPT 複審第 1 條，取代原本「前端→緊接平台後端」的順序；那個順序中間必有一段新前端 501 或舊前端壞掉）：
  1. mini `.env` 填 `PROXY_URL_AUDIT`／`PROXY_URL_DORM` 與 `GAS_PROP_LEGACY_SECRETS=1`（app.json `props` 須列 `LEGACY_SECRETS`）→ 重啟。
  2. 同步新平台後端（`sync-gas.sh dzy-platform`→mini pull→重啟）：旗標＝1，login／me 照舊回 secrets，**新舊前端都能用**。
  3. push 前端（新前端不讀 secrets，稽核／宿舍一律走代轉）。
  4. 實測稽核（店長、會計）與宿舍（主管）；大家 Cmd+Shift+R。
  5. 大家重整完 → 刪掉 `LEGACY_SECRETS`（`.env` 刪那行→重啟），login／me 不再回 secrets。
  6. 最後換稽核、宿舍舊碼（舊後端設定值與 `module_secrets` 同步換新）。旗標沒刪之前換碼＝新碼又被下發。

### 6.4 兩張稽核卡片、一次後端呼叫

`audit-ops` 與 `audit-stock` 是兩個獨立模組（首頁兩張卡片），但共用一支後端。
若各自呼叫 `getAll`，同一份資料會被抓兩次。解法是一個共用的資料提供者：

```
modules/audit-shared/api.js
  getAll(ctx) →  記憶體快取，TTL 60 秒，同時進來的呼叫合併成一次請求
  invalidate() → 任一模組送出稽核單後呼叫，讓下次重抓
```

- 兩個模組的 `index.js` 都 `import` 它；它是**模組層**的東西，平台層不認識它。
- 平台層對此零知情——這正是分層要成立的地方：模組之間要共用什麼，是模組自己的事。
- `badge()` 也走同一份快取，所以首頁兩張卡片的數字只花一次請求。

## 7. 店長只看自己節點（K6：已決定接受限制）

稽核後端 `getAll` 一次回全節點資料，且它不認識「節點權限」這件事。在**不動既有後端**的前提下（§0 鐵規）：

**做法**：平台 `api.js` 收到稽核回應後，若使用者權限只有 `audit.read.own`，**在轉接層就把非自己節點的資料裁掉**，
模組拿到的 `data` 本來就只有自己店。只有一處做過濾，模組與 view 不必知道這件事，不會漏網。

**已知且已接受的兩個限制**（Eason 2026-08-14 選定「接受，不做代理」，本節即為交付說明，不得省略）：

1. ~~這是前端過濾~~（**2026-10-12 已解除**：mini 代轉時就先裁好，瀏覽器網路紀錄裡只剩自己店；前端裁切留著當第二道）。
2. ~~平台會把稽核通行碼下發到瀏覽器~~（**2026-10-12 已解除**：login／me 不再下發，§6.3；
   上線前已下發過的舊碼要換掉才算收回）。

**「未來要真正擋住的路」已在 2026-10-12 做成**：Mac mini 代轉（§6.3），前端介面未改。

> 對應調整：requirements.md §10 該條驗收條件的措辭收斂為
> 「改網址參數拿不到別店資料；devtools 層級不設防，已知並接受」。

## 8. 樣式系統

`platform/css/tokens.css` 是唯一色票來源，模組不得自訂顏色常數：

```css
:root{
  --brand:#c8402c;         /* 鼎兆元紅 */
  --ink:#1c1a19; --muted:#6f665f; --line:#e2dbd4;
  --bg:#f7f4f1; --card:#fff;
  --ok:#2f6b3a; --warn:#b8860b; --danger:#b3261e;
  --radius:10px; --gap:12px;
  --shadow:0 1px 3px rgba(0,0,0,.06);
}
```

- 色票取自宿舍合約現用值（已是鼎兆元紅），稽核既有 `css/base.css` 的變數名對照後統一。
- 手機優先：基礎樣式寫手機版，桌機用 `@media (min-width:768px)` 加側邊欄。
- 設計方向：留白、單一主色、清楚層級。不加裝飾性圖樣。

## 9. 測試策略

| 層級 | 測什麼 | 工具 |
|---|---|---|
| 單元 | `can()` 權限判斷、manifest 格式驗證、`fmt` 工具、token 簽章驗證 | node，`test/*.test.js` |
| 單元（既有） | 稽核既有八支測試（format／api.mock／sampling／gas-core／gas-submit／gas-import／ops-format／gas-ops） | 原樣沿用，一支都不能少 |
| 整合 | 平台後端六個 action 的 mock 測試 | node |
| e2e | ①登入→首頁卡片正確 ②會計看不到宿舍 ③店長只看自己店 ④切模組不重載頁面 ⑤稽核既有八支 e2e ⑥宿舍建單→簽約→點交全流程 | Playwright（一次跑一支、間隔 20 秒，port TIME_WAIT 會衝突） |

**試跑模式（網址帶 `?dryrun=1`）**：`platform/dryrun.js` 在 `platform/api.js` 中央攔截，白名單外的寫入一律不送出（回 `{ok:true, dryrun:true}`）。
⚠ **試跑模式只保護管理系統本身**：用 iframe 嵌入的子系統（門市營運、考勤管理、排班管理、貨單核對、公告專區）自己打自己的後端，按送出會真的寫入；
這些模組在試跑模式下會在 iframe 上方顯示「試跑模式只保護管理系統本身；這個嵌入的子系統按送出會真的寫入，請勿送出」（入場券照常發，2026-10-28）。

**動工前置作業（強制，對應 R8）**：兩份正式試算表各另存一份副本，檔名加日期，截圖存證。

## 10. 上線與過渡

| 階段 | 動作 |
|---|---|
| 開發期 | 全程本機；後端只打測試資料；不 push 到會被員工看到的網址 |
| 內測 | 新 repo 先設 private 或用未公開網址，Eason 一人測 |
| 上線 | 建立 `Eason0728/dzy` public repo＋Pages；發帳號給會計與五位店長 |
| 過渡 | 舊網址 `/mala-audit`、`/mala-dorm` 原封不動繼續跑，兩軌並行至少一個月 |
| 收斂 | 確認沒人走舊網址後，舊站首頁改成「已搬家」提示；**`sign.html` 永久保留** |

期間發現的 bug：改新系統為主，舊站只在「會影響正式資料」時才同步修。

## 11. 已知取捨（我先決定，覺得不對請否決）

| # | 我的決定 | 代價 |
|---|---|---|
| T1 | 稽核的兩個區塊（營運稽核／盤點抽查）是**兩個獨立模組＝首頁兩張卡片**（Eason 2026-08-14 指定） | 要多做一層 `modules/audit-shared/api.js` 共用快取，避免 `getAll` 被呼叫兩次（§6.4）；並為此在 manifest 拆出 `ns`／`backend` 兩個欄位（§4.1） |
| T2 | 宿舍簽約頁 `sign.html` 留在殼外、不進平台 | 它是給沒有帳號的員工開的；硬塞進殼要在殼裡開一個免登入的洞，得不償失 |
| T3 | 第一版不做「忘記密碼」自助流程 | 密碼由系統管理者重設。五個人的系統，做自助流程不划算 |
| T4 | 不做操作稽核軌跡（誰在什麼時候看了什麼） | 只記登入紀錄。要做全軌跡得改既有後端，違反 §0 |

## 12. 確認紀錄（Eason 2026-08-14）

| 問題 | 決定 |
|---|---|
| 平台代管通行碼（§6.3） | **同意**。既有兩支後端一行都不用改（2026-10-12 Eason 再拍板：改由 Mac mini 代轉，瀏覽器不再拿到通行碼） |
| 店長隔離（§7） | **接受前端過濾的限制，不做代理後端**。限制內容已寫進 §7，屬交付說明的一部分 |
| 稽核卡片數（§11 T1） | **首頁兩張卡片**，因此拆成 `audit-ops`／`audit-stock` 兩個模組 |
| 新增雲端資源 | **現在建**：1 支 Apps Script ＋ 1 份 Google 試算表（帳號權限用） |

**規格確認狀態：已完成。** 下一份文件：`plan.md` ＋ `task.md`。

> 提醒：新建的 Apps Script 需要 Eason 在編輯器**手動執行一次函式完成 OAuth 授權**，
> 否則 web app 匿名存取會回 403「存取遭拒」——`clasp push`／`deploy` 都不會觸發同意畫面
> （教訓來源：dispatch-rules.md 第 5 節稽核系統那列）。這是 Phase 0 唯一需要 Eason 動手的事。

## 13. 2026-10-30 Eason「八條規則全部照推薦」（跨模組索引）

資料帶入測試與對抗驗證（2026-10-29～30）留下八個要 Eason 決定的題目，2026-10-30 全部照推薦。各題正本寫在各模組 spec，這裡只做索引：

| # | 題目 | 決定 | 正本 |
|---|---|---|---|
| 1 | 離職當天登記要不要當場踢掉 | 當場踢（last_day ≤ 台北今天＝視同停用；撤銷可重登；未來日期照舊等那天；每晚同步不變） | docs/personnel/spec.md §10 |
| 2 | 宿舍點交「正常＋未歸還」 | 維持「未歸還一律計價」，只補畫面說明 `#dorm-handover-items-hint` 與程式註解（modules/dorm/views/handover.js） | 本節 |
| 3 | 工時找不到核定人要不要提醒 | attUpperGaps 多回 `hours_items`，考勤首頁給人資主管／admin 多一條「N 位同仁的工時沒人核」 | docs/req-upper/spec.md §11 |
| 4 | 推算者到非主店打卡 | 照支援規則由打卡店店長→區經理…核；主店主管只看 | docs/att-support/spec.md §6 |
| 5 | 巡檢加分題封頂 | 每張表加分總額上限 +20（前端算分封頂、題目設定頁提示、後端擋明顯超額）；舊報告摘要不重算 | docs/inspection/spec.md §7 |
| 6 | 誰能作廢巡檢 | 新權限碼 `platform.insp-void`（不鎖碼、預設只給營運部）；canVoid／作廢照片可見性都改看它；上線後 admin 要再按一次「初始化營運巡檢」補規則 | docs/inspection/spec.md §7 |
| 7 | 巡檢分數捨入 | 維持舊站／scoring.js 的 `Math.round(x*10)/10`（68.95 在浮點裡→68.9）；只改測試 oracle | docs/inspection/spec.md §7 |
| 8 | 盤點抽查報告店別 | 單月報告與年度總表永遠同一家店（任一邊切店另一邊跟著；modules/audit-stock/views/report.js） | 本節 |
