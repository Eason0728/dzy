/**
 * modules/pnl/views/daily-lib.js — 「當日損益（估）」卡片的純函式（2026-12-25）：格式化、卡片上半兩行、每天一列、
 * 「怎麼估的」分組文字、「資料算到哪一天」、黃框提醒。不碰畫面、不連網路，test/pnl-daily.test.mjs 直接測。
 *
 * 資料來源是後端 getDailyPnl 的 data（欄位見設計書 §2.3）：
 *   {enabled, store_id, month, status, n, finalized, available, reason?, message?, through, d, mtd:{blocks,operating_profit,net_profit},
 *    days:[{day,date,pos,revenue,blocks,operating_profit,net_profit}], items:{acc_id:{kind,value,basis}}, labor_basis, opening_basis,
 *    notes:[{code,…}], asof:{pos_through, labor_as_of, intraday:null｜{date,at,status,last,last_ok}, generated_at, rev_diff?:{daily,ledger}}}
 * 已定稿月份（finalized===true）：mtd＝帳上定稿的數字（與「本月損益」相同），days 仍用每天的營業額估，所以每天加起來不一定等於 mtd
 * （後端有差超過 1 元才帶 asof.rev_diff）——這是規格，畫面只照 rev_diff 說明，不自己比對報錯。
 * 欄位與提示碼對照後端 gas/dailyPnlCore.js、gas/dailyPnl.js：見 ~/加盟名單平台/_brain_out/pnl-daily-1225/reports/P6b.md
 * 星期一律用日期字串本身算（日期已是台北日期，不經過瀏覽器時區）。
 */
'use strict';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
const blockOf = (o, k) => { const v = o && o.blocks ? num(o.blocks[k]) : null; return v === null ? 0 : v; };

/** 整數、千分位；負數用「−」；不是數字＝「—」 */
export function fmtNum(n) {
  if (num(n) === null) return '—';
  const r = Math.round(n);
  return (r < 0 ? '−' : '') + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 帶正負號：＋2,348／－1,200；四捨五入後是 0 就寫 0 */
export function fmtSigned(n) {
  if (num(n) === null) return '—';
  const r = Math.round(n);
  if (r === 0) return '0';
  return (r < 0 ? '－' : '＋') + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 合法的 'YYYY-MM-DD'（連月份、日數都要真的存在；2026-02-30 不算） */
const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)), d = Number(s.slice(8, 10));
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** 'YYYY-MM-DD' → 星期（一…日）；不合法 → '' */
export function weekdayOf(date) {
  if (!isDate(date)) return '';
  const t = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))));
  return t.getUTCFullYear() === Number(date.slice(0, 4)) && t.getUTCMonth() === Number(date.slice(5, 7)) - 1 ? WEEK[t.getUTCDay()] : '';
}

/** 'YYYY-MM-DD' → '12/23'；不合法 → '' */
export function mdText(date) {
  return isDate(date) ? Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10)) : '';
}

/** '12/23（一）' */
export function dayLabel(date) {
  const w = weekdayOf(date);
  return mdText(date) + (w ? '（' + w + '）' : '');
}

