/**
 * 鼎兆元管理系統｜平台後端 — 身分驗證（T1-4）
 * 對應 docs/spec.md §4.2 權限碼／§4.3 角色／§4.4 節點／§5.1 試算表／§5.2 API／§5.3 token 格式。
 *
 * 本檔只依賴 Setup.gs 已建立好的四個分頁（users／roles／module_secrets／login_log）與其欄序，
 * 不重新宣告 Setup.gs 已有的頂層常數（TAB_USERS／HEADERS…），避免兩個檔案部署在同一個
 * Apps Script 專案時撞名（GAS 的 const 在同一專案內跨檔共用同一個全域作用域，撞名會直接
 * 在執行期報錯）。因此下面的分頁名稱／欄序常數刻意用不同名字獨立宣告一份。
 *
 * ⚠ 密碼明碼、salt、hash、既有系統通行碼、HMAC 金鑰，一律不得寫死在本檔或任何 repo 內的檔案，
 *   一律從試算表或 Script Properties 讀取。
 *
 * 之後 T1-5（Code.gs）會把 doPost 收到的 action 分派到本檔的 handleLogin_ / handleMe_。
 */

// ── 分頁名稱與欄序（沿用 Setup.gs 的既有結構，見該檔 HEADERS）──────────
var AUTH_SHEET_USERS = 'users';
var AUTH_SHEET_ROLES = 'roles';
var AUTH_SHEET_SECRETS = 'module_secrets';
var AUTH_SHEET_LOG = 'login_log';

// users 分頁欄序（spec §5.1，逐字元、0-based index）
var AUTH_USERS_COL = {
  id: 0, username: 1, name: 2, role: 3, node: 4,
  salt: 5, hash: 6, active: 7, created_at: 8, last_login_at: 9,
  token_after: 10   // 2026-10-11 個人帳號管理：此時間（Unix 毫秒）以前簽發的 token 一律無效（docs/personnel/spec.md §4.1b）
};
var AUTH_USERS_COL_COUNT = 10; // 寫入既有十欄用；token_after 由 setTokenAfter_ 單獨寫
var AUTH_MSG_NOT_CLAIMED = '這個編號還沒開通，請按「第一次使用」';

// ── 參數 ─────────────────────────────────────────────────────────────
var AUTH_HASH_ITERATIONS = 10000;           // spec §5.6：SHA-256 迭代 10,000 次
var AUTH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // spec §5.3：token 有效期 7 天
var AUTH_LOGIN_FAIL_LIMIT = 3;              // spec §5.2：連續失敗 3 次鎖定（Eason 2026-08-14 由 5 改為 3）
var AUTH_LOGIN_TOTAL_LIMIT = 30;            // 2026-10-17 複驗：同帳號跨所有來源 15 分鐘內失敗 30 次 → 所有來源一起鎖
var AUTH_LOGIN_LOCK_SECONDS = 15 * 60;      // spec §5.2：鎖 15 分鐘
// 認得的手機（2026-10-25 全資料審查 MB-03，Eason 定 90 天）：登入成功時發一張手機憑證，之後這支手機不受「整個帳號鎖」影響
var AUTH_DEVICE_TTL_SECONDS = 90 * 24 * 60 * 60;
var AUTH_DEVICE_MAX = 512;                   // 憑證字串長度上限（實際約 120 字）；超過一律不認
// 2026-10-12 安全修補
var AUTH_USERNAME_MAX = 64;                 // 帳號 trim 後 1–64 字，超過直接回通用錯誤、不碰 cache／表
var AUTH_LOG_MAX_ROWS = 5000;               // login_log 只留最新 5000 列（不含表頭）
var AUTH_IP_FAIL_LIMIT = 30;                // 同一來源（ipHash）15 分鐘失敗 30 次 → 該來源鎖 15 分鐘
var AUTH_IP_WINDOW_SECONDS = 15 * 60;
var AUTH_GLOBAL_FAIL_LIMIT = 300;           // 取不到 ipHash 時的全域桶：15 分鐘失敗 300 次 → 失敗訊息加「請稍後再試」
var AUTH_GLOBAL_WINDOW_SECONDS = 15 * 60;
var AUTH_MSG_SLOW_DOWN_SUFFIX = '，請稍後再試';

// login_log 允許的 result 值（spec §5.1，逐字元，不得自創）
var AUTH_LOG_OK = 'ok';
var AUTH_LOG_BAD_PASSWORD = 'bad_password';
var AUTH_LOG_LOCKED = 'locked';
var AUTH_LOG_DISABLED = 'disabled';

// 回前端的錯誤訊息。只有鎖定訊息是 spec 逐字規定，其餘文字可自訂。
var AUTH_MSG_LOCKED = '嘗試次數過多，請 15 分鐘後再試'; // spec §5.2 逐字
var AUTH_MSG_BAD_PASSWORD = '帳號或密碼錯誤';
var AUTH_MSG_DISABLED = '帳號已停用';
var AUTH_MSG_NOT_IN_STAFF = '此帳號不在同仁名單，請聯絡人資';
var AUTH_MSG_INVALID_TOKEN = '登入已失效，請重新登入';

// ============================================================
// 1. 密碼雜湊（spec §5.6）
// ============================================================

/**
 * hashPassword_(pw, salt) → base64 字串
 * SHA-256 迭代 10,000 次：第一輪對 "salt:pw" 取雜湊，之後每一輪對前一輪的位元組結果再取雜湊。
 * 用冒號分隔 salt 與 pw，避免 salt="ab",pw="c" 與 salt="a",pw="bc" 在無分隔時算出同一組輸入。
 */
function hashPassword_(pw, salt) {
  var algo = Utilities.DigestAlgorithm.SHA_256;
  var digest = Utilities.computeDigest(algo, String(salt) + ':' + String(pw));
  for (var i = 1; i < AUTH_HASH_ITERATIONS; i++) {
    digest = Utilities.computeDigest(algo, digest);
  }
  return Utilities.base64Encode(digest);
}

// ============================================================
// 2. token 簽發／驗證（spec §5.3，格式：base64url(payload).base64url(hmac_sha256(payload, SECRET))）
// ============================================================

/** HMAC 金鑰只從 Script Properties 讀，讀不到就丟錯——不得有預設值寫死在程式裡 */
function getHmacSecret_() {
  var secret = PropertiesService.getScriptProperties().getProperty('HMAC_SECRET');
  if (!secret) {
    throw new Error('HMAC_SECRET 未設定（Script Properties），無法簽發／驗證 token');
  }
  return secret;
}

function stringToBytes_(str) {
  var bytes = [];
  for (var i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i) & 0xff);
  return bytes;
}

/** byte[] → 字串。computeDigest／base64Decode 回傳的可能是帶正負號的位元組，統一轉回 0-255 */
function bytesToString_(bytes) {
  var chars = [];
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i];
    chars.push(String.fromCharCode(b < 0 ? b + 256 : b));
  }
  return chars.join('');
}

