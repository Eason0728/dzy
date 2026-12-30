/**
 * 鼎兆元管理系統｜表單簽核：差旅餐費（type＝travel）計算核心（純函式）
 * 正本規格：docs/approvals/travel-spec.md（1.2 輸入、1.3 輸出、第 5、6 節規則與手算）；決定紀錄 travel-progress.md。
 *
 * 本檔不讀、不寫任何試算表、不讀時鐘：所有資料由 Approvals.gs 準備好傳進來（同 ApprovalRoute.gs 模式），
 * 試算 apvTravelQuote 與送單 apvSubmit／apvResubmit 共用 apvTravelCalc_，前端送來的任何算好的值一律不看。
 * 依賴 ApprovalTravelFare.gs（apvTraFare_、apvTraStationIdx_、APV_TRA_FARE_VER）。
 * ⚠ dzy 是 public repo：本檔不得出現真實同仁資料。
 *
 * 對外：
 *   apvTravelCalc_(input)        → {calc, amount, errors}（見函式註解的 input 形狀）
 *   apvTravelCfgSnap_(stored)    → {ok, cfg} 或 {ok:false, errors}：設定表最新一列（或 null＝用預設）→ 1.3 的 cfg 快照
 *   apvTravelCfgNorm_(raw)       → {ok, cfg} 或 {ok:false, errors}：管理者存設定時的驗證（spec 第 9 節範圍）
 *   apvTravelPlaceKey_(p)        → 起訖點的比對鍵（apv_geo.from_key／to_key 必須用這支產生）
 *   apvTravelItemLegs_(item)     → 同一段路查重用的有方向路段清單（dup_item；2026-12-14 B1）
 *   apvTravelStayCapOf_(cfg)     → 每晚住宿上限（設定快照沒有 stay_cap＝讀成 1,200）
 *   apvTravelStayFormula_(n,cap,paid,granted) → 住宿明細的算式文字（前端 travel-cards.js stayFormula 同一句）
 *   APV_TRAVEL_FLAG_LABEL        → 旗標代碼 → 中文
 */

// ── 預設設定（設定表沒有任何列時用；spec 1.4「沒有人存過設定前不寫任何列」）──
var APV_TRAVEL_CFG_DEFAULT = {
  rate_c: 450,          // 每公里 4.5 元 ×100
  park_cap: 240,        // 停車每個出差日合計上限
  meal_amt: 100,        // 餐費每個出差日
  meal_min_h: 6,        // 非直營地點出差時數門檻（≥）
  deadline_days: 30,    // 出差日後幾天內要送
  // 舊薪資 payTripNoMealPlace_ 的 6 個＋文心（主管 12/13）＋鼎兆元（spec Q4 推薦，主管未回前先照推薦）
  nomeal_keys: ['光復', '金山', '六張犁', '瑞光', '美村', '文心', '總部', '鼎兆元'],
  landmarks: []         // 程式不內建任何座標（spec 2.4）
};

// ── 需主管決定（spec 第 12 節）：先照推薦，改這裡的字母即可 ──
var APV_TRAVEL_Q2_SAME_STATION = 'A';  // 起站＝迄站：A 實付照給＋no_fare 旗標／B 不給（上限 0）／C 不設上限、不標記
var APV_TRAVEL_Q3_MIXED_DAY = 'A';     // 同天直營＋非直營：A 只算非直營時數／B 有一段直營就不給／C 有非直營就看全部時數

var APV_TRAVEL_MODES = ['hsr', 'tra', 'bus', 'taxi', 'metro'];
var APV_TRAVEL_MODE_NOCAP = ['metro'];          // 捷運、公車：不套上限
// 捷運公車沒有起訖站，無法分辨是不是同一段路：false＝捷運公車不查重（2026-12-14 大腦決定：每一筆都必須附各自的收據，同一張照片用兩筆本來就回 file_dup，所以不另外要求備註）；true＝同一天第二筆起一律當重複、要填備註
var APV_TRAVEL_METRO_DUP = false;
var APV_TRAVEL_ITEMS_MAX = 30;
var APV_TRAVEL_DAYS_MAX = 31;
var APV_TRAVEL_PAID_MAX = 100000;
var APV_TRAVEL_KM_MIN10 = 1;                    // 手填 0.1 公里
var APV_TRAVEL_KM_MAX10 = 5000;                 // 手填 500 公里
var APV_TRAVEL_TOTAL_MAX = 10000000;            // 同 APV_AMOUNT_MAX（ApprovalRoute.gs）；本檔獨立可測，所以另寫一份
var APV_TRAVEL_TRIP_MAX_AGE_MS = 2 * 60 * 60 * 1000;   // 出差單快照超過 2 小時要重抓（spec 4.4）
var APV_TRAVEL_TRIP_STALE_MS = 30 * 60 * 1000;         // 打卡端資料比快照早 30 分鐘以上＝trip_stale
var APV_TRAVEL_TZ_MS = 8 * 60 * 60 * 1000;             // 台北 UTC+8（無日光節約）
var APV_TRAVEL_GEO_FAIL = ['not_found', 'unavailable', 'quota'];
// 2026-12-16 主管定案：讀不到出差單（apv_trip_snap 該日 state＝unavailable）時整張單先不能送（新送、退回再送都一樣），不是只擋餐費。
//   這句是給申請人看的白話，前端 lib.js errText 也寫了同一句當保底；改字兩邊一起改。
var APV_TRAVEL_TRIP_UNAVAILABLE_MSG = '系統暫時讀不到出差單，請稍後再試；一直不行請找資訊部';
// 住宿（2026-12-14，人資辦法「連續出差外縣市有住宿需求〈需提報主管〉，補助 1200 元/天，發票開立統編」，主管同意每天最多 1,200）
var APV_TRAVEL_STAY_CAP_DEFAULT = 1200;                // 每晚上限預設；設定表舊版本沒有 stay_cap 欄＝讀成這個值
var APV_TRAVEL_STAY_NIGHTS_MAX = APV_TRAVEL_DAYS_MAX - 1;   // 一張單最多 31 天 → 最多住 30 晚
var APV_TRAVEL_STAY_REASON_MAX = 100;

var APV_TRAVEL_FLAG_LABEL = {
  manual_km: '手填公里',
  map_landmark: '用地標',
  no_fare: '查無自強號區間',
  cap_cut: '超過上限只給上限',
  no_trip_claim: '查無出差單（同仁申請餐費）',
  trip_pending: '出差單審核中',
  trip_unavailable: '出差單讀不到',
  trip_stale: '出差單資料超過 30 分鐘沒更新',
  dup_item: '同一天同一段路重複（看備註）',
  meal_dup: '這天餐費別張單已給'
};

// ============================================================
// 1. 小工具
// ============================================================

function apvTravelErr_(errors, path, code, msg) { errors.push({ path: path, code: code, msg: msg }); }

/** 'YYYY-MM-DD' 而且是真的日期 → UTC 毫秒（當天 00:00）；否則 null。 */
function apvTravelDayMs_(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
  var ms = Date.UTC(y, m - 1, d);
  var t = new Date(ms);
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return ms;
}
function apvTravelYmd_(ms) {
  var t = new Date(ms);
  var p = function (n) { return (n < 10 ? '0' : '') + n; };
  return t.getUTCFullYear() + '-' + p(t.getUTCMonth() + 1) + '-' + p(t.getUTCDate());
}
function apvTravelAddDays_(ymd, n) { return apvTravelYmd_(apvTravelDayMs_(ymd) + n * 86400000); }
/** 台北今天 */
function apvTravelToday_(nowMs) { return apvTravelYmd_(Math.floor((nowMs + APV_TRAVEL_TZ_MS) / 86400000) * 86400000); }

