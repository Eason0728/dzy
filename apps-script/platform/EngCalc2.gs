/**
 * EngCalc2.gs — 工程部門第二～四批的共用純函式（spec-batch2.md 第 4 節開頭）。
 *
 * 只有計算，不碰試算表、不碰 Date.now()；日期一律 'YYYY-MM-DD'（台北日曆日）、月份 'YYYY-MM'。
 * 第二批（報修、廠商）、第三批（費用、對帳單）、第四批（設備保養）都只呼叫這裡，不再改這個檔。
 * 日期差沿用 EngCalc.gs 的 engDays_（b − a 的天數）；今天一律由呼叫端傳入（engToday_()＝台北）。
 * ⚠ dzy 是公開 repo：註解與測試一律假資料。
 */

var ENG_QTY_MAX_100 = 999999;   // 數量上限 9,999.99（以 ×100 的整數表示）

/** 'YYYY-MM' 是不是合法月份（2000～2100 年） */
function engMonthOk_(ym) {
  var m = /^(\d{4})-(\d{2})$/.exec(typeof ym === 'string' ? ym : '');
  if (!m) return false;
  var y = +m[1], mo = +m[2];
  return y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12;
}

/** 'YYYY-MM' 的最後一天 → 'YYYY-MM-DD'（閏年照日曆）；月份不合法回 null。例：'2028-02' → '2028-02-29' */
function engMonthEnd_(ym) {
  if (!engMonthOk_(ym)) return null;
  var y = +ym.slice(0, 4), mo = +ym.slice(5, 7);
  var last = new Date(Date.UTC(y, mo, 0)).getUTCDate();   // 下個月的第 0 天＝這個月的最後一天
  return ym + '-' + (last < 10 ? '0' : '') + last;
}

/**
 * 日期加 n 個月（n 可為負）；日子超過該月天數就用該月最後一天（月底、閏年照日曆）。日期不合法回 null。
 * 例：2026-08-31 加 6 → 2027-02-28；2027-08-31 加 6 → 2028-02-29；2028-02-29 加 12 → 2029-02-28
 */
function engAddMonths_(date, n) {
  if (!engIsDate_(date) || typeof n !== 'number' || !isFinite(n) || Math.floor(n) !== n) return null;
  var y = +date.slice(0, 4), mo = +date.slice(5, 7) - 1, d = +date.slice(8, 10);
  var total = y * 12 + mo + n;
  var ny = Math.floor(total / 12), nm = total - ny * 12;
  var last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  if (d > last) d = last;
  var p = function (x) { return (x < 10 ? '0' : '') + x; };
  return ny + '-' + p(nm + 1) + '-' + p(d);
}

/** 今天（'YYYY-MM-DD'）的上一個月 → 'YYYY-MM'。例：2027-02-01 → '2027-01'；2027-01-15 → '2026-12'。不合法回 null */
function engPrevMonth_(today) {
  if (!engIsDate_(today)) return null;
  var y = +today.slice(0, 4), mo = +today.slice(5, 7);
  if (mo === 1) { y -= 1; mo = 12; } else mo -= 1;
  return y + '-' + (mo < 10 ? '0' : '') + mo;
}

/** 四捨五入到小數一位（平均完工天數用）：1.25 → 1.3、4/3 → 1.3、5/3 → 1.7、1.5 → 1.5。非有限數字回 null */
function engRound1_(x) {
  if (typeof x !== 'number' || !isFinite(x)) return null;
  var sign = x < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(x) + 1e-9) * 10) / 10;
}

/**
 * 數量檢查並換成 ×100 的整數：number、0 < qty ≤ 9,999.99、最多兩位小數；否則回 null（呼叫端回 bad_qty）。
 * 字串、'1,5'、NaN、Infinity 一律 null。例：2 → 200；1.5 → 150；0.33 → 33；1.234 → null；0 → null；'2' → null
 */
function engQty100_(v) {
  if (typeof v !== 'number' || !isFinite(v) || v <= 0) return null;
  var q = Math.round(v * 100);
  if (Math.abs(v * 100 - q) >= 1e-6) return null;
  if (q < 1 || q > ENG_QTY_MAX_100) return null;
  return q;
}

/** 一列費用的金額＝四捨五入到元（整數運算）：Math.floor((q100 × price + 50) / 100）。例：(150, 999) → 1499；(225, 333) → 749 */
function engLineAmount_(qty100, price) {
  return Math.floor((qty100 * price + 50) / 100);
}