/** 標準 base64 → base64url：+→-、/→_，去掉尾端補位的 = */
function toBase64Url_(data) {
  var b64 = Utilities.base64Encode(data);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** base64url → byte[]：補回 = 再用標準 base64Decode */
function fromBase64UrlToBytes_(str) {
  var b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  return Utilities.base64Decode(b64);
}

/**
 * 常數時間字串比較（2026-10-12）：逐字元 XOR 累積，不因第一個不同的字元就提早結束，
 * 避免從回應時間推出簽章前綴。長度不同直接判 false，但仍跑完一輪（以 a 的長度為準）。
 */
function authSafeEqual_(a, b) {
  a = String(a);
  b = String(b);
  var diff = a.length === b.length ? 0 : 1;
  for (var i = 0; i < a.length; i++) {
    var cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= a.charCodeAt(i) ^ cb;
  }
  return diff === 0;
}

/** 對任意 payload 物件簽出 token 字串（issueToken_ 與測試用的過期 token 都靠這個） */
function signPayload_(payload) {
  var payloadPart = toBase64Url_(stringToBytes_(JSON.stringify(payload)));
  var sigBytes = Utilities.computeHmacSha256Signature(payloadPart, getHmacSecret_());
  var sigPart = toBase64Url_(sigBytes);
  return payloadPart + '.' + sigPart;
}

// ── 認得的手機（2026-10-25 全資料審查 MB-03）────────────────────────
// 問題：「整個帳號鎖」（各來源合計 15 分鐘錯 30 次）連正確密碼也擋，攻擊者換 10 個以上來源就能把店長鎖在門外；
// 但不能改成「正確密碼放行」——攻擊者猜中時也是正確密碼，等於沒有上限。
// 做法（防惡意鎖人的標準作法）：登入成功時發一張手機憑證，存在那支手機；之後帶著有效憑證登入，跳過「整個帳號鎖」
// （密碼照樣要對、單一來源鎖照樣有效）。攻擊者沒有憑證，仍受 30 次上限管制。
// 憑證簽章前面加 'device|'：跟登入 token 的簽章不同，拿去當登入 token 驗不過（verifyToken_ 簽的是 payload 本身）。
// 撤銷：簽發時間早於 users.token_after（改密碼、重設、撤回認領、救回管理員都會更新）＝失效。
function authDeviceSig_(payloadPart) {
  return toBase64Url_(Utilities.computeHmacSha256Signature('device|' + payloadPart, getHmacSecret_()));
}
function issueDeviceToken_(user, minIssuedAt) {
  var issuedAt = Math.max(Date.now(), Number(minIssuedAt) || 0);
  var payload = { d: String(user.id), i: issuedAt, e: Math.floor(Date.now() / 1000) + AUTH_DEVICE_TTL_SECONDS };
  var payloadPart = toBase64Url_(stringToBytes_(JSON.stringify(payload)));
  return payloadPart + '.' + authDeviceSig_(payloadPart);
}
/** 這支手機是不是「認得的」：簽章對、沒過期、屬於 found 這個帳號、簽發時間晚於 token_after。任何一點不對＝false */
function authDeviceTrusted_(device, found) {
  if (typeof device !== 'string' || !device || device.length > AUTH_DEVICE_MAX || !found) return false;
  var dot = device.indexOf('.');
  if (dot === -1 || device.indexOf('.', dot + 1) !== -1) return false;
  var payloadPart = device.slice(0, dot), sigPart = device.slice(dot + 1);
  if (!payloadPart || !sigPart) return false;
  var payload;
  try {
    if (!authSafeEqual_(authDeviceSig_(payloadPart), sigPart)) return false;
    payload = JSON.parse(bytesToString_(fromBase64UrlToBytes_(payloadPart)));
  } catch (e) {
    return false;
  }
  if (!payload || typeof payload.d !== 'string' || typeof payload.e !== 'number' || typeof payload.i !== 'number') return false;
  if (payload.e < Math.floor(Date.now() / 1000)) return false;
  if (payload.d !== String(found.values[AUTH_USERS_COL.id])) return false;
  var after = Number(found.values[AUTH_USERS_COL.token_after]) || 0;
  return payload.i > after;
}

/** issueToken_(user) — user = {id, role, node}；payload 逐字照 spec §5.3：{u,r,n,e} */
function issueToken_(user, minIssuedAt) {
  var nowSec = Math.floor(Date.now() / 1000);
  // i＝簽發時間（毫秒，2026-10-11 加）：配合 users.token_after 撤銷舊登入。
  // 用毫秒不用秒：撤銷與冒用者的 token 若落在同一秒，用秒會讓舊 token 照樣過關（測試抓到）
  // minIssuedAt：剛撤銷完馬上換發新 token 時（改密碼），保證新 token 比撤銷時間晚，才過得了嚴格大於的檢查
  var issuedAt = Math.max(Date.now(), Number(minIssuedAt) || 0);
  var payload = { u: user.id, r: user.role, n: user.node, e: nowSec + AUTH_TOKEN_TTL_SECONDS, i: issuedAt };
  return signPayload_(payload);
}

/**
 * verifyToken_(t) → 驗證通過回傳解出的 payload 物件（{u,r,n,e}）；
 * 格式錯誤／簽章不符／過期，一律回 false。竄改 payload 或竄改簽章都會讓簽章比對失敗。
 */
function verifyToken_(t) {
  if (typeof t !== 'string') return false;
  var dot = t.indexOf('.');
  if (dot === -1 || t.indexOf('.', dot + 1) !== -1) return false; // 必須剛好一個點
  var payloadPart = t.slice(0, dot);
  var sigPart = t.slice(dot + 1);
  if (!payloadPart || !sigPart) return false;

  var expectedSig;
  try {
    expectedSig = toBase64Url_(Utilities.computeHmacSha256Signature(payloadPart, getHmacSecret_()));
  } catch (e) {
    return false;
  }
  if (!authSafeEqual_(expectedSig, sigPart)) return false; // 簽章被竄改，或 payload 被竄改導致簽章對不上

  var payload;
  try {
    payload = JSON.parse(bytesToString_(fromBase64UrlToBytes_(payloadPart)));
  } catch (e) {
    return false;
  }
  if (!payload || typeof payload.e !== 'number') return false;

  var nowSec = Math.floor(Date.now() / 1000);
  if (payload.e < nowSec) return false; // 過期

  return payload;
}

// ============================================================
// 3. 權限（spec §4.2／§4.3）
// ============================================================

/** hasPerm_(perms, need) — 精確比對，'*' 萬用；不得用前綴比對（audit.read.own ≠ audit.read）*/
function hasPerm_(perms, need) {
  if (!Array.isArray(perms)) return false;
  if (perms.indexOf('*') !== -1) return true;
  return perms.indexOf(need) !== -1;
}

/** 查 roles 分頁，把 perms 欄（逗號分隔，或 '*'）展開成陣列 */
function getRolePerms_(role) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(AUTH_SHEET_ROLES);
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var rows = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === role) {
      var raw = String(rows[i][2] || '').trim();
      if (!raw) return [];
      if (raw === '*') return ['*'];
      return raw.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    }
  }
  return [];
}

/**
 * readModuleSecrets_() → { backend_id: { level: 原始儲存格值 } }（Object.create(null)，沒有原型鏈欄位）
 * module_secrets 分頁只有 backend_id／level／secret 三欄（spec §5.1）。
 */
function readModuleSecrets_() {
  var byBackend = Object.create(null);
  var sheet = SpreadsheetApp.getActive().getSheetByName(AUTH_SHEET_SECRETS);
  if (!sheet) return byBackend;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return byBackend;
  var rows = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  rows.forEach(function (r) {
    var backendId = String(r[0] || '').trim();
    var level = String(r[1] || '').trim();
    if (!backendId || !level) return;
    if (!byBackend[backendId]) byBackend[backendId] = Object.create(null);
    byBackend[backendId][level] = r[2];
  });
  return byBackend;
}

/**
 * pickSecretFor_(perms, ns, byBackend?) → 這個身分對 ns 該用的通行碼（字串）；不該拿／查不到＝''。
 * 規則（spec §5.2，原 pickSecrets_ 的單一後端版，2026-10-12 拆出給 proxyAuthorize_ 共用）：
 *   有 <ns>.write → level=write 的碼；否則有 <ns>.read 或 <ns>.read.own → level=read 的碼；都沒有 → ''。
 */
function pickSecretFor_(perms, ns, byBackend) {
  byBackend = byBackend || readModuleSecrets_();
  if (typeof ns !== 'string' || !ns || !Object.prototype.hasOwnProperty.call(byBackend, ns)) return '';
  var levels = byBackend[ns];
  var wantLevel = null;
  if (hasPerm_(perms, ns + '.write')) {
    wantLevel = 'write';
  } else if (hasPerm_(perms, ns + '.read') || hasPerm_(perms, ns + '.read.own')) {
    wantLevel = 'read';
  }
  if (!wantLevel) return '';
  var secret = levels[wantLevel];
  if (secret === undefined || secret === null || secret === '') return '';
  // 2026-08-17 修（Eason 實際踩到「店長看稽核＝通行碼錯誤」）：
  // 試算表儲存格若是**純數字**的通行碼，getValues() 回來的是 number 不是 string。
  // 既有兩支後端都用嚴格比對（稽核 Code.gs resolveRole_ 的 `code === settings.viewerCode`、
  // 宿舍 Api.gs 的 requireAdmin），而它們那邊是 String(...) 過的——
  // number 123456 永遠不會等於 string '123456'，於是通行碼「明明填對了卻一直錯」。
  // 一律轉字串並去掉前後空白（貼上時很容易多一個空格，同樣是肉眼看不出來的錯）。
  return String(secret).trim();
}

/**
 * proxyPickSecret_(perms, ns, byBackend?) — 代轉專用取碼（第二期）：同 pickSecretFor_，另外讓 <ns>.read.brand 也取 read 碼。
 * 不改 pickSecretFor_（login／me 共用）：有 .write 仍是 write 碼；brand、own 都只取 read 碼。
 */
