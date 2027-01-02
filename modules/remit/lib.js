/**
 * modules/remit/lib.js — 匯款清單的純函式（不碰 DOM、不碰網路；test/remit-front.test.mjs 直接 import）
 */
'use strict';

export function money(n) {
  const v = Number(n);
  if (!isFinite(v)) return '—';
  return Math.round(v).toLocaleString('en-US');
}

/** 台北今天 YYYY-MM-DD（不靠瀏覽器時區） */
export function taipeiToday(ms) {
  return new Date((ms === undefined ? Date.now() : ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 從 YYYY-MM 往前 n 個月（含本月），新的在前 */
export function monthsBack(month, n) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return [];
  let idx = Number(m[1]) * 12 + Number(m[2]) - 1;
  const out = [];
  for (let i = 0; i < n; i++, idx--) out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`);
  return out;
}
export function monthLabel(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  return m ? `${m[1]} 年 ${Number(m[2])} 月` : String(month || '');
}

/** 銀行帳戶一行字；個人代墊＝同仁代墊；單位請款沒設定＝null */
export function bankText(row) {
  if (!row) return null;
  if (row.self_pay) return '同仁代墊';
  const b = row.bank;
  if (!b) return null;
  return [[b.bank_code, b.bank_name, b.branch].filter(Boolean).join(' '), b.acct_name ? `戶名 ${b.acct_name}` : '', b.acct_no].filter(Boolean).join('｜');
}

/** 這一列的日期是「實際發生費用日期」嗎：個人代墊（支出日）、差旅（出差日；後端只給起日 date_from）。其他種類的 date 是付款日 */
const isExpenseRow = (r) => !!r && (r.date_label === '支出日' || r.date_label === '出差日');
/** 費用日期：單位請款看後端另給的 spend_date；舊單、例行款、手動款沒有這項資料 → 空字串（不拿付款日或送單日代替） */
export function expenseDate(r) { return isExpenseRow(r) ? String(r.date || '') : String((r && r.spend_date) || ''); }
/** 付款日：上面那兩種沒有付款日 → 空字串 */
export function payDate(r) { return r && !isExpenseRow(r) ? String(r.date || '') : ''; }

/** 看得到的列：mineOnly＝只留我負責的單位（我是該單位會計）；沒設定會計的單位也列（誰都能出帳） */
export function visibleRows(rows, mineOnly) {
  const list = Array.isArray(rows) ? rows : [];
  if (!mineOnly) return list;
  return list.filter((r) => r.mine || !(r.accountants && r.accountants.length));
}

// ── 單位下拉選單（2026-12-08：各單位的匯款清單不混在一起）──
export const UNIT_KEY = 'dzy.remit.unit';
const zhCmp = (a, b) => String(a).localeCompare(String(b), 'zh-Hant');

/**
 * 從後端回的列整理出「看得到款項的單位」：[{ unit, unit_name, pending }]，依單位名稱排序。
 * known＝這個畫面先前讀過的單位（換月份後該單位當月沒有已匯款也不會從選單消失）；不會多出後端沒回過的單位。
 */
export function unitsOf(rows, known) {
  const map = new Map();
  (Array.isArray(known) ? known : []).forEach((u) => { if (u && !map.has(u.unit)) map.set(u.unit, { unit: u.unit, unit_name: u.unit_name, pending: 0 }); });
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    const key = r.unit || '';
    if (!map.has(key)) map.set(key, { unit: key, unit_name: r.unit_name || r.unit || '未指定單位', pending: 0 });
    if (r.state === 'pending') map.get(key).pending++;
  });
  return Array.from(map.values()).sort((a, b) => zhCmp(a.unit_name, b.unit_name) || zhCmp(a.unit, b.unit));
}

// 兩家「新竹光復」在匯款畫面分不出來，名稱前加品牌。2026-12-31 Eason 定案只標光復，金山不標。
// 寫死單位代號：不必另外讀組織單位，讀不到資料也標得出來
const BRAND_PREFIX = { 'mala-gf': '小辛辣', 'mzt-gf': '墨竹亭' };
/** 列或單位選項換上帶品牌的顯示名稱（複本）；原名留在 org_unit_name。不是兩家光復、或已帶品牌的原樣回 */
export function brandRow(r) {
  const brand = r && BRAND_PREFIX[r.unit];
  if (!brand) return r;
  const name = r.unit_name || '新竹光復';
  if (name.indexOf(`${brand}・`) === 0) return r;
  return Object.assign({}, r, { unit_name: `${brand}・${name}`, org_unit_name: name });
}

/** 單據明細的「送件人單位」：代墊列（後端多給 sender_unit）用它的單位代號標品牌；其他單原樣回 */
export function brandSender(d, row) {
  if (!row || !row.sender_unit || !d || !d.form) return d;
  return { ...d, form: { ...d.form, sender: { ...d.form.sender, unit_name: brandRow(row.sender_unit).unit_name } } };
}

/** 預設單位：記住的那個（還在選單裡）→ 第一個有待出帳款項的單位 → 選單第一個；沒有單位回空字串 */
export function pickUnit(units, saved) {
  const list = Array.isArray(units) ? units : [];
  if (saved && list.some((u) => u.unit === saved)) return saved;
  const first = list.find((u) => u.pending > 0) || list[0];
  return first ? first.unit : '';
}

/** 只留這個單位的列（沒有「全部」選項：單位是空字串時什麼都不列） */
export function rowsOfUnit(rows, unit) {
  return (Array.isArray(rows) ? rows : []).filter((r) => (r.unit || '') === unit);
}

export function totalOf(rows) {
  return (rows || []).reduce((t, r) => t + (Number(r.amount) || 0), 0);
}
/** 還在「待填金額」的列數：它們在合計裡算 0 元，摘要與段落小計旁要加註「含 N 筆待填金額」讓人知道合計還不完整 */
export function needAmountN(rows) {
  return (Array.isArray(rows) ? rows : []).filter((r) => r && r.need_amount).length;
}
/** 「含 N 筆待填金額」：N＝0 回空字串 */
export function needAmountNote(n) { return n > 0 ? `含 ${n} 筆待填金額` : ''; }

// ── 付款日分段與摘要四格（2026-12-23 改外觀；只用前端已拿到的列算，不新增後端動作）──
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const dayNum = (ymd) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) / 86400000;
/** YYYY-MM-DD 加 n 天（純日期運算，不靠瀏覽器時區） */
export function addDays(ymd, n) {
  return new Date((dayNum(ymd) + n) * 86400000).toISOString().slice(0, 10);
}
/** b 比 a 晚幾天（兩個都是 YYYY-MM-DD） */
export function daysBetween(a, b) { return dayNum(b) - dayNum(a); }
/** 「本週」＝台北時間的週一到週日（today 已是台北今天）；回 {start, end}，含頭含尾 */
export function weekRange(today) {
  const dow = (new Date(dayNum(today) * 86400000).getUTCDay() + 6) % 7;   // 週一＝0 … 週日＝6
  const start = addDays(today, -dow);
  return { start, end: addDays(start, 6) };
}
/** 這列有沒有「付款日」：單位請款（希望付款日）、例行款與手動款（付款日）才有；個人代墊、差旅的日期是支出日／出差日，不是付款日 */
export function hasPayDate(r) { return !!(r && (r.extra || r.type === 'unitpay') && YMD.test(String(r.date || ''))); }
/** 待出帳且已過付款日（跟後端 overdue 同一個算法：付款日早於台北今天） */
export function isOverdue(r, today) { return !!r && r.state === 'pending' && hasPayDate(r) && r.date < today; }
/** 待出帳且付款日落在本週（含今天；已過期的不算，另成一段） */
export function isThisWeek(r, today) {
  if (!r || r.state !== 'pending' || !hasPayDate(r) || r.date < today) return false;
  const w = weekRange(today);
  return r.date >= w.start && r.date <= w.end;
}
export const SEG_ORDER = ['overdue', 'week', 'later', 'nodate', 'paid'];
export const SEG_LABEL = { overdue: '已過付款日', week: '本週', later: '之後', nodate: '沒有付款日', paid: '已匯款' };
/** 這一列歸哪一段（已匯款自成一段；待出帳依付款日：已過、本週、之後；沒有付款日的另一段） */
export function segmentOf(r, today) {
  if (r.state === 'paid') return 'paid';
  if (!hasPayDate(r)) return 'nodate';
  if (r.date < today) return 'overdue';
  return isThisWeek(r, today) ? 'week' : 'later';
}
/** 分段：回 [{ key, label, rows, n, total }]，只含有列的段；列的順序照傳進來的（後端已排好）。每列剛好落在一段，筆數與合計相加＝原本的 */
export function segmentRows(rows, today) {
  const map = {};
  (Array.isArray(rows) ? rows : []).forEach((r) => { (map[segmentOf(r, today)] = map[segmentOf(r, today)] || []).push(r); });
  return SEG_ORDER.filter((k) => map[k] && map[k].length).map((k) => ({ key: k, label: SEG_LABEL[k], rows: map[k], n: map[k].length, total: totalOf(map[k]), nAmt: needAmountN(map[k]) }));
}
// ── 同仁下拉（2027-01-02 主管：看某個同仁的款項總額）──
/** 這一列是不是同仁自己的款項（個人代墊、差旅）；單位請款也帶送件人，但錢是給廠商的，不算；例行款、手動款沒有 sender */
const personOf = (r) => (r && r.self_pay && r.sender && r.sender.emp ? r.sender.emp : '');
/**
 * 這批列裡有款項的同仁：[{ emp, name, label:'姓名（員編）' }]，照姓名排（同名再照員編）。
 * keep＝目前選的人 { emp, name }：這批列裡沒有他也照樣補進名單（換月份時不能自己跳回「全部同仁」）。
 */
export function peopleOf(rows, keep) {
  const map = new Map();
  (Array.isArray(rows) ? rows : []).forEach((r) => { const emp = personOf(r); if (emp && !map.has(emp)) map.set(emp, String(r.sender.name || emp)); });
  if (keep && keep.emp && !map.has(keep.emp)) map.set(keep.emp, String(keep.name || keep.emp));
  return Array.from(map, ([emp, name]) => ({ emp, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant-TW') || (a.emp < b.emp ? -1 : 1))
    .map((p) => ({ emp: p.emp, name: p.name, label: `${p.name}（${p.emp}）` }));
}
/** 只留這位同仁的列（比員編，不比姓名字串）；emp 空字串＝全部 */
export function rowsOfPerson(rows, emp) {
  const list = Array.isArray(rows) ? rows : [];
  return emp ? list.filter((r) => personOf(r) === emp) : list;
}

// ── 彙整方式（2026-12-31；只把畫面篩好的列換一種分段，不送請求）──
export const GROUP_BY = [['date', '付款日'], ['unit', '單位'], ['payee', '對象'], ['month', '月份']];
const GROUP_NONE = { payee: '未填對象', month: '日期不明' };
/**
 * by＝'unit'｜'payee'｜'month'；其他值＝付款日分段（segmentRows 原樣）。列的順序照傳進來的。
 * 回 [{ key, label, rows, nAmt, pending:{count,total}, paid:{count,total} }]；key 空字串＝沒填的那一段，對象與月份排最後。
 * 單位：以代號分段，順序與名稱同「單位」下拉（unitsOf，沒填單位的照下拉叫「未指定單位」）；對象：payee 完全相同才併；月份：列上日期的年月，新的在上。
 * 畫面選「單位」時：清單仍只列下拉選的那個單位（付款日分段），'unit' 分段只拿來算上面的「各單位」小計（unitSummary）。
 */
export function groupRows(rows, by, ctx) {
  if (by !== 'unit' && !Object.prototype.hasOwnProperty.call(GROUP_NONE, by)) return segmentRows(rows, ctx && ctx.today);
  const list = Array.isArray(rows) ? rows : [];
  const map = new Map();
  list.forEach((r) => {
    const raw = String((by === 'unit' ? r.unit : by === 'payee' ? r.payee : r.date) || '');
    const key = by === 'month' ? (YMD.test(raw) && monthOk(raw.slice(0, 7)) ? raw.slice(0, 7) : '') : by === 'unit' || raw.trim() ? raw : '';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  });
  const units = by === 'unit' ? unitsOf(list) : [];
  const unitAt = (k) => units.findIndex((u) => u.unit === k);
  const cmp = {
    unit: (a, b) => unitAt(a) - unitAt(b),
    payee: (a, b) => a.localeCompare(b, 'zh-Hant-TW') || (a < b ? -1 : 1),
    month: (a, b) => (a < b ? 1 : -1)
  }[by];
  const labelOf = (k) => (by === 'unit' ? units[unitAt(k)].unit_name : k === '' ? GROUP_NONE[by] : by === 'month' ? monthLabel(k) : k);
  const sum = (a) => ({ count: a.length, total: totalOf(a) });
  return Array.from(map.keys()).sort((a, b) => (by !== 'unit' && a === '' ? 1 : by !== 'unit' && b === '' ? -1 : cmp(a, b))).map((key) => {
    const rs = map.get(key);
    return { key, label: labelOf(key), rows: rs, nAmt: needAmountN(rs), pending: sum(rs.filter((r) => r.state !== 'paid')), paid: sum(rs.filter((r) => r.state === 'paid')) };
  });
}
/**
 * 「各單位」小計區：rows＝套過其他篩選、「不套單位下拉」的列；units＝下拉的單位清單（順序與名稱就照它）。
 * 回 [{ key, label, rows, nAmt, pending, paid }]：有列的單位＋目前選的單位（0 筆也列）。
 */
export function unitSummary(rows, units, selected) {
  const byKey = new Map(groupRows(rows, 'unit').map((g) => [g.key, g]));
  const zero = { count: 0, total: 0 };
  return (Array.isArray(units) ? units : []).filter((u) => byKey.has(u.unit) || u.unit === selected)
    .map((u) => Object.assign({ key: u.unit, rows: [], nAmt: 0, pending: zero, paid: zero }, byKey.get(u.unit), { label: u.unit_name }));
}
/** 彙整段頭的小計字：待出帳與已匯款都有就分開寫，不加在一起 */
export function groupSumText(g) {
  if (g.pending.count && g.paid.count) return `待出帳 ${g.pending.count} 筆 ${money(g.pending.total)} 元・已匯款 ${g.paid.count} 筆 ${money(g.paid.total)} 元`;
  const one = g.paid.count ? g.paid : g.pending;
  return `${one.count} 筆・共 ${money(one.total)} 元`;
}

/** 摘要四格（rows＝目前單位、已套「只看我負責」的列，不分分頁）：待出帳、已過付款日、本週要付、已匯款（paidMonth 那個月）。每格 {n, total} */
export function remitKpis(rows, today) {
  const list = Array.isArray(rows) ? rows : [];
  const pend = list.filter((r) => r.state === 'pending');
  const pick = (a) => ({ n: a.length, total: totalOf(a), nAmt: needAmountN(a) });
  return {
    pending: pick(pend),
    overdue: pick(pend.filter((r) => isOverdue(r, today))),
    week: pick(pend.filter((r) => isThisWeek(r, today))),
    paid: pick(list.filter((r) => r.state === 'paid'))
  };
}
/** 搜尋框：對象、說明、科目、單位、種類、金額（有沒有逗號都找得到） */
export function matchRow(r, q) {
  const kw = String(q || '').trim().toLowerCase();
  if (!kw) return true;
  const amt = r.need_amount ? '待填金額' : String(Number(r.amount) || 0) + ' ' + money(r.amount);
  return [r.payee, r.desc, r.category, r.unit_name, r.type_name, r.id, amt].some((x) => String(x === undefined || x === null ? '' : x).toLowerCase().indexOf(kw) !== -1);
}
/** 「過 N 天」：待出帳列已過付款日幾天（沒過回 0） */
export function overdueDays(r, today) { return isOverdue(r, today) ? daysBetween(r.date, today) : 0; }

/** 標記已匯款前的檢查：回錯誤文字或 '' */
export function checkPaidDate(date, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return '請選匯款日';
  if (date > today) return '匯款日不能是未來的日子';
  return '';
}

// ── 匯款清單的匯款日可以選未來（2027-01-02 主管：會計在網銀預約匯款）。薪資分頁仍用上面的 checkPaidDate（不能選未來）──
/** 跟後端 Approvals.gs APV_PAID_AHEAD_DAYS 同一個數字 */
export const PAID_AHEAD_DAYS = 90;
/** 匯款日最晚可選哪天：today 起第 90 天（含） */
export function maxPaidDate(today) { return new Date(Date.parse(`${today}T00:00:00Z`) + PAID_AHEAD_DAYS * 86400000).toISOString().slice(0, 10); }
/** 匯款清單標記前的檢查：回錯誤文字或 '' */
export function checkRemitPaidDate(date, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return '請選匯款日';
  if (date > maxPaidDate(today)) return `匯款日最多只能選 ${PAID_AHEAD_DAYS} 天內`;
  return '';
}
/** 匯款月份選單：最晚可選匯款日所在的月份往回，到本月起算的前 12 個月（新的在前） */
export function remitMonths(today) {
  const cur = today.slice(0, 7);
  const ahead = monthsBack(maxPaidDate(today).slice(0, 7), 12).filter((m) => m > cur);
  return ahead.concat(monthsBack(cur, 13));
}
/** 標記成功後，匯款日不在目前看的月份時補的一句（清單照匯款日的月份列）；同月份或選單裡沒有那個月回 '' */
export function paidMonthHint(date, viewMonth, today) {
  const m = String(date || '').slice(0, 7);
  return m !== viewMonth && remitMonths(today).indexOf(m) !== -1 ? `可在「已匯款」分頁選 ${monthLabel(m)}看到` : '';
}

// ── 勾選多筆一次標記已匯款（2027-01-01；逐筆送既有的 apvRemitMark，只記錄狀態、不轉錢）──
/** 能勾的列＝有「標記已匯款」可按的列：待出帳且金額已填。unsure＝送過標記但結果不明、清單還沒重讀到（畫面自己掛的） */
export function pickable(r) { return !!r && r.state === 'pending' && !r.need_amount && !r.unsure; }
// apvRemitMark 兩條路徑（Approvals.gs handleApvRemitMark_、apvExtraMark_）在寫入前擋下時回的代碼；unauthorized 另外算
const MARK_REJECTED = ['conflict', 'forbidden', 'not_found', 'bad_request', 'need_amount', 'not_inited'];
/**
 * 一筆標記的結果：ok｜dry（試跑）｜fail（後端明確拒絕，沒寫入）｜auth（登入失效，沒寫入）｜unknown（其他一律：可能寫了也可能沒寫）。
 * 成功要後端明說 ok 且 status＝done；拒絕只認上面那幾個代碼，沒見過的代碼、逾時、斷線、整句錯誤都算 unknown。
 */
export function markOutcome(res) {
  if (res && res.dryrun) return 'dry';
  if (res && res.ok === true) return res.data && res.data.status === 'done' ? 'ok' : 'unknown';
  const code = res && res.error;
  if (code === 'unauthorized') return 'auth';
  return MARK_REJECTED.indexOf(code) !== -1 ? 'fail' : 'unknown';
}
/**
 * 依序（不平行）逐筆送，每筆只送一次。登入失效、結果不明、試跑、或 onStep(i) 回 false（畫面已離開）→ 後面的不送（unsent）。
 * 回 [{ row, kind, res }]，順序同 rows。
 */
export async function markBatch(rows, send, onStep) {
  const out = [];
  let stop = false;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (stop || (onStep && onStep(i) === false)) { stop = true; out.push({ row, kind: 'unsent' }); continue; }
    let res = null;
    try { res = await send(row); } catch (e) { res = null; }
    const kind = markOutcome(res);
    out.push({ row, kind, res });
    stop = kind === 'auth' || kind === 'unknown' || kind === 'dry';
  }
  return out;
}

/** 廠商帳戶表單檢查（與後端 Approvals.gs apvVendorClean_ 同一套規則）：回錯誤文字或 ''。只有廠商名稱必填；其他欄位沒填不檢查、有填才檢查格式 */
export function checkVendor(v) {
  const s = (x) => String(x === undefined || x === null ? '' : x).trim();
  if (!s(v.name) || s(v.name).length > 60) return '廠商名稱要 1～60 字';
  if (s(v.bank_code) !== '' && !/^\d{3}$/.test(s(v.bank_code))) return '銀行代碼要是 3 位數字（沒有就留空）';
  if (s(v.bank_name).length > 30) return '銀行名稱最多 30 字';
  if (s(v.branch).length > 30) return '分行最多 30 字';
  if (s(v.acct_name).length > 60) return '戶名最多 60 字';
  const no = s(v.acct_no).replace(/\s+/g, '');
  const digits = no.replace(/-/g, '');
  if (no !== '' && (!/^[0-9-]+$/.test(no) || digits.length < 6 || digits.length > 16 || /^-|-$|--/.test(no))) return '帳號只能是 6～16 位數字（可用 - 分段）';
  if (s(v.note).length > 100) return '備註最多 100 字';
  return '';
}

// ── 匯出（CSV，Excel 直接開；以 = + - @ 開頭的格前面加 ' 防公式注入）──
export const CSV_COLUMNS = [
  ['date', '日期'], ['expense_date', '費用日期'], ['type_name', '種類'], ['unit_name', '單位'], ['payee', '對象'], ['desc', '請款名稱'], ['category', '類別'], ['amount', '金額'],
  ['bank_code', '銀行代碼'], ['bank_name', '銀行'], ['branch', '分行'], ['acct_name', '戶名'], ['acct_no', '帳號'],
  ['state', '狀態'], ['paid_date', '匯款日'], ['id', '單號'],
  // 差旅餐費（2026-12-13）：後端在匯款列多回 travel:{drive, transit, park, meal}（已算好的小計）；其他種類這四欄留空
  ['travel_drive', '開車騎車'], ['travel_transit', '大眾運輸'], ['travel_park', '停車'], ['travel_meal', '餐費'],
  // 住宿（2026-12-14）：只加在差旅小計欄的最後，既有欄序不動；只有含住宿的差旅單有值
  ['travel_stay', '住宿']
];
/** 個人代墊費用歸屬單位（2026-12-28）：有替別的單位代墊的列（「單位」欄是歸屬單位）才在最後面多這一欄 */
export const CSV_SENDER_COLUMN = ['sender_unit_name', '送件人單位'];
/** 「品牌・單位」 */
const unitLabel = (u) => [u.brand_name, u.unit_name || u.unit].filter(Boolean).join('・');
/** 費用算別的單位的匯款列（後端多給 sender_unit）：個人代墊「送件人單位：…（替 … 代墊）」、單位請款「送件人單位：…（費用歸屬 …）」；其他列回 '' */
export function senderUnitText(r) {
  if (!r || !r.sender_unit) return '';
  const to = unitLabel({ brand_name: r.cost_brand_name, unit_name: r.org_unit_name || r.unit_name, unit: r.unit });
  return `送件人單位：${unitLabel(r.sender_unit)}（${r.type === 'unitpay' ? `費用歸屬 ${to}` : `替 ${to} 代墊`}）`;
}
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
/** 差旅小計：只有 travel 那種列有 r.travel；沒有就空白（不是 0） */
function travelPart(r, part) {
  const t = r && r.travel;
  return t && typeof t === 'object' && t[part] !== undefined && t[part] !== null ? t[part] : '';
}
export function flatRow(r) {
  const b = r.bank || {};
  return {
    date: r.date, expense_date: expenseDate(r), type_name: r.type_name, unit_name: r.unit_name, payee: r.payee, category: r.category,
    desc: r.pnl_state === 'no_store' && r.pnl_text ? `${r.desc || ''}【${r.pnl_text}】` : r.desc,   // 差旅單單位沒有損益對照（2026-12-14 審查 B3）：不加欄，加在說明後面
    amount: r.need_amount ? '待填金額' : (Number(r.amount) || 0),
    bank_code: r.self_pay ? '' : (b.bank_code || ''), bank_name: r.self_pay ? '同仁代墊' : (b.bank_name || ''), branch: b.branch || '',
    acct_name: b.acct_name || '', acct_no: b.acct_no ? '​' + b.acct_no : '',   // 帳號前加零寬字元：Excel 不會把開頭 0 吃掉、也不會轉成科學記號
    state: r.state === 'paid' ? '已匯款' : '待出帳', paid_date: (r.paid && r.paid.date) || '', id: r.id,
    travel_drive: travelPart(r, 'drive'), travel_transit: travelPart(r, 'transit'), travel_park: travelPart(r, 'park'), travel_meal: travelPart(r, 'meal'), travel_stay: travelPart(r, 'stay'),
    sender_unit_name: r.sender_unit ? unitLabel(r.sender_unit) : ''
  };
}
export function toCsv(rows) {
  const cols = (rows || []).some((r) => r && r.sender_unit) ? CSV_COLUMNS.concat([CSV_SENDER_COLUMN]) : CSV_COLUMNS;
  const head = cols.map((c) => csvCell(c[1])).join(',');
  const lines = (rows || []).map((r) => { const f = flatRow(r); return cols.map(([k]) => csvCell(f[k])).join(','); });
  return '﻿' + [head].concat(lines).join('\r\n');
}

/** 錯誤碼 → 中文 */
export function errText(res) {
  const code = res && res.error;
  const msg = res && res.data && res.data.message;
  switch (code) {
    case 'conflict': return msg || '剛被別人改過，請重新整理';
    case 'forbidden': return msg || '你沒有權限做這件事';
    case 'unauthorized': return '登入已過期，請重新登入';
    case 'not_found': return msg || '找不到這筆資料';
    case 'no_account': return msg || '這家廠商還沒設定銀行帳戶';
    case 'need_amount': return msg || '這筆要先填金額，才能標記已匯款';
    case 'dup': return msg || '已經有同名的廠商';
    case 'not_inited': return '表單簽核還沒初始化';
    case 'busy': return '系統忙碌，請稍後再試';
    case 'bad_request': return msg || '有欄位沒填對';
    default: return msg || (typeof code === 'string' && code ? code : '操作失敗，請稍後再試');
  }
}

// ── 例行款＋手動新增匯款（2026-12-08；後端 Approvals.gs 第 12 節，規則同一套）──
export const KIND_TAG = { recur: '例行', manual: '手動' };

/** 每月幾號 → 某月的付款日（小月沒有那天＝月底；同後端 apvRecurPayDate_） */
export function payDateOf(month, day) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return '';
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  const d = Math.min(Number(day) || 1, last);
  return `${month}-${String(d).padStart(2, '0')}`;
}

/** 金額欄文字：每月填＝「每月填」；固定＝千分位 */
export function ruleAmountText(r) { return r && r.amount_mode === 'monthly' ? '每月填' : money(r && r.amount); }
/** 期間：2026/01 – 2028/12、2026/12 起 */
export function periodText(r) {
  const f = (m) => String(m || '').replace('-', '/');
  return r && r.end_month ? `${f(r.start_month)} – ${f(r.end_month)}` : `${f(r && r.start_month)} 起`;
}
export const THIS_MONTH_TEXT = { pending: '已排入', paid: '已匯款', skipped: '本月跳過', none: '本月不排' };

const intOk = (v) => /^\d+$/.test(String(v === undefined || v === null ? '' : v).trim()) && Number(v) >= 1 && Number(v) <= 1e9;
const monthOk = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));

/** 例行款表單檢查（與後端 apvRecurClean_ 同規則）：回錯誤文字或 '' */
export function checkRule(v) {
  if (!v.vendor_id) return '請從廠商帳戶選對象';
  if (!v.unit) return '請選單位';
  if (!v.category) return '請選科目';
  if (v.amount_mode !== 'fixed' && v.amount_mode !== 'monthly') return '請選固定金額或每月填金額';
  if (v.amount_mode === 'fixed' && !intOk(v.amount)) return '固定金額要是 1～1,000,000,000 的整數';
  const d = Number(v.pay_day);
  if (!(Math.floor(d) === d && d >= 1 && d <= 31)) return '每月幾號要是 1～31';
  if (!monthOk(v.start_month)) return '請選從哪個月開始';
  if (v.end_month && (!monthOk(v.end_month) || v.end_month < v.start_month)) return '結束月份不能早於開始月份';
  const desc = String(v.desc || '').trim();
  if (!desc || desc.length > 40) return '說明要 1～40 字';
  return '';
}
/** 手動新增匯款表單檢查（與後端 handleApvRemitAdd_ 同規則） */
export function checkManual(v) {
  if (!v.vendor_id) return '請從廠商帳戶選對象';
  if (!v.unit) return '請選單位';
  if (!v.category) return '請選科目';
  if (!intOk(v.amount)) return '金額要是 1～1,000,000,000 的整數';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v.pay_date || ''))) return '請選付款日';
  const desc = String(v.desc || '').trim();
  if (!desc || desc.length > 60) return '說明要 1～60 字';
  return '';
}

export const LOG_ZH = { add: '新增', edit: '修改', fill: '填金額', skip: '本月跳過', delete: '刪除', paid: '標記已匯款', unpaid: '取消已匯款',
  recur_add: '新增', recur_edit: '修改', recur_disable: '停用', recur_enable: '重新啟用' };

/** 已匯款那筆在損益的狀況（後端 pnl_state）→ 樣式：沒進損益的（已定稿、送不進去）標紅，其他灰字。字由後端給（主管確認頁原句），畫面不出現代碼 */
export const PNL_BAD = { finalized: true, failed: true, no_store: true };
export function pnlLineHtml(r, esc) {
  if (!r || !r.pnl_text) return '';
  return `<div class="remit-pnl${PNL_BAD[r.pnl_state] ? ' remit-pnl-bad' : ''}" data-role="pnl" data-pnl="${esc(r.pnl_state || '')}">${esc(r.pnl_text)}</div>`;
}