/** 淨利率：'9.7%'；負數的負號跟金額同一個字元「−」；營業額 ≤ 0 或不是數字 → '' */
export function pctText(net, rev) {
  if (num(net) === null || num(rev) === null || rev <= 0) return '';
  const v = Math.round(net / rev * 1000) / 10;
  return (v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%';
}

/** ISO 時間 → 台北時間的 Date（用 UTC 欄位讀）；不合法 → null */
function taipei(iso) {
  // 一定要帶 Z 或 ±hh:mm：沒帶時區的字串 Date.parse 會照瀏覽器時區算，換時區的電腦就會差幾個小時
  const t = typeof iso === 'string' && /(Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? Date.parse(iso) : NaN;
  return isFinite(t) ? new Date(t + 8 * 3600 * 1000) : null;
}

/** ISO 時間 → 台北時間 'HH:MM'；不合法 → '' */
export function taipeiHM(iso) {
  const d = taipei(iso);
  return d ? String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') : '';
}

/** ISO 時間 → 台北日期 '12/2'；不合法 → '' */
export function taipeiMD(iso) {
  const d = taipei(iso);
  return d ? (d.getUTCMonth() + 1) + '/' + d.getUTCDate() : '';
}

/**
 * getDailyPnl 的結果要不要畫這張卡：
 *   'hide'＝整張不畫（後端還沒上、沒權限、任何錯誤、enabled 不是 true、格式不對）
 *   'wait'＝enabled 但這個月還沒有逐日營業額，本月才顯示「營業額明天早上才會進來」；過去的月份一樣不畫
 *   'show'＝畫卡片
 */
export function cardState(r, thisMonth) {
  if (!r || r.ok !== true || !r.data || typeof r.data !== 'object' || r.data.enabled !== true) return 'hide';
  const d = r.data;
  // available:false 的原因（後端 reason）：只有認得的才寫白話；不認得的碼不顯示、也不報錯
  if (d.available === false) return d.month === thisMonth && unavailableText(d.reason) ? 'wait' : 'hide';
  if (!Array.isArray(d.days) || !d.days.length || !d.mtd || typeof d.mtd !== 'object' || !isDate(d.through)) return 'hide';
  // 任何一天的日期不是合法日期，整張不畫（畫出來會有 NaN、星期空白）
  if (d.days.some((x) => !x || typeof x !== 'object' || !isDate(x.date))) return 'hide';
  return 'show';
}

/** available:false 時卡片上寫的白話（後端 reason：NO_DAILY_REVENUE、ENGINE_ERROR）；不認得的碼回 '' */
export function unavailableText(reason) {
  if (reason === 'NO_DAILY_REVENUE') return '這個月的營業額明天早上才會進來。';
  if (reason === 'ENGINE_ERROR') return '這個月的當日損益暫時算不出來，請通知總部。';
  return '';
}

/** 卡片上半（收合狀態）要寫的字 */
export function summary(d) {
  const fin = d.finalized === true || d.status === '定稿';
  const last = d.days[d.days.length - 1];
  const dayNet = last ? num(last.net_profit) : null;
  const rev = blockOf(d.mtd, '營收');
  const net = num(d.mtd.net_profit);
  const first = d.days[0] ? Number(String(d.days[0].date).slice(8, 10)) : 1;
  return {
    finalized: fin,
    title: fin ? '當月逐日損益（已定稿，成本為實際）' : '當日損益（估）',
    through: mdText(d.through),
    latest: last ? { label: dayLabel(last.date), rev: blockOf(last, '營收'), net: dayNet, missing: last.pos === 'missing' } : null,
    mtd: { range: first + '–' + (num(d.d) === null ? Number(String(d.through).slice(8, 10)) : d.d), rev, net, pct: net === null ? '' : pctText(net, rev) },
    netLabel: fin ? '當日損益' : '當日損益（估）',
    mtdLabel: fin ? '損益' : '損益（估）',
    // 同一頁上面的「淨利」算法不同（沒填的不估、整月費用整筆算）。已定稿時本月合計照帳上，不寫
    vsMonth: fin ? '' : '和上面的淨利算法不同：這裡把部分還沒填的費用先估進來、整月一次的費用只算到已過的天數，兩個數字可能不一樣。'
  };
}

const sumFoodPack = (o) => blockOf(o, '食材') + blockOf(o, '包材');
const taxOther = (o) => blockOf(o, '營業外收入') - blockOf(o, '營業稅');

/** 展開後的表：欄位、每天一列、最下面「本月至今」 */
export function tableRows(d) {
  const fin = d.finalized === true || d.status === '定稿';
  const cols = [['date', '日期', false], ['rev', '營業額', false], ['food', '食材包材', true], ['labor', '人事', true], ['ctrl', '可控', true],
    ['fixed', '不可控', true], ['tax', '稅＋營業外', true], ['net', '當日損益', true]];
  const rowOf = (o, label, kind) => ({
    kind, label, date: o.date || '', missing: o.pos === 'missing',
    cells: { rev: blockOf(o, '營收'), food: sumFoodPack(o), labor: blockOf(o, '人事'), ctrl: blockOf(o, '可控'), fixed: blockOf(o, '不可控'), tax: taxOther(o), net: num(o.net_profit) }
  });
  const rows = d.days.map((x) => rowOf(x, dayLabel(x.date), 'day'));
  const total = rowOf({ blocks: d.mtd.blocks, net_profit: d.mtd.net_profit }, '本月至今', 'total');
  return { cols: cols.map((c) => ({ id: c[0], name: c[1], est: c[2] && !fin })), rows, total };
}

/**
 * 白天更新那一段文字。asof.intraday＝null，或 {date, at(ISO UTC), status:'done'|'partial'|'fail'|'skipped', last:{slot,status,at,codes}, last_ok:{slot,at}|null}
 * （最外層 at、status 就是最後一個有紀錄的時段）。時間一律換成台北時間。不顯示：null、skipped、不認得的 status、at 解不出時間。
 */
export function intradayText(it) {
  if (!it || typeof it !== 'object') return '';
  const hm = taipeiHM(it.at);
  if (!hm) return '';
  if (it.status === 'done') return '現金帳、調撥 ' + hm + ' 更新';
  if (it.status === 'partial') return '現金帳、調撥 ' + hm + ' 更新（有一部分沒拉到）';
  if (it.status === 'fail') {
    const ok = it.last_ok && typeof it.last_ok === 'object' ? taipeiHM(it.last_ok.at) : '';
    return hm + ' 現金帳、調撥沒拉到，數字停在' + (ok || '今天早上');
  }
  return '';
}

/** 「資料算到哪一天」那一行 */
export function asofLine(d) {
  const a = d.asof && typeof d.asof === 'object' ? d.asof : {};
  const parts = [];
  const pos = mdText(a.pos_through || d.through);
  if (pos) parts.push('營業額到 ' + pos + '（每天早上 5 點多更新）');
  const it = intradayText(a.intraday);
  if (it) parts.push(it);
  const lab = mdText(a.labor_as_of || (d.labor_basis && d.labor_basis.as_of) || '');
  if (lab) parts.push('人事依打卡算到 ' + lab);
  return parts.join('；');
}

/**
 * 黃框提醒：POS_LEDGER_DIFF、DAY_SUM_MISMATCH。
 * 已定稿月份不列 POS_LEDGER_DIFF：定稿月份本月合計用帳上的數字、每天用每天的營業額，兩者不同是規格，由 asof.rev_diff 那一行說明（revDiffText）。
 */
export function warnBoxes(d, nameOf) {
  const nm = nameOf || ((id) => id);
  const fin = !!d && (d.finalized === true || d.status === '定稿');
  const out = [];
  (Array.isArray(d.notes) ? d.notes : []).forEach((n) => {
    if (!n || typeof n !== 'object') return;
    if (n.code === 'POS_LEDGER_DIFF' && !fin) {
      const diffs = Array.isArray(n.diffs) ? n.diffs : [];
      out.push('逐日營業額加總和月損益裡的營業額對不起來' + (diffs.length ? '：' + diffs.map((x) => nm(x.acc_id) + '（逐日 ' + fmtNum(x.daily) + '、月損益 ' + fmtNum(x.ledger) + '）').join('、') : '') + '。以逐日營業額為準，請通知總部查一下。');
    } else if (n.code === 'DAY_SUM_MISMATCH') {
      out.push('每天加起來和「本月至今」對不起來' + (Array.isArray(n.blocks) && n.blocks.length ? '（' + n.blocks.join('、') + '）' : '') + '，這是計算有問題，請通知總部，先不要引用這張表。');
    }
  });
  return out;
}

/**
 * 已定稿月份、每天的營業額加總和帳上營業額差超過 1 元時（後端才會帶 asof.rev_diff:{daily, ledger}）卡片上半的一行說明。
 * 沒有、格式不對 → ''。差額＝兩個顯示金額（四捨五入到元）相減的絕對值，畫面上三個數字自己對得起來。
 */
export function revDiffText(d) {
  const rd = d && d.asof && typeof d.asof === 'object' ? d.asof.rev_diff : null;
  if (!rd || typeof rd !== 'object' || num(rd.daily) === null || num(rd.ledger) === null) return '';
  const a = Math.round(rd.daily), b = Math.round(rd.ledger);
  return '每天的營業額加起來是 ' + fmtNum(a) + ' 元，帳上的營業額是 ' + fmtNum(b) + ' 元，相差 ' + fmtNum(Math.abs(a - b)) + ' 元。每天的數字是照每天的營業額估的，加起來不一定等於本月合計。';
}

/** POS_MANUAL（帳上的營業額有人工輸入的列）：卡片上半的白話說明；沒有這個碼 → ''。未定稿與已定稿的說法不同（已定稿的本月合計本來就照帳上） */
export function manualText(d, nameOf) {
  const nm = nameOf || ((id) => id);
  const note = (Array.isArray(d && d.notes) ? d.notes : []).filter((x) => x && x.code === 'POS_MANUAL')[0];
  if (!note) return '';
  const ids = Array.isArray(note.acc_ids) ? note.acc_ids.filter((x) => typeof x === 'string' && x) : [];
  const which = ids.length ? '（' + ids.map((id) => nm(id)).join('、') + '）' : '';
  const fin = d.finalized === true || d.status === '定稿';
  return fin
    ? '這個月帳上的營業額有人工輸入的數字' + which + '。本月合計照帳上的數字，每天的數字照每天採集到的營業額估。'
    : '這個月帳上的營業額有人工輸入的數字' + which + '，「本月損益」和這裡的營業額可能不同。這裡的營業額以每天採集到的為準。';
}

/**
 * 「怎麼估的」：依 items.kind 分組，每組 {key, title, lines:[字]}；沒有東西的組不列。
 * nameOf(acc_id) → 科目名稱
 */
export function howGroups(d, nameOf) {
  const nm = nameOf || ((id) => id);
  const items = d.items && typeof d.items === 'object' ? d.items : {};
  const ids = Object.keys(items);
  const n = num(d.n), D = num(d.d);
  const fin = d.finalized === true || d.status === '定稿';
  const ofKind = (...ks) => ids.filter((id) => items[id] && ks.indexOf(items[id].kind) !== -1);
  const nonZero = (id) => num(items[id].value) !== 0;
  const groups = [];
  const add = (key, title, lines, hint) => { if (lines.length) groups.push(hint ? { key, title, lines, hint } : { key, title, lines }); };

  if (fin) {
    const fullCosts = (Array.isArray(d.notes) ? d.notes : []).some((x) => x && x.code === 'FINAL_FULL_MONTH_COSTS') || (D !== null && n !== null && D < n);
    add('final', '已定稿', ['成本是整月實際金額，本月合計是帳上定稿的數字；每天的數字是照每天的營業額、成本依天數分開來估的，所以加起來不一定等於本月合計' +
      (fullCosts ? '；營業額只到 ' + mdText(d.through) + '，成本仍是整月' : '')]);
  }

  const prorate = ofKind('prorate', 'mixed').filter(nonZero);
  add('prorate', '按天攤' + (D !== null && n !== null ? '（月額 × ' + D + '/' + n + '）' : ''),
    prorate.length ? [prorate.map((id) => nm(id)).join('、')] : []);

  const fp = ofKind('formula_prorate');
  add('formula_prorate', '公式裡的固定金額也按天攤', fp.length ? [fp.map((id) => nm(id)).join('、')] : []);

  const est = ofKind('estimate');
  const recent = est.filter((id) => items[id].basis && items[id].basis.source === 'recent_month');
  add('estimate', '估算', recent.map((id) => {
    const b = items[id].basis;
    const m = typeof b.month === 'string' ? Number(b.month.slice(5, 7)) : '';
    return nm(id) + ' ' + fmtNum(Math.abs(items[id].value)) + '（依 ' + m + ' 月 ' + fmtNum(b.month_raw) + ' ÷ ' + b.month_days + ' × ' + b.days +
      (b.fixed_to ? '；原本設定的金額只到 ' + Number(String(b.fixed_to).slice(5, 7)) + ' 月' : '') + '）';
  }), '拿最近一個有金額的月份照天數換算（含手續費；分幾個月算的只取一個月那一份），所以可能和列上「沿用」按鈕的整筆金額不同。' +
    '這些估的數字只用在這張卡；下面只列用以前月份估的項目，已有實際金額的不在這裡。');

  const labor = est.filter((id) => !items[id].basis || (items[id].basis.source !== 'recent_month' && items[id].basis.source !== 'last_inventory'));
  if (labor.length) {
    const lb = d.labor_basis && typeof d.labor_basis === 'object' ? d.labor_basis : {};
    const b0 = items[labor[0]].basis || {};
    const asOf = mdText(b0.as_of || lb.as_of || '');
    const label = String(b0.label || lb.label || '').trim() || ('依打卡工時推估' + (asOf ? '（至 ' + asOf + '）' : ''));
    add('labor', '人事', [label + '：' + labor.map((id) => nm(id)).join('、')]);
  }

  const inv = est.filter((id) => items[id].basis && items[id].basis.source === 'last_inventory');
  if (inv.length) {
    const b = items[inv[0]].basis;
    const m = typeof b.month === 'string' ? Number(b.month.slice(5, 7)) : '';
    const at = taipeiHM(b.finish_at), atDay = taipeiMD(b.finish_at);
    add('inventory', '庫存期初', ['本月期初沒有數字，用 ' + m + ' 月最後一次完成的盤點' + (at ? '（' + atDay + ' ' + at + '）' : '') + '代替：' + inv.map((id) => nm(id)).join('、')]);
  }

  const ex = ofKind('excluded');
  if (ex.length) {
    const noCur = ex.filter((id) => items[id].basis && items[id].basis.reason === 'NO_CURRENT_INVENTORY');
    const noOpen = ex.filter((id) => !(items[id].basis && items[id].basis.reason === 'NO_CURRENT_INVENTORY'));
    const lines = [];
    if (noOpen.length) lines.push('本月期初沒有數字，上月盤點也還沒抓到：' + noOpen.map((id) => nm(id)).join('、'));
    if (noCur.length) lines.push('本月還沒有盤點：' + noCur.map((id) => nm(id)).join('、'));
    add('excluded', '庫存沒調整', lines);
  }

  const fe = ofKind('formula_estimate');
  add('formula_estimate', '公式裡含估算的項目', fe.length ? [fe.map((id) => nm(id)).join('、')] : []);

  const miss = (Array.isArray(d.notes) ? d.notes : []).filter((x) => x && x.code === 'MISSING' && Array.isArray(x.acc_ids))[0];
  const missIds = miss ? miss.acc_ids : [];
  add('missing', '還缺、沒估', missIds.length ? [missIds.map((id) => nm(id)).join('、')] : []);

  const others = [];
  (Array.isArray(d.notes) ? d.notes : []).forEach((x) => {
    if (!x) return;
    if (x.code === 'NO_REVENUE_RATIO') others.push('這段期間營業額是 0，食材、包材改成平均分到每一天');
    else if (x.code === 'FORMULA_NOT_SCALED') others.push('有公式太長，裡面的固定金額沒有按天攤');
  });
  add('other', '其他', others);
  return groups;
}