function proxyPickSecret_(perms, ns, byBackend) {
  var p = Array.isArray(perms) ? perms : [];
  if (hasPerm_(p, ns + '.read.brand') && !hasPerm_(p, ns + '.read')) p = p.concat([ns + '.read']);
  return pickSecretFor_(p, ns, byBackend);
}

/**
 * pickSecrets_(perms) → {backend_id: secret}
 * ⚠ 2026-10-12 起**沒有任何對外回應使用它**（login／me 不再下發通行碼，改由 Mac mini 代轉，
 *   見 proxyAuthorize_）。只留給測試驗「哪個身分該用哪一級碼」；不准再接回任何 handler 的回傳值。
 */
function pickSecrets_(perms) {
  var byBackend = readModuleSecrets_();
  var out = {};
  Object.keys(byBackend).forEach(function (backendId) {
    // 薪酬管理金鑰（2026-10-19）能讀寫全集團薪資：就算有人把過渡旗標 LEGACY_SECRETS 打開，也絕不下發到瀏覽器
    if (backendId === 'payroll') return;
    // 收支管理金鑰（2026-10-24）同理：會計級通道，絕不下發到瀏覽器
    if (backendId === 'cashbook') return;
    if (backendId === 'pnl') return;   // 損益試算（2026-10-24）：只在代轉時給
    // 調撥管理金鑰（會計密碼，2026-10-24）同理：絕不下發到瀏覽器
    if (backendId === 'transfer') return;
    // 考勤／排班（2026-10-24）：只走代轉的首頁待辦，金鑰同樣絕不下發到瀏覽器（日後補 write 列也一樣）
    if (backendId === 'attendance' || backendId === 'schedule') return;
    var s = pickSecretFor_(perms, backendId, byBackend);
    if (s) out[backendId] = s;
  });
  return out;
}

// ============================================================
// 3b. 稽核／宿舍代轉授權（2026-10-12，契約正本：~/dzy-minikit/apps/dzy-platform/PROXY.md 第 2 節）
// ============================================================

/**
 * 讀取類 action 白名單——**每個 ns（audit／dorm／payroll／attendance…）都必須與前端 platform/dryrun.js 的 READ_ACTIONS 逐一相等**
 *（test/proxy-authorize.test.mjs 有比對；2026-10-24 總審：原註解只寫 audit／dorm，實際所有 ns 都要一致）。沒列到的一律當寫入（要 <ns>.write）。
 */
var PROXY_READ_ACTIONS = {
  audit: ['getAll'],
  dorm: ['rooms', 'list', 'contract', 'handover'],
  // 薪酬系統（2026-10-19，光復打卡 Apps Script 的薪資模組）：只有一個權限 payroll.write，讀寫都要它；
  // 分讀寫只為了試跑模式能照常讀。⚠ payroll_month 在「該月沒有 run」時會自動試算並寫入（mala-payroll skill），仍列讀取＝試跑時翻月份照舊可用
  payroll: ['payroll_month', 'payroll_get', 'payroll_group', 'payroll_trend', 'payroll_inputs', 'payroll_punch',
    'payroll_master_get', 'payroll_store_get', 'payroll_leave_type_get', 'payroll_leave_event_get', 'payroll_leave_options',
    'payroll_attendance_export', 'payroll_attach_get', 'payroll_audit_get', 'payroll_xmap_get',
    'payroll_status',
    'payroll_no_master',   // 2026-12-28：有打卡沒薪資主檔的人（mala-clock-in#386），純讀取，權限與門市範圍同 payroll_month
    'payroll_net_list', 'payroll_bank_reveal', 'payroll_bank_get'],   // 2026-12-09 匯款清單「薪資」分頁：net_list／bank_reveal 另走 PROXY_PAYROLL_REMIT_ACTIONS 那條授權（platform.remit＋薪資門市）；bank_reveal 會寫一筆操作紀錄（看了誰的全碼），不寫薪資資料；bank_get＝員工設定讀帳戶（照一般 payroll 讀取；薪資後端只回遮中段，全碼只能經 bank_reveal，驗收 12/09）
    // payroll_status（2026-11-22，mala-clock-in 待辦 10）：鎖定逾時後確認有沒有鎖成功，純讀取（不重算、不寫表）；payroll_attach_get（2026-10-30）：出勤紀錄表上已核准申請的證明，純讀取；payroll_xmap_get（2026-11-05）：打卡對照快照（除錯用）
  // 考勤管理首頁待辦（2026-10-24，營運系統 spec §17.5）：與 platform/dryrun.js READ_ACTIONS.attendance 一致
  // reqMine／reqDecided／reqPending（2026-11-06 手機「待處理」：我送出的、已處理、清單核准）：與 dryrun.js 一致
  // ckAlerts（2026-12-10 開收班巡檢首頁提醒）：比照 reqMine 只看自己的（見 proxyAuthorize_ selfOnly）：與 dryrun.js 一致
  attendance: ['attAlerts', 'reqMine', 'reqDecided', 'reqPending', 'ckAlerts'],
  // 收支管理（2026-10-24，Mac mini 現金帳伺服器的管理代轉通道）：只有 cashbook.write，讀寫都要它；分讀寫只為了試跑模式能照常讀
  cashbook: ['adminStores', 'adminList', 'adminLocks', 'adminGet'],
  // 排班管理首頁待辦（2026-10-24，營運系統 docs/autoschedule/hr-move-spec.md §5）：與 platform/dryrun.js READ_ACTIONS.schedule 一致
  schedule: ['schedAlerts'],
  // 損益試算（2026-10-24，損益 Apps Script 的 dzyProxy 入口；損益後端 gas/dzyProxy.js DZY_PROXY_ACTIONS_ 另有一份第二道白名單）
  pnl: ['getMonth', 'getTrend', 'getTrendMulti', 'getSettings', 'exportEntries', 'getAttachment', 'getInventory', 'getDailyPnl', 'getJob', 'adminSelfCheck'],
  // 調撥管理（2026-10-24）：只有 transfer.write，讀寫都要它；分讀寫只為了試跑模式能照常讀。與 platform/dryrun.js READ_ACTIONS.transfer 一致
  transfer: ['bootstrap', 'adminData', 'adminOverview', 'getDoc']
};

/**
 * 寫入類 action 白名單——**必須與前端 platform/dryrun.js 的 WRITE_ACTIONS 一致**（test/proxy-authorize.test.mjs 有比對）。
 * 寫入 action 不在表內一律 FORBIDDEN：舊後端還有 delete／cleanupTest／setSetting 等後台管理動作，不在 *.write 的語意內。
 */
var PROXY_WRITE_ACTIONS = {
  audit: ['submitAudit', 'markRest', 'submitOpsAudit', 'markOpsRest', 'cancelOpsRest', 'addStore', 'setStoreStatus', 'renameStore'],
  // handoverPdf（2026-10-26）：只讀，但內容是同仁點交單（姓名、賠償、簽名），比照寫入要 dorm.write
  dorm: ['create', 'terminate', 'handoverCreate', 'handoverSign', 'handoverPdf'],
  // 手機「待處理」清單直接核准／退回加班請假申請（2026-11-06）：營運系統照考勤管理同一套名單判斷能不能核
  attendance: ['reqDecide'],
  // 薪酬頁（mala-clock-in/payroll.html）實際會呼叫的寫入 action；後端還有 payroll_migrate_store 等維運動作，刻意不列
  payroll: ['payroll_calc', 'payroll_finalize', 'payroll_bootstrap', 'payroll_master_set', 'payroll_config_set', 'payroll_holiday_sync',
    'payroll_input_set', 'payroll_bonus_set', 'payroll_store_set', 'payroll_leave_type_set', 'payroll_leave_event_set',
    'payroll_xmap_set', 'payroll_support_decide',   // 2026-11-05 跨店支援自動帶入：存打卡對照快照、差異決定（support-auto spec §2、§7-4）
    'payroll_hol_emp_set',
    'payroll_bank_set'],   // 2026-12-09 員工設定改一位同仁的匯款帳戶（後端記 payroll_bank_log＋操作紀錄）
    // 2026-11-22 選舉假逐人名單（mala-clock-in#209）；讀取併在 payroll_master_get／payroll_month，不另加讀清單
  // 收支管理：不含改通行碼（adminSave 帶 newStorePass／newAdminPass 由 mini 現金帳伺服器拒絕）
  cashbook: ['adminSave', 'adminVoid', 'adminLock', 'adminUnlock'],
  // 損益試算：「管」級動作另由 PROXY_PNL_ADMIN_ACTIONS 要求 pnl.admin，損益後端也依角色擋
  // saveInventory（2026-12-07 庫存盤點）：填級可寫；其中 op saveMap（門市盤點分類對照）由損益後端再要求管理者
  pnl: ['addEntry', 'voidEntry', 'importEntries', 'uploadAttachment', 'confirmZero', 'finalize', 'unlock', 'saveSettings', 'createDraft',
    'replaceEntry', 'saveUnitItem', 'loadUnitAccounts', 'saveInventory',
    'refreshConnectors', 'refreshFixed', 'loadGroupUnits', 'adminSyncSeed', 'adminApplyS01Connectors', 'adminCreateLastMonthDraft', 'adminLoadStoreSeedS01'],
  // 調撥管理：adminUpdate 只准 op＝memoryEdit／memoryDelete／catAdd／catEdit／catToggle／catOrder（2026-11-17 品項類別），由 mini 的 proxy-hook 再限（其餘 op 一律 OP_FORBIDDEN）
  transfer: ['buildMonthlyReport', 'adminUpdate']
};