/** 整數元：number 整數或純數字字串；其他回 null。 */
function apvTravelInt_(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d{1,9}$/.test(v.trim())) return parseInt(v.trim(), 10);
  return null;
}
/** 數字（number 或數字字串）；不是回 null。 */
function apvTravelNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return null;
}
/** 去掉半形、全形空白（同舊薪資 payTripNoMealPlace_） */
function apvTravelStripSpace_(s) { return String(s == null ? '' : s).replace(/[\s　]/g, ''); }
/** 地址比對用：去空白、全形英數符號轉半形、英文小寫 */
function apvTravelNormText_(s) {
  return apvTravelStripSpace_(s).replace(/[！-～]/g, function (c) {
    return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
  }).toLowerCase();
}
/** 時刻（毫秒數字或 ISO 字串）→ 毫秒；不能解析回 null。 */
function apvTravelTimeMs_(v) {
  if (typeof v === 'number' && isFinite(v) && v > 0) return v;
  if (typeof v === 'string' && v) { var t = Date.parse(v); return isFinite(t) ? t : null; }
  return null;
}
function apvTravelHas_(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
/** 整數元加千分位（只給算式文字用；不依賴 toLocaleString，各環境一致） */
function apvTravelMoney_(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
/** 每晚住宿上限：快照有 stay_cap（整數）用它；沒有（舊設定版本、舊單快照）＝預設 1,200 */
function apvTravelStayCapOf_(cfg) {
  return cfg && Number.isInteger(cfg.stay_cap) && cfg.stay_cap >= 0 ? cfg.stay_cap : APV_TRAVEL_STAY_CAP_DEFAULT;
}
/** 住宿明細的算式文字，例「2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400」（前端 travel-cards.js stayFormula 必須產生同一句） */
function apvTravelStayFormula_(nights, capNight, paid, granted) {
  return nights + ' 晚 × 上限 ' + apvTravelMoney_(capNight) + '＝' + apvTravelMoney_(nights * capNight) + '，發票 ' + apvTravelMoney_(paid) + '，核給 ' + apvTravelMoney_(granted);
}
/** 住宿占用的每一晚：入住日 date 起連續 nights 晚（'YYYY-MM-DD' 陣列）；date 或晚數不合格回 null */
function apvTravelStayNights_(date, nights) {
  if (apvTravelDayMs_(date) === null || !Number.isInteger(nights) || nights < 1 || nights > APV_TRAVEL_STAY_NIGHTS_MAX) return null;
  var out = [];
  for (var i = 0; i < nights; i++) out.push(apvTravelAddDays_(date, i));
  return out;
}

/** 起訖點 → 比對鍵。{text} → 't:'＋正規化文字；{lm} → 'lm:'＋地標 id；不合格回 ''。 */
function apvTravelPlaceKey_(p) {
  if (!p || typeof p !== 'object') return '';
  var hasT = apvTravelHas_(p, 'text') && p.text != null && p.text !== '';
  var hasL = apvTravelHas_(p, 'lm') && p.lm != null && p.lm !== '';
  if (hasT === hasL) return '';
  if (hasL) return typeof p.lm === 'string' && /^[\w-]{1,40}$/.test(p.lm) ? 'lm:' + p.lm : '';
  if (typeof p.text !== 'string') return '';
  var t = apvTravelNormText_(p.text);
  return t ? 't:' + t : '';
}

/**
 * 同一段路的查重鍵（spec 6.4；2026-12-14 外部審查 B1 大腦決定）：回這筆明細「走過的有方向路段」清單，不含日期。
 *   開車：單程 A→B ＝ ['drive|A>B']；來回 ＝ ['drive|A>B', 'drive|B>A']（A、B＝apvTravelPlaceKey_ 的起訖鍵）。
 *         兩筆只要同一天、共用任一個有方向路段＝重複：來回 vs 同向單程、來回 vs 反向單程、來回 vs 來回（不論誰當起點）都算；
 *         「A→B 單程＋B→A 單程」兩筆不共用路段＝正常的去程＋回程，不算重複。
 *   大眾運輸：['transit|種類|起站>迄站']（有方向；每筆本來就是單程，去回兩筆不算重複）。
 *         捷運公車沒有起訖站 → 鍵是 'transit|metro|>'：同一天第二筆捷運公車一律算重複（無法分辨是不是同一段，保守處理，要填備註）。
 *   停車、申請餐費、起訖鍵不合格 → []（不查重；停車已有每日上限）。
 */
function apvTravelItemLegs_(it) {
  if (!it || typeof it !== 'object') return [];
  if (it.k === 'drive') {
    var a = apvTravelPlaceKey_(it.from), b = apvTravelPlaceKey_(it.to);
    if (!a || !b) return [];
    var out = ['drive|' + a + '>' + b];
    if (it.round === true && b + '>' + a !== a + '>' + b) out.push('drive|' + b + '>' + a);
    return out;
  }
  if (it.k === 'transit') {
    if (APV_TRAVEL_MODES.indexOf(it.mode) < 0) return [];
    if (it.mode === 'metro' && APV_TRAVEL_METRO_DUP !== true) return [];
    return ['transit|' + it.mode + '|' + String(it.st_from == null ? '' : it.st_from) + '>' + String(it.st_to == null ? '' : it.st_to)];
  }
  return [];
}

// ============================================================
// 2. 設定
// ============================================================

var APV_TRAVEL_CFG_FIELDS = ['rate_c', 'park_cap', 'meal_amt', 'meal_min_h', 'deadline_days', 'nomeal_keys'];

/** 檢查已存的設定（rate_c 形式）是否齊全、在範圍內。回 errors 陣列（空＝合格）。 */
function apvTravelCfgCheck_(c) {
  var errors = [];
  if (!c || typeof c !== 'object') { apvTravelErr_(errors, 'cfg', 'cfg_missing', '差旅設定讀不到'); return errors; }
  var intIn = function (k, lo, hi) {
    if (!apvTravelHas_(c, k) || !Number.isInteger(c[k]) || c[k] < lo || c[k] > hi) apvTravelErr_(errors, 'cfg.' + k, 'cfg_bad', '差旅設定「' + k + '」缺值或超出範圍');
  };
  intIn('rate_c', 1, 10000);
  intIn('park_cap', 0, 100000);
  intIn('meal_amt', 0, 10000);
  intIn('deadline_days', 1, 365);
  var h = c.meal_min_h;
  if (!apvTravelHas_(c, 'meal_min_h') || typeof h !== 'number' || !isFinite(h) || h < 0 || h > 24 || Math.abs(Math.round(h * 100) - h * 100) > 1e-6) {
    apvTravelErr_(errors, 'cfg.meal_min_h', 'cfg_bad', '差旅設定「meal_min_h」缺值或超出範圍');
  }
  // 住宿每晚上限：舊設定版本沒有這欄（讀成 1,200，不算壞）；有填就要是 0–100000 整數
  if (apvTravelHas_(c, 'stay_cap') && (!Number.isInteger(c.stay_cap) || c.stay_cap < 0 || c.stay_cap > 100000)) apvTravelErr_(errors, 'cfg.stay_cap', 'cfg_bad', '差旅設定「stay_cap」超出範圍');
  var ks = c.nomeal_keys;
  if (!Array.isArray(ks) || ks.length > 50 || ks.some(function (k) { return typeof k !== 'string' || !apvTravelStripSpace_(k) || k.length > 10; })) {
    apvTravelErr_(errors, 'cfg.nomeal_keys', 'cfg_bad', '差旅設定「不給餐費關鍵字」缺值或格式不對');
  }
  return errors;
}

/**
 * 設定表最新一列 → 1.3 的 cfg 快照。stored＝null（表是空的）→ 預設值、ver 0；
 * stored＝{ver, cfg}（cfg＝cfg_json 解析後，rate_c 形式）→ 欄位缺一個就回錯（不補預設、不當 0）。
 */
function apvTravelCfgSnap_(stored) {
  var src, ver;
  if (stored == null) { src = APV_TRAVEL_CFG_DEFAULT; ver = 0; }
  else {
    src = stored.cfg;
    ver = typeof stored.ver === 'string' && /^\d{1,9}$/.test(stored.ver) ? parseInt(stored.ver, 10) : stored.ver;
    if (typeof src === 'string') { try { src = JSON.parse(src); } catch (e) { src = null; } }
    if (!Number.isInteger(ver) || ver < 1) return { ok: false, errors: [{ path: 'cfg.ver', code: 'cfg_bad', msg: '差旅設定版本號不對' }] };
  }
  var errors = apvTravelCfgCheck_(src);
  if (errors.length) return { ok: false, errors: errors };
  var snap = {
    ver: ver, rate_c: src.rate_c, park_cap: src.park_cap, meal_amt: src.meal_amt, meal_min_h: src.meal_min_h,
    deadline_days: src.deadline_days, nomeal_keys: src.nomeal_keys.slice(), fare_ver: APV_TRA_FARE_VER
  };
  if (apvTravelHas_(src, 'stay_cap')) snap.stay_cap = src.stay_cap;     // 設定版本沒有這欄就不帶（讀的人用 apvTravelStayCapOf_ 當 1,200），舊設定的快照形狀逐字不變
  return { ok: true, cfg: snap };
}

/**
 * 管理者存設定：raw＝{rate（元，最多 2 位小數）, park_cap, meal_amt, meal_min_h, deadline_days, nomeal_keys:[…],
 * landmarks:[{id?, name, lat, lng, on}]} → {ok, cfg（存進 cfg_json 的形式，rate_c）} 或 {ok:false, errors}。
 * 範圍照 spec 第 9 節；地標 id 由呼叫端補（沒有 id 的是新地標）。
 */
function apvTravelCfgNorm_(raw) {
  var errors = [];
  if (!raw || typeof raw !== 'object') return { ok: false, errors: [{ path: 'cfg', code: 'bad_request', msg: '設定格式不對' }] };
  var rate = apvTravelNum_(raw.rate);
  var rateC = rate === null ? null : Math.round(rate * 100);
  if (rate === null || rate < 0.01 || rate > 100 || Math.abs(rateC - rate * 100) > 1e-6) {
    apvTravelErr_(errors, 'rate', 'bad_range', '每公里費率要 0.01–100 元、最多 2 位小數');
  }
  var intField = function (k, lo, hi, label) {
    var v = apvTravelInt_(raw[k]);
    if (v === null || v < lo || v > hi) { apvTravelErr_(errors, k, 'bad_range', label + '要 ' + lo + '–' + hi + ' 的整數'); return null; }
    return v;
  };
  var park = intField('park_cap', 0, 100000, '停車每日上限');
  var meal = intField('meal_amt', 0, 10000, '餐費金額');
  var dl = intField('deadline_days', 1, 365, '送單期限天數');
  var stay = raw.stay_cap === undefined ? undefined : intField('stay_cap', 0, 100000, '住宿每晚上限');     // 沒帶＝舊前端，不補值（apvTravelCfgSave 沿用目前版本）
  var mh = apvTravelNum_(raw.meal_min_h);
  if (mh === null || mh < 0 || mh > 24 || Math.abs(Math.round(mh * 100) - mh * 100) > 1e-6) {
    apvTravelErr_(errors, 'meal_min_h', 'bad_range', '餐費門檻時數要 0–24、最多 2 位小數');
  }
  var keys = [];
  if (!Array.isArray(raw.nomeal_keys) || raw.nomeal_keys.length > 50) apvTravelErr_(errors, 'nomeal_keys', 'bad_range', '不給餐費關鍵字最多 50 個');
  else {
    raw.nomeal_keys.forEach(function (k, i) {
      var t = apvTravelStripSpace_(k);
      if (typeof k !== 'string' || !t || t.length > 10) apvTravelErr_(errors, 'nomeal_keys.' + i, 'bad_range', '關鍵字每個 1–10 字');
      else if (keys.indexOf(t) < 0) keys.push(t);
    });
  }
  var lms = [];
  var lmIn = raw.landmarks == null ? [] : raw.landmarks;
  if (!Array.isArray(lmIn) || lmIn.length > 200) apvTravelErr_(errors, 'landmarks', 'bad_range', '地標最多 200 筆');
  else {
    var seen = {};
    lmIn.forEach(function (l, i) {
      var p = 'landmarks.' + i;
      if (!l || typeof l !== 'object') { apvTravelErr_(errors, p, 'bad_request', '地標格式不對'); return; }
      var name = typeof l.name === 'string' ? l.name.trim() : '';
      var lat = apvTravelNum_(l.lat), lng = apvTravelNum_(l.lng);
      if (!name || name.length > 40) apvTravelErr_(errors, p + '.name', 'bad_range', '地標名稱 1–40 字');
      if (lat === null || lat < 21.8 || lat > 25.4) apvTravelErr_(errors, p + '.lat', 'bad_range', '緯度要在台灣範圍（21.8–25.4）');
      if (lng === null || lng < 119.3 || lng > 122.1) apvTravelErr_(errors, p + '.lng', 'bad_range', '經度要在台灣範圍（119.3–122.1）');
      var id = l.id == null || l.id === '' ? '' : String(l.id);
      if (id && (!/^[\w-]{1,40}$/.test(id) || seen[id])) apvTravelErr_(errors, p + '.id', 'bad_request', '地標代碼重複或格式不對');
      if (id) seen[id] = true;
      lms.push({ id: id, name: name, lat: lat, lng: lng, on: l.on !== false });
    });
  }
  if (errors.length) return { ok: false, errors: errors };
  var out = { rate_c: rateC, park_cap: park, meal_amt: meal, meal_min_h: mh, deadline_days: dl, nomeal_keys: keys, landmarks: lms };
  if (stay !== undefined) out.stay_cap = stay;
  return { ok: true, cfg: out };
}

/** 收據檔號 → 內容雜湊（sha256 小寫 64 碼）；查不到或格式不對回 ''（呼叫端一律不放行） */
function apvTravelSha_(map, id) {
  if (!apvTravelHas_(map, id)) return '';
  var v = typeof map[id] === 'string' ? map[id].trim().toLowerCase() : '';
  return /^[0-9a-f]{64}$/.test(v) ? v : '';
}

// ============================================================
// 3. 主計算
// ============================================================

/**
 * input：
 *   body      同仁送的 1.2 輸入（原樣；任何算好的值都不看）
 *   cfg       1.3 cfg 快照（新送／再送＝apvTravelCfgSnap_(設定表最新一列)；重算已送的單＝該單 body_json.cfg）
 *   emp       送件人工號（token 本人；geo 紀錄 owner 要等於它）
 *   now_ms    現在（毫秒）；「今天」＝台北日期
 *   base_date 選填：再送時原單 created_at 的台北日期（期限從這天往前算，spec 6.4）；新送不給
 *   base_range 選填：再送時原單「第 1 版」（created_at 那次送出）的 {date_from, date_to}。
 *             2026-12-14 外部審查 B2：只有這次的起訖日「整段」落在 base_range 內，期限才沿用 base_date；
 *             有任何一天超出、或沒給 base_range（讀不到第 1 版）→ 整張用今天當基準（等同新送）。
 *   form_id   選填：再送時原單 id（others 裡同 id 的會被排除，不跟自己比）
 *   trips     {'YYYY-MM-DD': {state, fetched_at, fresh_at, rows:[{place, why, hours, start, end, status, store}]}}（apv_trip_snap）
 *   geos      {geo_id: {id, owner, from_key, to_key, from_text, to_text, from_label, to_label, meters, status, superseded?}}（apv_geo）
 *             superseded＝true：這筆失敗紀錄之後，同起訖已查得到距離（座標對快取命中，或有較新的成功紀錄）→ 不能再拿來手填（2026-12-14 審查很少見①）
 *   others    [{id, body}]：同一送件人其他「簽核中／待出帳／已結案／例外」的 travel 單（body＝存的 body_json，物件或字串）
 *   stay_on   住宿開關（Approvals.gs apvTravelStayOn_）：恰好 true 才能報 k:'stay'（新送含住宿的單）；沒給或不是 true＝拒收（stay_off）。
 *             退回再送：原單本來就有住宿的才傳 true（Approvals.gs apvTravelRun_）；不含住宿的單完全不看這個值。
 *   no_mapping 選填：true＝送件人在平台沒有任何已確認的打卡帳號對照（由 Approvals.gs apvTravelRun_ 送出當下重查；
 *             確認不了時不傳）。只影響「讀不到出差單」的處理：true 時維持 2026-12-16 之前的行為（不整張擋，只那天沒有餐費）；其他值＝整張擋。
 *   file_sha  {收據檔號: sha256 小寫 64 碼}：這張單與 others 用到的收據照片的「內容雜湊」。2026-12-14 外部審查第 2 輪 B1：
 *             雜湊是 mini 在上傳時對落地檔案自己算的（apv.js filePut）、由 apvFileRegister_ 存進 apv_files，前端傳不進來；
 *             由 apvTravelRun_ 只挑「送件人自己的收據」填進來。同一張單內、或跟 others 之間雜湊相同＝同一張照片 → file_dup；
 *             查不到雜湊（舊檔、檔案帳缺列、不是本人的檔）一律不放行：這張單的明細回 file_hash_missing，others 的回 other_form_bad。
 * 回 {calc（1.3 形狀）, amount（＝calc.totals.total）, errors:[{path, code, msg}]}；errors 非空＝不能送。
 * 有錯的明細 calc＝null、不算進合計。
 */
function apvTravelCalc_(input) {
  var errors = [];
  var inp = input || {};
  var body = inp.body;
  var out = { calc: null, amount: 0, errors: errors };
  if (!body || typeof body !== 'object' || Array.isArray(body)) { apvTravelErr_(errors, 'body', 'bad_request', '單據格式不對'); return out; }

  // ── 設定快照 ──
  var cfg = inp.cfg;
  var cfgErr = apvTravelCfgCheck_(cfg);
  if (!cfgErr.length) {
    if (!Number.isInteger(cfg.ver) || cfg.ver < 0) apvTravelErr_(cfgErr, 'cfg.ver', 'cfg_bad', '差旅設定版本號不對');
    if (cfg.fare_ver !== APV_TRA_FARE_VER) apvTravelErr_(cfgErr, 'cfg.fare_ver', 'fare_ver_mismatch', '這張單用的票價表版本（' + cfg.fare_ver + '）跟系統現在的（' + APV_TRA_FARE_VER + '）不同，不能用新票價重算');
  }
  if (cfgErr.length) { Array.prototype.push.apply(errors, cfgErr); return out; }
  var snap = {
    ver: cfg.ver, rate_c: cfg.rate_c, park_cap: cfg.park_cap, meal_amt: cfg.meal_amt, meal_min_h: cfg.meal_min_h,
    deadline_days: cfg.deadline_days, nomeal_keys: cfg.nomeal_keys.slice(), fare_ver: cfg.fare_ver
  };
  if (apvTravelHas_(cfg, 'stay_cap')) snap.stay_cap = cfg.stay_cap;    // 舊快照沒有就不帶（不含住宿的單輸出逐字不變）；含住宿但沒有時在明細迴圈補 1,200
  var stayCap = apvTravelStayCapOf_(cfg);

  var nowMs = inp.now_ms;
  if (typeof nowMs !== 'number' || !isFinite(nowMs) || nowMs <= 0) { apvTravelErr_(errors, 'now_ms', 'bad_request', '缺現在時間'); return out; }
  var today = apvTravelToday_(nowMs);
  var emp = String(inp.emp || '');
  if (!emp) { apvTravelErr_(errors, 'emp', 'bad_request', '缺送件人'); return out; }

  // ── 表頭 ──
  if (body.v !== 1) apvTravelErr_(errors, 'v', 'bad_request', '單據版本不對');
  var desc = typeof body.desc === 'string' ? body.desc.trim() : '';
  if (!desc || desc.length > 200) apvTravelErr_(errors, 'desc', 'bad_desc', '出差事由摘要要 1–200 字');
  var df = body.date_from, dt = body.date_to;
  var dfMs = apvTravelDayMs_(df), dtMs = apvTravelDayMs_(dt);
  if (dfMs === null) apvTravelErr_(errors, 'date_from', 'bad_date', '出差起日格式不對');
  if (dtMs === null) apvTravelErr_(errors, 'date_to', 'bad_date', '出差迄日格式不對');
  var datesOk = dfMs !== null && dtMs !== null;
  if (datesOk && dfMs > dtMs) { apvTravelErr_(errors, 'date_to', 'bad_date', '迄日不能早於起日'); datesOk = false; }
  if (datesOk && (dtMs - dfMs) / 86400000 + 1 > APV_TRAVEL_DAYS_MAX) { apvTravelErr_(errors, 'date_to', 'too_many_days', '一張單最多 ' + APV_TRAVEL_DAYS_MAX + ' 天'); datesOk = false; }
  if (datesOk && dt > today) apvTravelErr_(errors, 'date_to', 'future_date', '出差日還沒到，不能先送');
  var base = today;
  if (inp.base_date != null && inp.base_date !== '') {
    if (apvTravelDayMs_(inp.base_date) === null || inp.base_date > today) apvTravelErr_(errors, 'base_date', 'bad_request', '原單送出日不對');
    else {
      // B2：再送只在「同一趟」（起訖日整段落在原單第 1 版的起訖日內）時沿用原單送出日；超出一天就照新送算（不讓原單的寬限借給另一趟）
      var br = inp.base_range;
      var brOk = br && typeof br === 'object' && apvTravelDayMs_(br.date_from) !== null && apvTravelDayMs_(br.date_to) !== null && br.date_from <= br.date_to;
      if (brOk && datesOk && df >= br.date_from && dt <= br.date_to) base = inp.base_date;
    }
  }
  var earliest = apvTravelAddDays_(base, -snap.deadline_days);
  if (datesOk && df < earliest) apvTravelErr_(errors, 'date_from', 'too_late', '超過送單期限：出差日後 ' + snap.deadline_days + ' 天內要送（最早 ' + earliest + '）');

  var days = [];
  var dayIdx = Object.create(null);
  if (datesOk) {
    for (var ms = dfMs; ms <= dtMs; ms += 86400000) { var d0 = apvTravelYmd_(ms); dayIdx[d0] = days.length; days.push(d0); }
  }
  var inRange = function (d) { return datesOk && apvTravelHas_(dayIdx, d); };

  // ── 其他有效差旅單：已核給的停車（每天）、餐費（每天）、明細查重鍵 ──
  var otherPark = Object.create(null), otherMeal = Object.create(null), otherLeg = Object.create(null);
  var otherNight = Object.create(null);   // 住宿：每一晚（日期）→ 本人其他有效差旅單 id（同一人同一晚不可重複）
  var fileSha = inp.file_sha && typeof inp.file_sha === 'object' ? inp.file_sha : Object.create(null);
  var otherSha = Object.create(null);     // 收據內容雜湊 → 其他有效差旅單 id（B1 第 2 輪：同一張照片重新上傳也會命中）
  (Array.isArray(inp.others) ? inp.others : []).forEach(function (o, oi) {
    if (!o || (inp.form_id && o.id === inp.form_id)) return;
    var ob = o.body;
    if (typeof ob === 'string') { try { ob = JSON.parse(ob); } catch (e) { ob = null; } }
    var otherBadSha = false;
    if (!ob || !Array.isArray(ob.items) || !Array.isArray(ob.days)) { apvTravelErr_(errors, 'others.' + oi, 'other_form_bad', '你的另一張差旅單（' + (o.id || '?') + '）讀不到明細，無法確認停車與餐費有沒有重複，請聯絡管理者'); return; }
    ob.days.forEach(function (dd) {
      if (dd && dd.meal && dd.meal.amount > 0 && !otherMeal[dd.date]) otherMeal[dd.date] = o.id;
    });
    ob.items.forEach(function (it) {
      if (!it) return;
      if (it.k === 'stay') {
        var onights = apvTravelStayNights_(it.date, it.nights);
        if (!onights) { apvTravelErr_(errors, 'others.' + oi, 'other_form_bad', '你的另一張差旅單（' + (o.id || '?') + '）住宿的日期或晚數讀不到，無法確認住宿有沒有重複，請聯絡管理者'); return; }
        onights.forEach(function (nd) { if (!otherNight[nd]) otherNight[nd] = String(o.id || '?'); });
      }
      if (it.k === 'park') {
        var g = it.calc && it.calc.granted;
        if (!Number.isInteger(g) || g < 0) { apvTravelErr_(errors, 'others.' + oi, 'other_form_bad', '你的另一張差旅單（' + (o.id || '?') + '）停車金額讀不到，請聯絡管理者'); return; }
        otherPark[it.date] = (otherPark[it.date] || 0) + g;
      }
      apvTravelItemLegs_(it).forEach(function (lg) {
        var sk = it.date + '#' + lg;
        if (!otherLeg[sk]) otherLeg[sk] = String(o.id || '?');
      });
      var of = typeof it.file === 'string' ? it.file.trim() : '';
      if (of && !otherBadSha) {
        var osha = apvTravelSha_(fileSha, of);
        if (!osha) otherBadSha = true;
        else if (!otherSha[osha]) otherSha[osha] = String(o.id || '?');
      }
    });
    if (otherBadSha) apvTravelErr_(errors, 'others.' + oi, 'other_form_bad', '你的另一張差旅單（' + (o.id || '?') + '）有收據照片查不到檢查碼，無法確認有沒有重複使用同一張照片，請聯絡管理者');
  });

  // ── 明細 ──
  var itemsIn = body.items;
  var items = [];
  // 2026-12-13 大腦決定（travel-progress.md 決定紀錄）：明細 0–30 筆；0 筆時至少要有一天的餐費核給金額 > 0（見下方合計檢查）
  if (!Array.isArray(itemsIn) || itemsIn.length > APV_TRAVEL_ITEMS_MAX) {
    apvTravelErr_(errors, 'items', 'bad_items', '明細最多 ' + APV_TRAVEL_ITEMS_MAX + ' 筆');
    itemsIn = Array.isArray(itemsIn) ? itemsIn.slice(0, APV_TRAVEL_ITEMS_MAX) : [];
  }
  var geos = inp.geos && typeof inp.geos === 'object' ? inp.geos : {};
  var parkLeft = Object.create(null);
  var claimByDate = Object.create(null);
  var fileSeen = Object.create(null);
  var shaSeen = Object.create(null);   // 收據內容雜湊 → 這張單第幾筆（B1 第 2 輪）
  var seenLeg = Object.create(null);   // 日期#有方向路段 → 這張單第幾筆（B1 單內查重）
  var seenNight = Object.create(null); // 住宿：每一晚 → 這張單第幾筆（同單不可同一晚報兩次）
  var hasStay = false;
  var stayTotal = 0;
  var warns = [];
  var totals = { drive: 0, transit: 0, park: 0, meal: 0, total: 0 };

  itemsIn.forEach(function (raw, i) {
    var p = 'items.' + i;
    var e0 = errors.length;
    var err = function (sub, code, msg) { apvTravelErr_(errors, sub ? p + '.' + sub : p, code, msg); };
    if (!raw || typeof raw !== 'object') { err('', 'bad_item', '這筆格式不對'); items.push({ k: '', date: '', calc: null }); return; }
    var k = raw.k;
    var date = raw.date;
    if (apvTravelDayMs_(date) === null) err('date', 'bad_date', '日期格式不對');
    else if (!inRange(date)) err('date', 'date_out', '日期要在出差起訖日內');
    var needFile = k === 'transit' || k === 'park' || k === 'stay';
    var file = typeof raw.file === 'string' ? raw.file.trim() : '';
    // 開車騎車的收據選填（2026-12-30）：沒帶照常送；有帶就跟其他收據一樣檢查
    var hasFile = needFile || (k === 'drive' && raw.file != null && raw.file !== '');
    if (hasFile && (!file || file.length > 64)) err('file', 'need_file', '要附 1 張收據或票根照片');
    if (!hasFile && raw.file != null && raw.file !== '') err('file', 'no_file', '這種明細不用附照片');
    if (hasFile && file && fileSeen[file] !== undefined) err('file', 'file_dup', '同一張照片不能用在兩筆明細（第 ' + (fileSeen[file] + 1) + ' 筆已用過）');
    else if (hasFile && file) {
      fileSeen[file] = i;
      // B1 第 2 輪：不只比檔號，也比內容雜湊（同一張照片上傳兩次會有兩個檔號）
      var sha = apvTravelSha_(fileSha, file);
      if (!sha) err('file', 'file_hash_missing', '這張照片查不到檢查碼，無法確認有沒有重複使用，請刪掉重新上傳這張照片');
      else if (apvTravelHas_(shaSeen, sha)) err('file', 'file_dup', '這張照片內容和第 ' + (shaSeen[sha] + 1) + ' 筆的收據相同，同一張照片不能用在兩筆明細');
      else if (apvTravelHas_(otherSha, sha)) err('file', 'file_dup', '這張照片和你的另一張差旅單（' + otherSha[sha] + '）已經用過的收據相同，同一張照片不能重複報');
      else shaSeen[sha] = i;
    }
    var note = raw.note == null ? '' : String(raw.note).trim();
    if (note.length > 100) err('note', 'bad_note', '備註最多 100 字');
    var it, calc = null;

    if (k === 'drive') {
      var fk = apvTravelPlaceKey_(raw.from), tk = apvTravelPlaceKey_(raw.to);
      if (!fk) err('from', 'bad_place', '起點要填地址或選地標');
      if (!tk) err('to', 'bad_place', '終點要填地址或選地標');
      if (raw.round !== true && raw.round !== false) err('round', 'bad_round', '要選單程或來回');
      var place = function (x) { return x && x.lm ? { lm: String(x.lm) } : { text: x && typeof x.text === 'string' ? x.text.trim() : '' }; };
      it = { k: 'drive', date: date, from: place(raw.from), to: place(raw.to), round: raw.round === true, note: note };
      if (file) it.file = file;     // 沒附就沒有這個鍵（跟改版前的單一樣）
      if (fk && it.from.text && it.from.text.length > 100) err('from', 'bad_place', '起點最多 100 字');
      if (tk && it.to.text && it.to.text.length > 100) err('to', 'bad_place', '終點最多 100 字');
      var manual = raw.manual_km != null && raw.manual_km !== '';
      var hasGeo = raw.geo_id != null && raw.geo_id !== '';
      var g = null, km10 = null, src = '', flags = [];
      var geoOf = function (id) { return typeof id === 'string' && apvTravelHas_(geos, id) ? geos[id] : null; };
      var geoMatch = function (rec) { return rec && String(rec.owner) === emp && rec.from_key === fk && rec.to_key === tk; };
      if (manual === hasGeo) err('', manual ? 'drive_both' : 'drive_no_km', manual ? '地圖查得與手填公里只能擇一' : '要先按「查距離」');
      else if (hasGeo) {
        g = geoOf(raw.geo_id);
        if (!g || !geoMatch(g)) err('geo_id', 'geo_bad', '地圖查詢紀錄不符（不是你查的、或起訖點改過），請重新查距離');
        else if (g.status !== 'ok') err('geo_id', 'geo_bad', '這筆地圖查詢沒有成功，不能用');
        else if (typeof g.meters !== 'number' || !isFinite(g.meters) || g.meters <= 0) err('geo_id', 'geo_bad', '地圖查詢沒有距離，請重新查距離');
        else {
          km10 = Math.round(g.meters / 100);
          if (km10 < 1) { err('geo_id', 'km_zero', '起點終點距離不到 0.1 公里'); km10 = null; }
          src = (it.from.lm || it.to.lm) ? 'landmark' : 'map';
          if (src === 'landmark') flags.push('map_landmark');
          it.geo_id = raw.geo_id;
        }
      } else {
        var mk = apvTravelNum_(raw.manual_km);
        var mk10 = mk === null ? null : Math.round(mk * 10);
        g = geoOf(raw.geo_fail_id);
        if (mk === null || mk10 < APV_TRAVEL_KM_MIN10 || mk10 > APV_TRAVEL_KM_MAX10 || Math.abs(mk10 - mk * 10) > 1e-6) err('manual_km', 'bad_km', '公里數要 0.1–500、最多 1 位小數');
        else if (!g || !geoMatch(g) || APV_TRAVEL_GEO_FAIL.indexOf(g.status) < 0) err('geo_fail_id', 'manual_not_allowed', '要先用同樣的起訖點查過地圖、而且查不到，才能手填公里數');
        else if (g.superseded === true) err('geo_fail_id', 'manual_not_allowed', '這段起訖現在地圖查得到距離了，手填公里不能用，請按「重新查」');
        else {
          km10 = mk10; src = 'manual'; flags.push('manual_km');
          it.manual_km = mk10 / 10; it.geo_fail_id = raw.geo_fail_id;
        }
      }
      if (errors.length === e0 && km10 !== null) {
        var legs = it.round ? 2 : 1;
        var amt = Math.floor((km10 * snap.rate_c * legs + 500) / 1000);
        var lab = function (lbl, txt, pl) { return String(lbl || txt || (pl.lm ? pl.lm : pl.text) || ''); };
        calc = { src: src, km10: km10, legs: legs, rate_c: snap.rate_c, amount: amt,
          from_label: lab(g.from_label, g.from_text, it.from), to_label: lab(g.to_label, g.to_text, it.to), flags: flags };
        totals.drive += amt;
      }
    } else if (k === 'transit') {
      var mode = raw.mode;
      var paid = apvTravelInt_(raw.paid);
      if (APV_TRAVEL_MODES.indexOf(mode) < 0) err('mode', 'bad_mode', '交通種類不對');
      if (paid === null || paid < 1 || paid > APV_TRAVEL_PAID_MAX) err('paid', 'bad_paid', '實付金額要 1–' + APV_TRAVEL_PAID_MAX + ' 的整數元');
      var nocap = APV_TRAVEL_MODE_NOCAP.indexOf(mode) >= 0;
      var sf = nocap ? '' : String(raw.st_from == null ? '' : raw.st_from);
      var stt = nocap ? '' : String(raw.st_to == null ? '' : raw.st_to);
      if (!nocap && APV_TRAVEL_MODES.indexOf(mode) >= 0) {
        if (apvTraStationIdx_(sf) < 0) err('st_from', 'bad_station', '要選起站（最近的火車站）');
        if (apvTraStationIdx_(stt) < 0) err('st_to', 'bad_station', '要選迄站（最近的火車站）');
      }
      it = { k: 'transit', date: date, mode: mode, st_from: sf, st_to: stt, paid: paid, file: file, note: note };
      if (errors.length === e0) {
        var tf = [];
        if (nocap) calc = { cap: null, cap_src: 'none', granted: paid, flags: tf };
        else if (sf === stt) {
          if (APV_TRAVEL_Q2_SAME_STATION === 'B') { tf.push('no_fare'); if (paid > 0) tf.push('cap_cut'); calc = { cap: 0, cap_src: 'no_fare', granted: 0, flags: tf }; }
          else if (APV_TRAVEL_Q2_SAME_STATION === 'C') calc = { cap: null, cap_src: 'no_fare', granted: paid, flags: tf };
          else { tf.push('no_fare'); calc = { cap: null, cap_src: 'no_fare', granted: paid, flags: tf }; }
        } else {
          var cap = apvTraFare_(sf, stt);
          if (cap === null) err('st_to', 'fare_missing', '票價表查不到這個區間，請聯絡管理者');
          else {
            if (paid > cap) tf.push('cap_cut');
            calc = { cap: cap, cap_src: 'tra', granted: Math.min(paid, cap), flags: tf };
          }
        }
        if (calc) totals.transit += calc.granted;
      }
    } else if (k === 'park') {
      var pp = apvTravelInt_(raw.paid);
      if (pp === null || pp < 1 || pp > APV_TRAVEL_PAID_MAX) err('paid', 'bad_paid', '實付金額要 1–' + APV_TRAVEL_PAID_MAX + ' 的整數元');
      it = { k: 'park', date: date, paid: pp, file: file, note: note };
      if (errors.length === e0) {
        if (!apvTravelHas_(parkLeft, date)) parkLeft[date] = snap.park_cap - (otherPark[date] || 0);
        var left = Math.max(parkLeft[date], 0);
        var gr = Math.min(pp, left);
        calc = { day_cap_left: left, granted: gr, flags: gr < pp ? ['cap_cut'] : [] };
        parkLeft[date] = left - gr;
        totals.park += gr;
      }
    } else if (k === 'stay') {
      // 住宿（2026-12-14）：入住日、晚數、發票總金額、收據、事由。核給＝min(發票總金額, 晚數 × 每晚上限)；金額只在這裡算
      hasStay = true;
      var nights = apvTravelInt_(raw.nights);
      var inv = apvTravelInt_(raw.paid);
      var sreason = raw.reason == null ? '' : String(raw.reason).trim();
      if (inp.stay_on !== true) err('k', 'stay_off', '住宿補助目前還沒開放送單');
      if (nights === null || nights < 1 || nights > APV_TRAVEL_STAY_NIGHTS_MAX) { err('nights', 'bad_nights', '住宿晚數要 1–' + APV_TRAVEL_STAY_NIGHTS_MAX + ' 的整數'); nights = null; }
      if (inv === null || inv < 1 || inv > APV_TRAVEL_PAID_MAX) err('paid', 'bad_paid', '發票總金額要 1–' + APV_TRAVEL_PAID_MAX + ' 的整數元');
      if (!sreason || sreason.length > APV_TRAVEL_STAY_REASON_MAX) err('reason', 'stay_need_reason', '請寫住宿原因，以及已向哪位主管提報（最多 ' + APV_TRAVEL_STAY_REASON_MAX + ' 字）');
      it = { k: 'stay', date: date, nights: nights === null ? raw.nights : nights, paid: inv === null ? raw.paid : inv, file: file, reason: sreason };
      if (nights !== null && inRange(date)) {
        // 入住日 ≥ 出差起日（上面 inRange 已檢查）、入住日＋晚數 ≤ 出差迄日（離開日不能超過迄日；當天來回沒有「晚」可報）
        if (apvTravelAddDays_(date, nights) > dt) err('nights', 'stay_out', '入住 ' + date + ' 住 ' + nights + ' 晚，離開日 ' + apvTravelAddDays_(date, nights) + ' 超過出差迄日 ' + dt + '（住宿要在迄日前離開；當天來回不能報住宿）');
        // 同一人同一晚不可重複：同單前面的明細、本人其他有效差旅單（退回、撤回、作廢的不在 others 裡；再送時原單排除）
        var nightList = apvTravelStayNights_(date, nights);
        var sameDup = [], sameAt = -1, otherDup = [], otherAt = '';
        nightList.forEach(function (nd) {
          if (apvTravelHas_(seenNight, nd)) { sameDup.push(nd); if (sameAt < 0) sameAt = seenNight[nd]; }
          if (otherNight[nd]) { otherDup.push(nd); if (!otherAt) otherAt = otherNight[nd]; }
        });
        if (sameDup.length || otherDup.length) {
          var dupMsg = [];
          if (sameDup.length) dupMsg.push(sameDup.join('、') + ' 這幾晚已經在這張單第 ' + (sameAt + 1) + ' 筆報過住宿');
          if (otherDup.length) dupMsg.push(otherDup.join('、') + ' 這幾晚已經在你的另一張差旅單（' + otherAt + '）報過住宿');
          err('date', 'stay_dup', '同一晚不能重複報住宿：' + dupMsg.join('；'));
        }
        nightList.forEach(function (nd) { if (!apvTravelHas_(seenNight, nd)) seenNight[nd] = i; });
      }
      if (errors.length === e0) {
        var capTotal = nights * stayCap;
        var sgr = Math.min(inv, capTotal);
        calc = { nights: nights, cap_night: stayCap, cap_total: capTotal, granted: sgr, flags: inv > capTotal ? ['cap_cut'] : [] };
        stayTotal += sgr;
      }
    } else if (k === 'meal_claim') {
      // 2026-12-16：同仁已不能申請餐費。這裡仍照舊解析（日期、重複、附檔檢查），好讓逐日判斷處回 claim_no_trip／claim_has_trip 的明確錯誤
      it = { k: 'meal_claim', date: date };
      if (errors.length === e0) {
        if (claimByDate[date] !== undefined) err('', 'claim_dup', '同一天只能申請一次餐費');
        else claimByDate[date] = i;     // calc 在下面逐日判斷時補上
      }
    } else {
      err('k', 'bad_item', '明細種類不對');
      it = { k: '', date: date };
    }
    if (it.k !== 'meal_claim') it.calc = errors.length === e0 ? calc : null;
    else it.calc = null;
    items.push(it);
    // B1（2026-12-14 外部審查，大腦決定）：同一天同一段路（apvTravelItemLegs_）在這張單前面的明細、或本人其他有效差旅單已經有 →
    //   這筆一定要填備註說明為什麼有第二趟，沒填回 dup_need_note（不能送）；有填照算，這筆旗標 dup_item＋整張 warns 一筆（簽核人看得到備註）
    if (errors.length === e0 && it.calc && (it.k === 'drive' || it.k === 'transit')) {
      var legs = apvTravelItemLegs_(it);
      var sameIdx = -1, otherId = '';
      legs.forEach(function (lg) {
        var key = date + '#' + lg;
        if (sameIdx < 0 && apvTravelHas_(seenLeg, key)) sameIdx = seenLeg[key];
        if (!otherId && otherLeg[key]) otherId = otherLeg[key];
      });
      legs.forEach(function (lg) { var key = date + '#' + lg; if (!apvTravelHas_(seenLeg, key)) seenLeg[key] = i; });
      if (sameIdx >= 0 || otherId) {
        if (!note) {
          var where = sameIdx >= 0 ? '這張單第 ' + (sameIdx + 1) + ' 筆' : '你的另一張差旅單（' + otherId + '）';
          err('note', 'dup_need_note', '同一天同一段路' + where + '已經報過' + (it.k === 'transit' && it.mode === 'metro' ? '（捷運公車沒有起訖站，同一天第二筆起都要寫）' : '') + '；若真的跑了第二趟，請在這筆的備註寫明原因，例如「下午再去一次」');
          if (it.k === 'drive') totals.drive -= it.calc.amount; else totals.transit -= it.calc.granted;
          it.calc = null;     // 有錯的明細 calc＝null、不算進合計（同其他錯誤）
        } else {
          it.calc.flags.push('dup_item');
          warns.push({ code: 'dup_item', date: date, k: it.k, item: i, same_item: sameIdx >= 0 ? sameIdx : null, other_form: otherId, note: note });
        }
      }
    }
  });

  // ── 逐日：出差單、餐費 ──
  var trips = inp.trips && typeof inp.trips === 'object' ? inp.trips : {};
  var dayOut = [];
  var tripUnavailableSeen = false;
  days.forEach(function (d) {
    var p = 'days.' + d;
    var ts = apvTravelHas_(trips, d) ? trips[d] : null;
    var fetched = ts ? apvTravelTimeMs_(ts.fetched_at) : null;
    if (!ts || fetched === null || nowMs - fetched > APV_TRAVEL_TRIP_MAX_AGE_MS) {
      apvTravelErr_(errors, p, 'trip_refresh', d + ' 的出差單資料要重新讀取');
      dayOut.push({ date: d, trip: null, meal: { amount: 0, basis: 'none', reason: '出差單資料要重新讀取', hours_counted: null } });
      return;
    }
    var st = ts.state;
    if (['ok', 'none', 'pending', 'unavailable'].indexOf(st) < 0 || (st !== 'unavailable' && !Array.isArray(ts.rows))) {
      apvTravelErr_(errors, p, 'trip_bad', d + ' 的出差單資料格式不對，請重新讀取');
      dayOut.push({ date: d, trip: null, meal: { amount: 0, basis: 'none', reason: '出差單資料格式不對', hours_counted: null } });
      return;
    }
    var rows = st === 'unavailable' ? [] : ts.rows.map(function (r) {
      r = r || {};
      var row = { place: String(r.place == null ? '' : r.place), why: String(r.why == null ? '' : r.why), hours: r.hours == null ? '' : r.hours,
        start: String(r.start == null ? '' : r.start), end: String(r.end == null ? '' : r.end), status: String(r.status == null ? '' : r.status), store: String(r.store == null ? '' : r.store) };
      if (r.hours_raw_bad === true) row.hours_raw_bad = true;      // mini 標的壞時數：快照保留、判斷時優先看它（第 2 輪很少見②）
      return row;
    });
    var approved = rows.filter(function (r) { return r.status === 'approved'; });
    var hasPending = rows.some(function (r) { return r.status === 'pending'; });
    var state = st === 'unavailable' ? 'unavailable' : approved.length ? 'ok' : hasPending ? 'pending' : 'none';
    var fresh = apvTravelTimeMs_(ts.fresh_at);
    if (state !== 'unavailable' && (fresh === null || fetched - fresh >= APV_TRAVEL_TRIP_STALE_MS)) warns.push({ code: 'trip_stale', date: d });
    var trip = { state: state, fetched_at: ts.fetched_at, fresh_at: ts.fresh_at == null ? null : ts.fresh_at, rows: rows };
    var meal = { amount: 0, basis: 'none', reason: '', hours_counted: null };
    var ci = claimByDate[d];
    var claimIt = ci !== undefined ? items[ci] : null;

    if (state === 'ok') {
      if (claimIt) apvTravelErr_(errors, 'items.' + ci, 'claim_has_trip', d + ' 有已核准的出差單，餐費由系統判斷，不能另外申請');
      var r = apvTravelMealJudge_(approved, snap);
      if (r.error) apvTravelErr_(errors, p, 'trip_bad', d + ' 的出差單時數格式不對，請聯絡管理者');
      else if (r.give) {
        if (otherMeal[d]) { meal.reason = '重複'; warns.push({ code: 'meal_dup', date: d, other_form: otherMeal[d] }); }
        else { meal.amount = snap.meal_amt; meal.basis = 'trip'; meal.reason = r.reason; }
      } else meal.reason = r.reason;
      meal.hours_counted = r.error ? null : r.hours_counted;
    } else {
      // 2026-12-16 主管指示「如果查無出差單就不能申請餐費」：沒有已核准出差單的日子（查無、審核中、讀不到）餐費一律 0，
      //   同仁不能再自己申請。送單內容若仍帶 meal_claim（舊前端快取、手改請求）→ 回 claim_no_trip 擋下（不靜默忽略：
      //   試算與送單同一支，同仁在畫面上看得到原因；與同一天有核准出差單時的 claim_has_trip 同一種處理）。
      //   讀不到出差單（unavailable）也一樣不給，請稍後再試；不當成有出差單。
      var why = state === 'pending' ? '出差單審核中' : state === 'unavailable' ? '讀不到出差單' : '查無出差單';
      //   2026-12-16 主管定案（再收緊）：讀不到出差單（unavailable）＝整張單不能送，不只是不給餐費。
      //   「查得到、確實沒有出差單」（none）與「審核中」（pending）維持原樣（只擋餐費）。整張只回一筆錯誤（第一個讀不到的日子），
      //   送單、退回再送、試算都走這支，所以三條路一起擋；quote 也會回這筆，前端送出鈕因此維持灰色。
      //   例外（大腦 12/16）：送件人在平台根本沒有已確認的打卡帳號對照（input.no_mapping === true，由 Approvals.gs apvTravelRun_ 送出當下重查，
      //   不看前端傳的值）→ 不是「暫時讀不到」而是「沒有帳號可查」，行為與改動前逐字相同（可送、那天沒有餐費、帶旗標回 claim_no_trip）。
      var blockWhole = state === 'unavailable' && inp.no_mapping !== true;
      if (blockWhole && !tripUnavailableSeen) {
        tripUnavailableSeen = true;
        apvTravelErr_(errors, p, 'trip_unavailable', APV_TRAVEL_TRIP_UNAVAILABLE_MSG);
      }
      if (claimIt) {
        var cm = state === 'pending' ? d + ' 的出差單還在審核中，不能申請餐費；核准後再回來送單（餐費由系統依已核准出差單判斷）'
          : state === 'unavailable' ? d + ' 暫時讀不到出差單，不能申請餐費；請稍後再試'
          : d + ' 查無出差單，不能申請餐費；請先補出差單（LINE 申請），核准後再回來送單';
        if (!blockWhole) apvTravelErr_(errors, 'items.' + ci, 'claim_no_trip', cm);     // 整張已因讀不到擋下時不重複顯示
        claimIt.calc = null;
      }
      meal.reason = why;
    }
    totals.meal += meal.amount;
    dayOut.push({ date: d, trip: trip, meal: meal });
  });

  totals.total = totals.drive + totals.transit + totals.park + totals.meal + stayTotal;
  if (hasStay) {
    // 有住宿明細的單才多 stay 這一欄（放在 meal 後、total 前）；不含住宿的單 totals 形狀與以前逐字相同
    totals = { drive: totals.drive, transit: totals.transit, park: totals.park, meal: totals.meal, stay: stayTotal, total: totals.total };
    if (!apvTravelHas_(snap, 'stay_cap')) snap.stay_cap = stayCap;
  }
  if (!errors.length) {
    if (items.length === 0 && totals.meal < 1) apvTravelErr_(errors, 'items', 'no_items_no_meal', '沒有交通或停車明細時，至少要有一天的餐費可以核給');
    else if (totals.total < 1) apvTravelErr_(errors, 'totals', 'zero_total', '這張單沒有可核給的金額');
    else if (totals.total > APV_TRAVEL_TOTAL_MAX) apvTravelErr_(errors, 'totals', 'too_much', '合計超過上限');
  }
  out.calc = { v: 1, date_from: df, date_to: dt, desc: desc, cfg: snap, days: dayOut, items: items, totals: totals, warns: warns };
  out.amount = totals.total;
  return out;
}

/**
 * 一天的已核准出差單 → 給不給餐費（spec 5.1 第 2、3 點；Q3 照 APV_TRAVEL_Q3_MIXED_DAY）。
 * 地點去空白後含任一不給餐費關鍵字＝直營；地點空白也算直營。
 * 時數：null／undefined／空字串／數值恰好 0（含 '0'、'0.0'）＝整天；負數、非數字（含只有空白的字串）、超過 24 → {error:true}（呼叫端回 trip_bad，不當成沒填）。
 *   列上帶 hours_raw_bad＝true（mini 認定原始資料是壞值，例如陣列、物件、只含空白）→ 一律 {error:true}，優先於上面所有判斷（字串 '0'、數字 0 本身仍是整天，但帶這個旗標的列不是）。
 * 2026-12-14 外部審查（很少見②）：不先四捨五入再比。各段原始時數相加後「無條件捨去」到百分之一小時再跟門檻比：
 *   5.999 → 5.99 → 未滿 6；5.995 → 5.99；6 → 6.00 滿。＋1e-9 只吸收二進位浮點誤差（3.1+2.9＝5.999999999999999 仍算 6），
 *   等於 1e-11 小時，不會讓 5.99x 進位。
 * 回 {give, reason, hours_counted（null＝有整天的出差單或沒算到）} 或 {error:true}。
 */
function apvTravelMealJudge_(approved, snap) {
  var keys = snap.nomeal_keys.map(apvTravelStripSpace_).filter(function (k) { return k; });
  var minC = Math.round(snap.meal_min_h * 100);
  var parsed = [];
  for (var i = 0; i < approved.length; i++) {
    var r = approved[i];
    if (r.hours_raw_bad === true) return { error: true };      // mini 說這列的時數原始資料有問題：不論值長怎樣一律 trip_bad（不當成沒填、也不當成 0＝整天）
    var t = apvTravelStripSpace_(r.place);
    var direct = !t || keys.some(function (k) { return t.indexOf(k) !== -1; });
    var h = r.hours;
    var whole = h === '' || h == null;
    var hv = 0;
    if (!whole) {
      var n = typeof h === 'number' || typeof h === 'string' ? apvTravelNum_(typeof h === 'string' ? h.trim() : h) : null;
      if (n === null || n < 0 || n > 24) return { error: true };
      if (n === 0) whole = true;
      hv = n;
    }
    parsed.push({ direct: direct, blank: !t, whole: whole, hv: hv });
  }
  var nonDirect = parsed.filter(function (x) { return !x.direct; });
  var directReason = function () {
    return parsed.every(function (x) { return x.blank; }) ? '出差單沒填地點（視為直營）' : '直營門市';
  };
  var count;
  if (APV_TRAVEL_Q3_MIXED_DAY === 'B') {
    if (nonDirect.length < parsed.length) return { give: false, reason: directReason(), hours_counted: null };
    count = parsed;
  } else if (APV_TRAVEL_Q3_MIXED_DAY === 'C') {
    if (!nonDirect.length) return { give: false, reason: directReason(), hours_counted: null };
    count = parsed;
  } else {
    if (!nonDirect.length) return { give: false, reason: directReason(), hours_counted: null };
    count = nonDirect;
  }
  var whole = count.some(function (x) { return x.whole; });
  var sum = Math.floor(count.reduce(function (a, x) { return a + x.hv; }, 0) * 100 + 1e-9);   // 百分之一小時，無條件捨去
  var hText = String(snap.meal_min_h);
  if (whole) return { give: true, reason: '出差單沒填時數，視為整天', hours_counted: null };
  if (sum >= minC) return { give: true, reason: '非直營地點出差滿 ' + hText + ' 小時', hours_counted: sum / 100 };
  return { give: false, reason: '未滿 ' + hText + ' 小時', hours_counted: sum / 100 };
}

/**
 * 退回後再送：這一版跟上一版（被退回的那版）比，哪幾類有變（2026-12-14 外部審查第 2 輪，不論 B2 怎麼決定都要有的提示；只提示、不改期限規則）。
 * prev、next 都是 apvTravelCalc_ 產出的正規化 body（prev＝單上存的）。回類別碼陣列（空＝沒變）：
 *   range 出差起訖日　desc 事由　count 明細筆數　date 明細日期　mode 交通種類　route 起訖（開車起訖與單程來回、台鐵等的起迄站）　paid 實付金額
 * 明細的比較不看順序（調換順序不算變）；備註、收據檔號、後端算的金額不比；金額用「實付」（開車金額是後端算的，起訖或單程來回變了會落在 route）。
 * prev 讀不到或格式不對 → ['unknown']（無法比對，保守提示）。
 * 2026-12-14 外部審查第 3 輪：明細改成比「整筆」——每筆明細的比較鍵＝[日期, 交通種類, 起訖, 實付]（該種類沒有的欄位是 ''），
 *   兩版比較鍵的多重集合（不看順序、相同的明細算次數）一樣才算明細沒變。以前四欄各自排序後比，兩筆互換日期（200 與 40 換天）會漏報。
 *   明細有變時類別這樣歸：
 *   ① 筆數相同、而且「拿掉某一欄後其餘欄位的多重集合相同」→ 回所有符合的欄（＝只改這一欄就說得通；兩筆互換日期時 date、paid 都說得通，兩個都回）；
 *   ② 否則先把兩版完全相同的明細一對一扣掉，剩下的照比較鍵字串排序後兩兩配對：不同欄數最少的先配（同分照排序位置），回各對不同的欄；
 *      配不到（多出或少掉）的明細只靠 count 表示（再送加一筆不會連帶報 route 等）。
 *   保證：明細有變時回傳一定不是空的（筆數不同有 count；筆數相同時剩下的每一對至少差一欄）。
 */
function apvTravelResubmitChanges_(prev, next) {
  if (!prev || typeof prev !== 'object' || !Array.isArray(prev.items) || !next || typeof next !== 'object' || !Array.isArray(next.items)) return ['unknown'];
  var F = ['date', 'mode', 'route', 'paid'];
  var tup = function (it) {
    it = it || {};
    return [
      String(it.date || ''),
      it.k === 'transit' ? 'transit:' + String(it.mode || '') : String(it.k || ''),
      it.k === 'drive' ? 'drive|' + apvTravelPlaceKey_(it.from) + '=>' + apvTravelPlaceKey_(it.to) + '|' + (it.round === true ? 'rt' : 'ow')
        : it.k === 'transit' ? 'transit|' + String(it.st_from || '') + '=>' + String(it.st_to || '')
        : it.k === 'stay' ? 'stay|' + String(it.nights) + '晚' : '',          // 住宿：晚數算「起訖」那一類（route）
      it.k === 'transit' || it.k === 'park' || it.k === 'stay' ? String(Number(it.paid)) : ''
    ];
  };
  var key = function (t, skip) { return JSON.stringify(skip == null ? t : t.filter(function (_, n) { return n !== skip; })); };
  var bag = function (ts, skip) { return ts.map(function (t) { return key(t, skip); }).sort().join('\n'); };
  var A = prev.items.map(tup), B = next.items.map(tup);
  var out = [];
  if (String(prev.date_from) !== String(next.date_from) || String(prev.date_to) !== String(next.date_to)) out.push('range');
  if (String(prev.desc == null ? '' : prev.desc).trim() !== String(next.desc == null ? '' : next.desc).trim()) out.push('desc');
  if (A.length !== B.length) out.push('count');
  if (bag(A) === bag(B)) return out;
  var hit = {};
  if (A.length === B.length) F.forEach(function (f, n) { if (bag(A, n) === bag(B, n)) hit[f] = true; });   // ①
  if (!Object.keys(hit).length) {                                                                             // ②
    var tally = function (ts) { var c = {}; ts.forEach(function (t) { var k = key(t); c[k] = (c[k] || 0) + 1; }); return c; };
    var rest = function (ts, other) {     // ts 扣掉 other 裡也有的（一對一）後剩下的，照比較鍵排序
      var seen = {}, r = [];
      ts.forEach(function (t) { var k = key(t); seen[k] = (seen[k] || 0) + 1; if (seen[k] > (other[k] || 0)) r.push(t); });
      return r.sort(function (x, y) { var kx = key(x), ky = key(y); return kx < ky ? -1 : kx === ky ? 0 : 1; });   // 字碼序，不用 localeCompare（各環境語系可能不同）
    };
    var ra = rest(A, tally(B)), rb = rest(B, tally(A)), pairs = [];
    ra.forEach(function (x, i) {
      rb.forEach(function (y, j) {
        var d = F.filter(function (f, n) { return x[n] !== y[n]; });
        pairs.push({ c: d.length, i: i, j: j, d: d });
      });
    });
    pairs.sort(function (p, q) { return p.c - q.c || p.i - q.i || p.j - q.j; });
    var ui = {}, uj = {};
    pairs.forEach(function (p) {
      if (ui[p.i] || uj[p.j]) return;
      ui[p.i] = uj[p.j] = true;
      p.d.forEach(function (f) { hit[f] = true; });
    });
  }
  F.forEach(function (f) { if (hit[f]) out.push(f); });
  return out;
}