/**
 * proxyAuthorize_(token, ns, action) — 只給 minikit 執行器在佇列內直接呼叫（kit/runner/proxy.js）。
 * ⚠ 不准加進 Code.gs 的 CODE_ALLOWED_ACTIONS／dispatchAction_（加了＝任何持 token 的人打 /api 就能拿回通行碼）。
 * ⚠ 純讀：不寫任何分頁（不更新 last_login、不寫 login_log）。
 *
 * 成功：{ ok:true, secret:'<非空字串>', filterNode:null|'<user.node>', isWrite:boolean, subject?:'<字串>' }
 *   subject（選填，2026-10-24 總審補註）：只有 ns attendance／schedule 會帶——登入身分的 DZY 編號（admin 為 'U:<id>'）；
 *   執行器（kit/runner/proxy.js）把它交給 hook 覆寫成 body.sub，前端送來的 sub 一律不採信。其他 ns 不帶。
 * 失敗：{ ok:false, code:'NO_TOKEN'|'BAD_TOKEN'|'FORBIDDEN'|'NO_SECRET'|'UNKNOWN_NS', error:'<中文，不含通行碼>' }
 */
function proxyAuthorize_(token, ns, action) {
  if (typeof token !== 'string' || !token) {
    return { ok: false, code: 'NO_TOKEN', error: '請先登入' };
  }
  // 1. 驗 token：與 handleMe_ 同一套（簽章、效期、每次重查 active 與 token_after、同仁認領閘門）
  var sess = authResolveSession_(token);
  if (!sess.ok) return { ok: false, code: 'BAD_TOKEN', error: sess.error };

  // 7. ns 必須是 module_secrets 出現過的 backend_id
  var byBackend = readModuleSecrets_();
  if (typeof ns !== 'string' || !ns || !Object.prototype.hasOwnProperty.call(byBackend, ns)) {
    return { ok: false, code: 'UNKNOWN_NS', error: '不支援的系統' };
  }

  // 3. 讀／寫判斷：拿不準當寫入
  var readList = Object.prototype.hasOwnProperty.call(PROXY_READ_ACTIONS, ns) ? PROXY_READ_ACTIONS[ns] : [];
  var isWrite = !(typeof action === 'string' && readList.indexOf(action) !== -1);
  if (isWrite) {
    var writeList = Object.prototype.hasOwnProperty.call(PROXY_WRITE_ACTIONS, ns) ? PROXY_WRITE_ACTIONS[ns] : [];
    if (typeof action !== 'string' || writeList.indexOf(action) === -1) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
  }

  // 2／4. 授權
  var perms = sess.perms;
  if (ns === 'pnl') {
    perms = proxyPnlPerms_(perms);
    // 「管」級動作平台也要求 pnl.admin（2026-10-24 Fable 審查建議 8：不只靠損益後端擋）
    if (PROXY_PNL_ADMIN_ACTIONS.indexOf(action) !== -1 && !hasPerm_(perms, 'pnl.admin')) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
  }

  // 考勤管理首頁待辦（2026-10-24，考勤管理首頁待辦，營運系統 spec §17.5）：
  // 只認 platform.att（含衍生；admin 的 * 也算），action 只有 attAlerts（上面已把非讀取清單的擋成 FORBIDDEN）。
  // 用 attendance/read 服務金鑰；subject 由平台依登入身分決定（DZY 編號；admin 為 U:<id>），mini 代轉時覆寫瀏覽器送的 sub。
  // 不落入下面的通用 <ns>.read 與 staff 第二期分支。
  // 排班管理（ns schedule，action 只有 schedAlerts）同規則、用 schedule/read 金鑰，但只認 platform.sched（只給能排班的人；有 platform.att 沒有 sched → 403）。
  // 2026-11-06 手機「待處理」：attendance 多 reqMine（自己送出的申請，任何同仁都可看自己的，不要 platform.att）、
  // reqDecided／reqPending／reqDecide（要 platform.att；能核哪幾筆由營運系統依考勤名單判斷）。
  // 2026-12-10 開收班巡檢：attendance 多 ckAlerts（登入者本人該看到的巡檢提醒），規則與 reqMine 完全相同——
  // 不要 platform.att、subject 照舊由平台決定（storeSubForUser_；沒有 DZY 編號的系統帳號仍 FORBIDDEN）；營運系統只算 subject 本人可勾的單位。
  if (ns === 'attendance' || ns === 'schedule') {
    var altCfg = { attendance: { actions: ['attAlerts', 'reqDecided', 'reqPending', 'reqDecide'], perm: 'platform.att' }, schedule: { actions: ['schedAlerts'], perm: 'platform.sched' } }[ns];
    var selfOnly = ns === 'attendance' && (action === 'reqMine' || action === 'ckAlerts');
    if (!selfOnly && (altCfg.actions.indexOf(action) === -1 || !hasPerm_(perms, altCfg.perm))) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
    var attSubject = storeSubForUser_(sess.user);
    if (!attSubject) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
    var attSecretRaw = byBackend[ns] && byBackend[ns]['read'];
    var attSecret = (attSecretRaw === undefined || attSecretRaw === null) ? '' : String(attSecretRaw).trim();
    if (!attSecret) return { ok: false, code: 'NO_SECRET', error: '這個系統尚未設定通行碼，請聯絡管理者' };
    return { ok: true, secret: attSecret, filterNode: null, isWrite: isWrite, subject: attSubject };
  }

  // 匯款清單「薪資」分頁（2026-12-09，主管定案做法 C 第 2 題）：payroll_net_list／payroll_bank_reveal 只看這兩個條件，
  // 要 platform.remit「而且」有薪資門市權限（payroll.store@X；系統管理者 * 或財務部／人資部／管理部 payroll.admin＝全部門市），少一個＝FORBIDDEN。
  // 不要求 payroll.write（看匯款名單不必能改薪資）；反過來有 payroll.write 沒有 platform.remit 也擋。
  // 用薪資金鑰（write 級，沒有才 read 級）；scope 由 proxyWithOperator_ 強制帶，薪資後端只回範圍內門市。不落入下面 staff 第二期與通用分支。
  if (ns === 'payroll' && PROXY_PAYROLL_REMIT_ACTIONS.indexOf(action) !== -1) {
    if (!hasPerm_(perms, 'platform.remit')) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
    if (!permPayrollAll_(perms) && !permPayrollStoresOf_(perms).length) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
    var remitLv = byBackend.payroll || {};
    var remitPick = function (v) { return (v === undefined || v === null) ? '' : String(v).trim(); };
    var remitSecret = remitPick(remitLv.write) || remitPick(remitLv.read);
    if (!remitSecret) return { ok: false, code: 'NO_SECRET', error: '這個系統尚未設定通行碼，請聯絡管理者' };
    return proxyWithOperator_({ ok: true, secret: remitSecret, filterNode: null, isWrite: false }, ns, sess.user, perms);
  }

  // 第二期：role staff 且權限開關開（sess.auditScope 非 null）→ 依職稱／部門算出的稽核範圍決定；系統帳號與開關關走下面照舊的路徑
  if (String(sess.user.role) === 'staff' && sess.auditScope !== null && sess.auditScope !== undefined) {
    var sWrite = hasPerm_(perms, ns + '.write');
    var sReadAny = sWrite || hasPerm_(perms, ns + '.read') || hasPerm_(perms, ns + '.read.own') || hasPerm_(perms, ns + '.read.brand');
    if (isWrite ? !sWrite : !sReadAny) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
    var sNode = null;
    if (ns === 'audit') {
      // 只由 scope 決定：'all'→不裁；陣列（可為 []）→照陣列裁；其餘（none／未知形狀）一律擋
      if (sess.auditScope === 'all') sNode = null;
      else if (Array.isArray(sess.auditScope)) sNode = sess.auditScope.slice();
      else return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
    }
    var sSecret = proxyPickSecret_(perms, ns, byBackend);
    if (!sSecret) return { ok: false, code: 'NO_SECRET', error: '這個系統尚未設定通行碼，請聯絡管理者' };
    return proxyWithAuditScope_(proxyWithOperator_({ ok: true, secret: sSecret, filterNode: sNode, isWrite: isWrite }, ns, sess.user, perms), ns);
  }

  var canWrite = hasPerm_(perms, ns + '.write');
  var canRead = hasPerm_(perms, ns + '.read');
  var canOwn = hasPerm_(perms, ns + '.read.own');
  if (isWrite ? !canWrite : !(canWrite || canRead || canOwn)) {
    return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
  }

  // 5. 通行碼
  var secret = pickSecretFor_(perms, ns, byBackend);
  if (!secret) return { ok: false, code: 'NO_SECRET', error: '這個系統尚未設定通行碼，請聯絡管理者' };

  // 6. 店長裁切：沒有 <ns>.read 但有 <ns>.read.own → 只給自己節點（.write 不豁免）；'' ＝沒節點→空列
  var filterNode = (!canRead && canOwn) ? String(sess.user.node || '') : null;

  return proxyWithAuditScope_(proxyWithOperator_({ ok: true, secret: secret, filterNode: filterNode, isWrite: isWrite }, ns, sess.user, perms), ns);
}

/**
 * 薪酬系統、收支管理、調撥管理（2026-10-24 加）的操作人（2026-10-19）：薪資後端的 payroll_audit.operator 原本是呼叫端自填（共用金鑰時無法證明誰做的）。
 * 代轉時由平台依登入身分決定、mini 的 proxy-hook.js 一律覆寫上游 body.operator，瀏覽器送什麼都不採信。
 * 其他 ns 不加（舊後端不認這個欄位）。
 */
function proxyWithOperator_(res, ns, user, perms) {
  if (ns !== 'payroll' && ns !== 'cashbook' && ns !== 'pnl' && ns !== 'transfer') return res;
  var name = String((user && user.name) || '').trim();
  var uname = String((user && user.username) || '').trim();
  res.operator = (name || uname || '未知') + (uname ? '（' + uname + '）' : '') + '（管理系統）';
  // 損益試算（2026-10-24）：level 決定損益影子帳號的角色；影子帳號鍵用 account（登入帳號本身），不從 operator 反解（Fable 審查必修 1）
  if (ns === 'pnl') { res.level = proxyPnlLevel_(perms); res.account = uname; }
  // 薪酬系統（2026-10-29，docs/payroll-scope/spec.md §2）：scope 決定薪資後端能碰哪些門市。role admin（或 perms 含 *）→ '*'；
  // 其他 → payroll.store@X 的 X 組成的陣列（排序去重，可為空陣列）。mini 的 proxy-hook 強制覆寫上游 body.scope。
  if (ns === 'payroll') res.scope = permPayrollAll_(perms) ? '*' : permPayrollStoresOf_(perms);   // 2026-11-17 財務部身分（payroll.admin）也是 '*'
  return res;
}

/**
 * 稽核寫入的店別範圍（2026-12-25 主管指示：區經理、區督導、品牌總監保留填寫，但只能填自己範圍內的店）：
 * ns audit 的授權結果一律帶 scope——filterNode 是 null（看全部）→ '*'；陣列 → 同一份店代碼；字串（系統帳號店長的節點）→ [節點]（空字串＝[]）。
 * kit/runner/proxy.js 原樣把 scope 交給 mini 的 proxy-hook.js buildBody：寫入 action 的店不在範圍內、或範圍不是 '*' 卻要動門市清單（addStore／setStoreStatus／renameStore）→ 403 OP_FORBIDDEN。
 * scope 只給 hook 判斷，hook 組上游 body 前一律刪掉，不送到稽核後端（稽核後端不改）。讀取（getAll）照舊靠 filterNode 裁回應。
 */
function proxyWithAuditScope_(res, ns) {
  if (ns !== 'audit' || !res || res.ok !== true) return res;
  var n = res.filterNode;
  if (n === null || n === undefined) res.scope = '*';
  else if (Array.isArray(n)) res.scope = n.map(String);
  else res.scope = String(n) ? [String(n)] : [];
  return res;
}

/** 匯款清單「薪資」分頁（2026-12-09）走專用授權的薪資 action（都在 PROXY_READ_ACTIONS.payroll 裡；授權見 proxyAuthorize_） */
var PROXY_PAYROLL_REMIT_ACTIONS = ['payroll_net_list', 'payroll_bank_reveal'];

/** 損益試算「管」級動作（定稿、解除定稿、設定、建草稿、重拉連接器、重帶固定值、載入集團單位） */
var PROXY_PNL_ADMIN_ACTIONS = ['finalize', 'unlock', 'saveSettings', 'createDraft', 'refreshConnectors', 'refreshFixed', 'loadGroupUnits', 'loadUnitAccounts',
  'getJob', 'adminSelfCheck', 'adminSyncSeed', 'adminApplyS01Connectors', 'adminCreateLastMonthDraft', 'adminLoadStoreSeedS01'];   // 2026-11-03 原生化 P3：排隊查詢與維護動作也只給 pnl.admin

/** 損益試算：pnl.admin 隱含 pnl.write（讀寫閘門與挑金鑰沿用 <ns>.write／<ns>.read 的既有規則） */
function proxyPnlPerms_(perms) {
  var p = Array.isArray(perms) ? perms.slice() : [];
  if (hasPerm_(p, 'pnl.admin') && !hasPerm_(p, 'pnl.write')) p.push('pnl.write');
  return p;
}

/** 損益試算等級＝三碼中最高者；都沒有回 '' */
function proxyPnlLevel_(perms) {
  if (hasPerm_(perms, 'pnl.admin')) return 'admin';
  if (hasPerm_(perms, 'pnl.write')) return 'write';
  if (hasPerm_(perms, 'pnl.read')) return 'read';
  return '';
}

// ============================================================
// 4. 登入失敗鎖定
//    狀態存 CacheService（非 ScriptProperties）：鎖定本質是「15 分鐘後自動失效」的暫時狀態，
//    CacheService.put(key, value, ttlSeconds) 內建 TTL，時間一到自動消失，不必另外寫清除邏輯；
//    ScriptProperties 沒有 TTL，得自己存時間戳、每次都手動判斷還要手動清，久了會累積一堆
//    過期但沒人清的 key。內部系統少量帳號，CacheService 的「盡力保存、非保證持久」特性可接受。
// ============================================================

function authLoginStateKey_(username, ipHash) {
  // 帳號不分大小寫（2026-10-12）：dzy001／DZY001、boss／BOSS 共用同一個鎖定計數
  // 2026-10-17 依裝置：有 ipHash 時鍵＝帳號＋來源，鎖定只擋該來源；沒有（空字串）退回只以帳號為鍵
  var base = 'auth_login_state:' + String(username).toLowerCase();
  return ipHash ? base + ':' + ipHash : base;
}

// 世代：管理端重設密碼／救回帳號時要一次清掉該帳號「所有來源」的鎖，但快取不能列舉 key，
// 所以每個狀態記下寫入時的世代，清除＝世代 +1，世代對不上的狀態一律當作沒有。
function authLoginEpochKey_(username) { return 'auth_login_epoch:' + String(username).toLowerCase(); }
function authLoginEpoch_(username) {
  return Number(CacheService.getScriptCache().get(authLoginEpochKey_(username)) || 0) || 0;
}

function getLoginState_(username, ipHash) {
  var raw = CacheService.getScriptCache().get(authLoginStateKey_(username, ipHash));
  if (!raw) return { count: 0, lockedUntil: 0 };
  try {
    var parsed = JSON.parse(raw);
    if ((Number(parsed.ep) || 0) !== authLoginEpoch_(username)) return { count: 0, lockedUntil: 0 };
    return { count: Number(parsed.count) || 0, lockedUntil: Number(parsed.lockedUntil) || 0 };
  } catch (e) {
    return { count: 0, lockedUntil: 0 };
  }
}

function setLoginState_(username, state, ttlSeconds, ipHash) {
  state.ep = authLoginEpoch_(username);
  CacheService.getScriptCache().put(authLoginStateKey_(username, ipHash), JSON.stringify(state), ttlSeconds);
}

// 帳號跨來源總計數（固定窗：第一次失敗起算 15 分鐘）。成功登入不清；clearLoginState_ 不帶 ipHash 時清（世代 +1）。
function authTotalKey_(username) { return 'auth_login_total:' + String(username).toLowerCase(); }
function getLoginTotal_(username) {
  var raw = CacheService.getScriptCache().get(authTotalKey_(username));
  if (!raw) return { count: 0, until: 0 };
  try {
    var p = JSON.parse(raw);
    if ((Number(p.ep) || 0) !== authLoginEpoch_(username)) return { count: 0, until: 0 };
    return { count: Number(p.count) || 0, until: Number(p.until) || 0 };
  } catch (e) {
    return { count: 0, until: 0 };
  }
}
function authTotalLocked_(username) {
  var t = getLoginTotal_(username);
  return t.count >= AUTH_LOGIN_TOTAL_LIMIT && t.until > Math.floor(Date.now() / 1000);
}
function recordLoginTotalFailure_(username) {
  var nowSec = Math.floor(Date.now() / 1000);
  var t = getLoginTotal_(username);
  if (t.until <= nowSec) t = { count: 0, until: nowSec + AUTH_LOGIN_LOCK_SECONDS };
  t.count += 1;
  CacheService.getScriptCache().put(authTotalKey_(username),
    JSON.stringify({ count: t.count, until: t.until, ep: authLoginEpoch_(username) }), Math.max(1, t.until - nowSec));
}

/**
 * 清鎖：帶 ipHash＝只清該來源（登入成功）；不帶＝清該帳號所有來源（重設密碼、救回管理員）。
 * 不帶 ipHash 時除了世代 +1，也移除只以帳號為鍵的舊式狀態。
 */
function clearLoginState_(username, ipHash) {
  var cache = CacheService.getScriptCache();
  if (ipHash) {
    cache.remove(authLoginStateKey_(username, ipHash));
    return;
  }
  cache.remove(authLoginStateKey_(username, ''));
  cache.put(authLoginEpochKey_(username), String(authLoginEpoch_(username) + 1), 6 * 60 * 60);
}

/** 記一次失敗：次數到門檻才寫入 lockedUntil；TTL 用鎖定秒數，超過這段時間沒再失敗就自然重置 */
function recordLoginFailure_(username, state, ipHash) {
  var count = (state.count || 0) + 1;
  var nowSec = Math.floor(Date.now() / 1000);
  var next = { count: count, lockedUntil: count >= AUTH_LOGIN_FAIL_LIMIT ? nowSec + AUTH_LOGIN_LOCK_SECONDS : 0 };
  setLoginState_(username, next, AUTH_LOGIN_LOCK_SECONDS, ipHash);
}

// ── 來源桶（2026-10-12，防跨帳號密碼噴灑）─────────────────────────
// 有 ipHash：同一來源 15 分鐘（固定窗）失敗 30 次 → 該來源鎖 15 分鐘，連正確密碼也先擋（不影響其他來源）。
// 沒 ipHash（Apps Script 拿不到 IP）：全域桶，15 分鐘失敗 300 次後，
// （2026-10-25 更正：minikit 執行器有把 X-Forwarded-For 最後一段放進 e.clientIp 往下傳，正式環境走的是「有 ipHash」這條）
// 失敗訊息加一句「請稍後再試」，但**正確密碼照樣登入**——全域鎖會讓一個攻擊者把全公司鎖在門外。

function authIpLockKey_(ipHash) { return 'auth_ip_lock:' + ipHash; }

function authIpLocked_(ipHash) {
  if (!ipHash) return false;
  var until = Number(CacheService.getScriptCache().get(authIpLockKey_(ipHash)) || 0);
  return until > Math.floor(Date.now() / 1000);
}

/** 記一次失敗到來源桶；回 true＝全域桶已過門檻（失敗訊息要加「請稍後再試」） */
function recordSourceFailure_(ipHash) {
  var cache = CacheService.getScriptCache();
  var nowSec = Math.floor(Date.now() / 1000);
  if (ipHash) {
    var win = Math.floor(nowSec / AUTH_IP_WINDOW_SECONDS);
    var key = 'auth_ip_fail:' + ipHash + ':' + win;
    var n = Number(cache.get(key) || 0) + 1;
    cache.put(key, String(n), AUTH_IP_WINDOW_SECONDS + 60);
    if (n >= AUTH_IP_FAIL_LIMIT) {
      cache.put(authIpLockKey_(ipHash), String(nowSec + AUTH_LOGIN_LOCK_SECONDS), AUTH_LOGIN_LOCK_SECONDS);
    }
    return false;
  }
  var gwin = Math.floor(nowSec / AUTH_GLOBAL_WINDOW_SECONDS);
  var gkey = 'auth_global_fail:' + gwin;
  var g = Number(cache.get(gkey) || 0) + 1;
  cache.put(gkey, String(g), AUTH_GLOBAL_WINDOW_SECONDS + 60);
  return g >= AUTH_GLOBAL_FAIL_LIMIT;
}

/** 失敗共用收尾：帳號計數＋來源計數＋login_log，回前端錯誤物件 */
function authFail_(username, state, ipHash, msg) {
  recordLoginFailure_(username, state, ipHash);
  recordLoginTotalFailure_(username);
  var slow = recordSourceFailure_(ipHash);
  writeLoginLog_(username, ipHash, AUTH_LOG_BAD_PASSWORD);
  return { ok: false, error: slow ? msg + AUTH_MSG_SLOW_DOWN_SUFFIX : msg };
}

// ============================================================
// 5. 使用者查詢／更新
// ============================================================

function isActiveValue_(v) {
  if (v === true) return true;
  return String(v).trim().toUpperCase() === 'TRUE';
}

function readUsersRows_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(AUTH_SHEET_USERS);
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var lastCol = Math.max(sheet.getLastColumn(), AUTH_USERS_COL_COUNT);
  return sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
}

function findUserRow_(username) {
  // 不分大小寫（2026-10-12）：人員管理建帳號防重複本來就不分大小寫，所以最多一列對得上
  var target = String(username).toLowerCase();
  var rows = readUsersRows_();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][AUTH_USERS_COL.username]).trim().toLowerCase() === target) return { row: i + 2, values: rows[i] };
  }
  return null;
}

function findUserById_(id) {
  var rows = readUsersRows_();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][AUTH_USERS_COL.id]) === String(id)) return { row: i + 2, values: rows[i] };
  }
  return null;
}

/** 對外只回這四欄（spec §4.7 ctx.user 的形狀），username／salt／hash／active 一律不外流 */
function rowToUser_(values) {
  return {
    id: values[AUTH_USERS_COL.id],
    username: values[AUTH_USERS_COL.username],
    name: values[AUTH_USERS_COL.name],
    role: values[AUTH_USERS_COL.role],
    node: values[AUTH_USERS_COL.node]
  };
}

/** 台北時間 "YYYY-MM-DD HH:mm:ss"。不靠 Utilities.formatDate／執行環境時區，自己用 UTC+8 換算，可預測、好測 */
function formatTaipeiDatetime_(date) {
  var t = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) + ' ' +
    pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()) + ':' + pad(t.getUTCSeconds());
}

function updateLastLogin_(rowNumber) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(AUTH_SHEET_USERS);
  if (!sheet) return;
  sheet.getRange(rowNumber, AUTH_USERS_COL.last_login_at + 1).setValue(formatTaipeiDatetime_(new Date()));
}

// ============================================================
// 6. login_log（spec §5.1／§5.2 第 6 點；result 只能是 ok/bad_password/locked/disabled）
// ============================================================

/**
 * 公式注入防護（2026-10-12）：字串開頭（含前導空白／tab）是 = + - @ 時前面加單引號，
 * 試算表會當純文字顯示，不會被當成公式執行。非字串原樣回傳。Users.gs／Staff.gs 也共用。
 */
function authSafeCell_(v) {
  if (typeof v !== 'string') return v;
  return /^[\s]*[=+\-@]/.test(v) ? "'" + v : v;
}

function writeLoginLog_(username, ipHash, result) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(AUTH_SHEET_LOG);
  if (!sheet) return;
  sheet.appendRow([formatTaipeiDatetime_(new Date()), username, ipHash || '', result].map(authSafeCell_));
  trimLoginLog_(sheet);
}

/**
 * login_log 上限（2026-10-12）：超過 AUTH_LOG_MAX_ROWS 列資料就一次刪掉最舊的，保留最新的。
 * Google 試算表有 deleteRows（一次刪一段）；minikit 假表只有 deleteRow，平常每次只多 1 列就刪 1 列，
 * 一次超出很多（第一次上線舊表很長）時改成「最新 N 列整塊搬到上面、再從尾端刪」，一樣只讀寫一次整塊。
 */
function trimLoginLog_(sheet) {
  var last = sheet.getLastRow();
  var excess = (last - 1) - AUTH_LOG_MAX_ROWS;
  if (excess <= 0) return;
  if (typeof sheet.deleteRows === 'function') {
    sheet.deleteRows(2, excess);
    return;
  }
  if (excess === 1) {
    sheet.deleteRow(2);
    return;
  }
  var width = Math.max(sheet.getLastColumn(), 4);
  var keep = sheet.getRange(2 + excess, 1, AUTH_LOG_MAX_ROWS, width).getValues();
  sheet.getRange(2, 1, AUTH_LOG_MAX_ROWS, width).setValues(keep);
  for (var r = last; r > 1 + AUTH_LOG_MAX_ROWS; r--) sheet.deleteRow(r); // 從尾端刪，假表每次 O(1)
}

// ============================================================
// 7. action handlers —— T1-5（Code.gs）之後會把 doPost 的 login/me 分派到這兩個函式
// ============================================================

/**
 * handleLogin_({username, password}, ipHash?) → {ok:true, data:{token,user,perms}} | {ok:false, error}
 * ipHash 由呼叫端（Code.gs）視能否取得 client IP 而定，取不到就不傳，這裡一律用空字串補上。
 */
function handleLogin_(payload, ipHash) {
  payload = payload || {};
  // 帳號先驗型別與長度（2026-10-12）：不是字串、trim 後空白或超過 64 字，一律回通用錯誤，
  // **不寫 cache、不寫 login_log**（超長帳號原本會被拿來當 cache key 與 log 內容灌爆）
  if (typeof payload.username !== 'string') return { ok: false, error: AUTH_MSG_BAD_PASSWORD };
  var username = payload.username.trim();
  if (!username || username.length > AUTH_USERNAME_MAX) return { ok: false, error: AUTH_MSG_BAD_PASSWORD };
  // DZY 員工編號：轉大寫只為了 login_log 好讀；比對與鎖定計數一律不分大小寫（findUserRow_／authLoginStateKey_）
  if (/^dzy[0-9]{3}$/i.test(username)) username = username.toUpperCase();
  var password = String(payload.password || '');
  ipHash = typeof ipHash === 'string' ? ipHash.slice(0, 64) : '';

  // 來源被鎖：直接擋（連正確密碼也一樣），不再寫 login_log，避免鎖住的來源繼續灌 log
  if (authIpLocked_(ipHash)) {
    return { ok: false, error: AUTH_MSG_LOCKED };
  }

  // 帳號跨來源總計數已達門檻：所有來源一起擋（連正確密碼也一樣）
  // 例外（2026-10-25 審查 MB-03）：帶「認得的手機」憑證的不受這道鎖影響，密碼照樣要對（見 authDeviceTrusted_）
  // 只在真的鎖住時才查 users 分頁，平常登入不多讀一次
  var trusted = null;
  var isTrusted = function () {
    if (trusted === null) trusted = authDeviceTrusted_(payload.device, findUserRow_(username));
    return trusted;
  };
  if (authTotalLocked_(username) && !isTrusted()) {
    writeLoginLog_(username, ipHash, AUTH_LOG_LOCKED);
    return { ok: false, error: AUTH_MSG_LOCKED };
  }

  var state = getLoginState_(username, ipHash);
  var nowSec = Math.floor(Date.now() / 1000);
  // 取不到 ipHash 時這道鎖以帳號為鍵＝也是「整個帳號鎖」，認得的手機同樣不受影響；有 ipHash 時只鎖該來源，照樣擋
  if (state.lockedUntil && state.lockedUntil > nowSec && !(ipHash === '' && isTrusted())) {
    writeLoginLog_(username, ipHash, AUTH_LOG_LOCKED);
    return { ok: false, error: AUTH_MSG_LOCKED };
  }

  var found = findUserRow_(username);
  if (!found) {
    return authFail_(username, state, ipHash, AUTH_MSG_BAD_PASSWORD);
  }

  if (!isActiveValue_(found.values[AUTH_USERS_COL.active])) {
    writeLoginLog_(username, ipHash, AUTH_LOG_DISABLED);
    return { ok: false, error: AUTH_MSG_DISABLED };
  }

  var salt = found.values[AUTH_USERS_COL.salt];
  var storedHash = found.values[AUTH_USERS_COL.hash];
  if (String(storedHash || '') === '') {
    // 還沒認領的同仁編號：照樣計入鎖定（否則可以無限試出哪些編號還沒人認領）
    return authFail_(username, state, ipHash, AUTH_MSG_NOT_CLAIMED);
  }
  var computedHash = hashPassword_(password, salt);
  if (!authSafeEqual_(computedHash, String(storedHash))) {
    return authFail_(username, state, ipHash, AUTH_MSG_BAD_PASSWORD);
  }

  // 雜湊要跑好幾秒；這段期間若有人重設密碼／撤回認領／停用，用舊快照簽出的 token 會比 token_after 新而躲過撤銷
  //（GPT 上線前審第 1 條）。簽發前重讀一次，salt／hash／active 有變就當作失敗
  var recheck = findUserRow_(username);
  if (!recheck || recheck.row !== found.row ||
      String(recheck.values[AUTH_USERS_COL.salt]) !== String(salt) ||
      String(recheck.values[AUTH_USERS_COL.hash]) !== String(storedHash) ||
      !isActiveValue_(recheck.values[AUTH_USERS_COL.active])) {
    return { ok: false, error: AUTH_MSG_BAD_PASSWORD };
  }

  // 簽發一律用重讀後的 recheck.values（2026-10-12）：雜湊期間被改了角色／節點／姓名，要拿到新的，不是舊快照
  var user = rowToUser_(recheck.values);

  // 同仁認領待審（2026-10-12 Eason：主管審核通過才開通）：密碼對了才說原因，不先洩漏帳號狀態
  var gate = authStaffGate_(user);
  if (gate.block) {
    clearLoginState_(username, ipHash);
    writeLoginLog_(username, ipHash, AUTH_LOG_DISABLED);
    return { ok: false, error: gate.block };
  }

  // 成功
  clearLoginState_(username, ipHash);
  updateLastLogin_(recheck.row);
  writeLoginLog_(username, ipHash, AUTH_LOG_OK);

  var pc = authPermsAndScope_(user, gate);
  var perms = pc.perms;
  // 2026-10-12：預設不再下發 secrets（稽核／宿舍改由 Mac mini 代轉，見 proxyAuthorize_）；過渡期 LEGACY_SECRETS=1 才回
  // 剛登出（token_after＝現在）同一毫秒內再登入時，新 token 也要比 token_after 新才過得了嚴格大於
  var token = issueToken_(user, (Number(recheck.values[AUTH_USERS_COL.token_after]) || 0) + 1);

  var data = {
    token: token,
    user: { id: user.id, name: user.name, role: user.role, node: user.node },
    perms: perms,
    device: issueDeviceToken_(user, (Number(recheck.values[AUTH_USERS_COL.token_after]) || 0) + 1)   // 認得的手機（前端按帳號存起來）
  };
  if (pc.auditScope !== null && pc.auditScope !== undefined) data.audit_scope = pc.auditScope;
  // role staff 永遠不回 secrets（第二期；即使 LEGACY_SECRETS=1）
  if (authLegacySecretsOn_() && String(user.role) !== 'staff') data.secrets = pickSecrets_(perms);
  return { ok: true, data: data };
}

/**
 * 部署過渡旗標（2026-10-12 GPT 複審第 1 條）：ScriptProperties `LEGACY_SECRETS` 值為 '1' 時，
 * login／me 照舊回 secrets，讓還開著舊 JS（Pages 快取）的人在換版期間仍能用稽核／宿舍。
 * 預設（未設、或任何非 '1' 的值）＝不回。新前端完全不讀 secrets。
 * 大家重整完就把這個屬性刪掉，再換舊通行碼（部署順序見 dzy-admin SKILL.md／spec §6.3）。
 */
function authLegacySecretsOn_() {
  try {
    return String(PropertiesService.getScriptProperties().getProperty('LEGACY_SECRETS') || '').trim() === '1';
  } catch (e) {
    return false;
  }
}

/**
 * authResolveSession_(token) → {ok:true, user, perms} | {ok:false, error}
 * handleMe_ 與 proxyAuthorize_ 共用的同一套驗證（純讀）：
 * 簽章／效期 → 每次重查 users 分頁 active（停用帳號即使 token 沒過期也拒絕，spec §5.2 第 4 點）
 * → token_after 撤銷 → 同仁認領閘門 → 角色權限＋衍生權限。
 */
function authResolveSession_(token) {
  var payload = verifyToken_(token);
  if (!payload) {
    return { ok: false, error: AUTH_MSG_INVALID_TOKEN };
  }

  var found = findUserById_(payload.u);
  if (!found) {
    return { ok: false, error: AUTH_MSG_INVALID_TOKEN };
  }
  if (!isActiveValue_(found.values[AUTH_USERS_COL.active])) {
    return { ok: false, error: AUTH_MSG_DISABLED };
  }
  // 撤銷檢查：token_after 有值時，簽發時間早於它的 token 一律無效（舊 token 沒有 i 視為 0）
  var tokenAfter = Number(found.values[AUTH_USERS_COL.token_after]) || 0;
  // 嚴格大於：撤銷那一毫秒簽出的舊 token 也要擋（測試實際撞到同一毫秒）
  if (tokenAfter && (Number(payload.i) || 0) <= tokenAfter) {
    return { ok: false, error: AUTH_MSG_INVALID_TOKEN };
  }

  var user = rowToUser_(found.values);
  // 認領待審的同仁：舊流程發過的 token 也一律擋（2026-10-12 上線轉換）
  var gate = authStaffGate_(user);
  if (gate.block) {
    return { ok: false, error: gate.block };
  }
  var pc = authPermsAndScope_(user, gate);
  return { ok: true, user: user, perms: pc.perms, auditScope: pc.auditScope, permSources: pc.sources };
}

/**
 * handleMe_(token) → {ok:true, data:{user,perms}} | {ok:false, error}
 * 2026-10-12 起預設不回 secrets（稽核／宿舍改由 Mac mini 代轉）；過渡旗標 LEGACY_SECRETS=1 時照舊回。
 */
function handleMe_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return { ok: false, error: sess.error };
  var user = sess.user;
  var data = {
    user: { id: user.id, name: user.name, role: user.role, node: user.node },
    perms: sess.perms
  };
  if (sess.auditScope !== null && sess.auditScope !== undefined) data.audit_scope = sess.auditScope;
  if (authLegacySecretsOn_() && String(user.role) !== 'staff') data.secrets = pickSecrets_(sess.perms);
  return { ok: true, data: data };
}

/** 讓這個帳號「現在以前」簽發的 token 全部失效（停用、撤回認領、重設／修改密碼時呼叫） */
function setTokenAfter_(rowNumber) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(AUTH_SHEET_USERS);
  var now = Date.now();
  sheet.getRange(rowNumber, AUTH_USERS_COL.token_after + 1).setValue(now);
  return now;
}

/**
 * 同仁閘門（2026-10-12）：只對 role＝staff 查 staff 分頁（Staff.gs stfLoginGate_）。
 * 回 {block: 訊息}＝不准登入／token 失效；{review:true}＝具單位主管審核資格。
 * 其他角色、或 Staff.gs 不在（舊測試沙盒）→ {}。
 */
function authStaffGate_(user) {
  if (!user) return {};
  // 非 staff 角色：不擋登入、不算審核資格（公告管理 2026-10-26 起改走權限設定，系統帳號靠 roles 分頁）
  if (String(user.role) !== 'staff') return {};
  if (typeof stfLoginGate_ !== 'function') return {};
  var gate = stfLoginGate_(user.id) || {};
  // 權限開關開（PERMS_ON='1'，Perms.gs；第二期）：staff 列不存在或 status≠active → 一律拒絕（登入與 token 都擋）
  if (!gate.block && typeof permEnabled_ === 'function' && permEnabled_()) {
    var hit = typeof stfFindByUserId_ === 'function' ? stfFindByUserId_(user.id) : null;
    if (!hit) return { block: AUTH_MSG_NOT_IN_STAFF };
    if (String(hit.values[STF_COL.status]).trim() !== 'active') return { block: AUTH_MSG_DISABLED };
    gate.staffValues = hit.values;
  }
  return gate;
}

/** 角色權限＋衍生權限 platform.review（只讓「待審核」分頁出現；審核 action 本身仍在後端重算資格） */
function authPermsWithGate_(role, gate) {
  var perms = getRolePerms_(role);
  // 「待審核」分頁出現條件＝有審核者資格（gate.review）或 platform.staff（人資）或 admin（'*' 本來就全有）
  var canReview = (gate && gate.review) || perms.indexOf('platform.staff') !== -1;
  if (canReview && perms.indexOf('platform.review') === -1 && perms.indexOf('*') === -1) {
    perms = perms.concat(['platform.review']);
  }
  // 我的單位／打卡對照分頁（Staff.gs stfLoginGate_ unitstaff：可新增同仁例外）：衍生權限，不寫進 roles；後端每支 action 仍在 clkActor_ 重算
  if (gate && gate.unitstaff && perms.indexOf('platform.unitstaff') === -1 && perms.indexOf('*') === -1) {
    perms = perms.concat(['platform.unitstaff']);
  }
  // 考勤管理選單（StoreOps.gs storeAttGate_）：衍生權限，不寫進 roles
  if (gate && gate.att && perms.indexOf('platform.att') === -1 && perms.indexOf('*') === -1) {
    perms = perms.concat(['platform.att']);
  }
  // 排班管理選單（StoreOps.gs storeSchedGate_）：衍生權限，不寫進 roles
  if (gate && gate.sched && perms.indexOf('platform.sched') === -1 && perms.indexOf('*') === -1) {
    perms = perms.concat(['platform.sched']);
  }
  // 門市營運選單（StoreOps.gs storeOpsGate_）：衍生權限，不寫進 roles
  if (gate && gate.storeops && perms.indexOf('platform.storeops') === -1 && perms.indexOf('*') === -1) {
    perms = perms.concat(['platform.storeops']);
  }
  return perms;
}

/**
 * 第二期：角色權限＋衍生＋（role staff 且 PERMS_ON）職稱／部門對照表計算結果。
 * 回 {perms, auditScope, sources}；auditScope／sources 在「不走計算」時是 null（系統帳號、開關關）。
 * 同一個請求只在這裡算一次，login／me／proxyAuthorize_ 都吃這個結果。
 */
function authPermsAndScope_(user, gate) {
  var base = authPermsWithGate_(user.role, gate);
  if (String(user.role) === 'staff' && gate && gate.staffValues && typeof permSessionCompute_ === 'function') {
    return permSessionCompute_(base, gate.staffValues);
  }
  return { perms: base, auditScope: null, sources: null };
}

/**
 * handleLogout_(token)（2026-10-12 Eason：登出＝全部裝置一起登出）
 * 把這個帳號的 token_after 設成現在，所有裝置上已簽發的 token 一律失效（沿用改密碼的撤銷機制）。
 * users 是 11 欄：setTokenAfter_ 只寫 token_after 那一格，不整列回寫。
 * token 已失效／帳號已停用 → 回原錯誤（前端不管成功失敗都會清本機）。
 */
function handleLogout_(token) {
  var payload = verifyToken_(token);
  if (!payload) return { ok: false, error: AUTH_MSG_INVALID_TOKEN };
  var found = findUserById_(payload.u);
  if (!found) return { ok: false, error: AUTH_MSG_INVALID_TOKEN };
  var tokenAfter = Number(found.values[AUTH_USERS_COL.token_after]) || 0;
  if (tokenAfter && (Number(payload.i) || 0) <= tokenAfter) return { ok: false, error: AUTH_MSG_INVALID_TOKEN };
  setTokenAfter_(found.row);
  return { ok: true, data: {} };
}
