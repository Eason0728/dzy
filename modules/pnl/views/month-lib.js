/**
 * modules/pnl/views/month-lib.js — 「本月損益」頁的純函式（不碰 DOM，node 可直接測）
 * buildSheet：getMonth 回應＋科目清單 → 大項、中項、每一列要怎麼顯示、還缺哪些、四個數字。
 * 金額一律用後端算好的 result，這裡只加總與排版，不重算規則。
 */
'use strict';

import { estimatedBlocks } from './dashboard-lib.js';

/** 共用科目的大項（區塊 → 畫面名稱），照這個順序 */
export const SHARED_GROUPS = [['營收', '營業收入'], ['食材', '食材'], ['包材', '包材'], ['人事', '人事'], ['可控', '可控費用'],
  ['不可控', '不可控費用'], ['營業稅', '營業稅'], ['營業外收入', '其他收入']];
const COST_BLOCKS = ['食材', '包材', '人事', '可控', '不可控'];

/** 共用科目裡只拿來計算、不用給人看的兩格（營業額合計、LINE Pay 營收）。
 *  總公司包材淨額 A024 會進包材小計，2026-12-30 起照列，不然看得到的列加不出小計 */
const HIDDEN_SHARED = { A006: true, A070: true };

/** 沒寫備註的公式科目，「自動」後面的字（沒列在這裡的照舊寫「照營收算」） */
const CALC_SOURCE = { A024: '總公司帳單扣管理費、POS 費' };
/** 總公司帳單 A023 是整張帳單、不進小計（進小計的是算出來的 A024），列上講明白 */
const BILL_NOTE = '不計入小計';

/** 共用科目的顯示名稱（照原名對照；管理者改過名稱就照他改的顯示） */
const SHORT_NAMES = {
  '內用外帶其他': '內用、外帶', 'UE 營收': 'Uber Eats', 'Panda 營收': 'foodpanda', 'foodomo 營收': 'foodomo', '你訂 ND 營收': '你訂',
  '鮮味嘉-火鍋料類+油條': '鮮味嘉', '青品-蔬菜': '青品（蔬菜）', '龍江興-食材': '龍江興', '龍國興-食材': '龍國興', '三易-冰淇淋': '三易（冰淇淋）', '宜浤-蔬菜': '宜浤（蔬菜）',
  '金采-包材': '金采', '旺旺來-包材': '旺旺來', '現金包材': '現金包材',
  '薪資-正職': '正職薪資', '薪資-加班/正職': '正職加班', '全勤獎金/正職': '全勤獎金', '夜間津貼/職能津貼/正職': '夜間、職能津貼', '計時薪資/PT': '計時薪資', '領現PT薪資': '領現計時薪資',
  '保險-勞保': '勞保費', '保險-健保': '健保費', '保險-退休金': '退休金',
  '支援MDSSL收入': '支援小辛辣的收入', '支援DZY收入': '支援鼎兆元的收入', '支援MZTGF收入': '支援墨竹亭光復店', '支援MZTJS收入': '支援墨竹亭金山店', '支援墨竹亭六張犁收入': '支援墨竹亭六張犁店',
  '雜費(現金)': '雜費', '職工福利(現金)': '職工福利', '瓦斯(現金)': '瓦斯', '天然氣(扣繳)': '天然氣', '中華電信電話/網路費': '電話、網路費',
  'foodpanda-抽成(32%)': 'foodpanda 抽成', 'ubereats-抽成(34%)': 'Uber Eats 抽成', 'LinePay手續費': 'LINE Pay 手續費', '保險費(產品/公共/火險)': '保險費'
};

export function showName(name) {
  const n = String(name || '');
  if (Object.prototype.hasOwnProperty.call(SHORT_NAMES, n)) return SHORT_NAMES[n];
  return n.replace(/^請款-/, '費用請款－');
}

/** 庫存兩格合成一列：「制服－上個月」「食材-上月庫存」「影印費-本月庫存盤點」→「制服」「食材庫存盤點」「影印費庫存盤點」（2026-12-07 庫存→庫存盤點，只改顯示） */
export function stockName(name) {
  return String(name || '').replace(/－(上個月|這個月)$/, '').replace(/-(上月|本月)庫存(盤點)?$/, '庫存盤點');
}

/** 中項、自己清單的大項名稱「庫存」顯示成「庫存盤點」（2026-12-07；資料裡的鍵不變） */
export function partName(key) { return key === '庫存' ? '庫存盤點' : key; }

/** 明細來源 → 畫面上的來源名稱 */
export function sourceName(src) {
  const s = String(src || '');
  if (/POS/.test(s)) return 'POS';
  if (/薪資/.test(s)) return '薪酬計算';
  if (/現金帳/.test(s)) return '現金帳';
  if (/調撥/.test(s)) return '調撥系統';
  if (/進貨系統/.test(s)) return '貨單系統';
  if (/費用請款:例行款/.test(s)) return '匯款（例行款）';   // 匯款清單例行款／手動款（2026-12-08 自動讓位）
  if (/費用請款:手動匯款/.test(s)) return '匯款（手動）';
  if (/費用請款/.test(s)) return '費用請款';
  if (/^匯入:/.test(s)) return '匯入檔案';
  if (s === '固定') return '每月固定';
  if (s === '上月結轉') return '上個月帶來';
  if (s === '手動' || s === '確認為0') return '自己填';
  return s.replace(/^連接器:/, '');
}

/** 匯款清單推進來的明細備註去掉開頭單號：「[APV-261208-001] 12 月店面租金，12/05 匯款」→「12 月店面租金，12/05 匯款」（單位請款的照舊留單號）。
 *  POS 自動帶入的備註把收款別附記（pay11=…）那段拿掉（已經分列顯示了；下載明細照原文） */
export function entryNote(e) {
  const n = String((e && e.note) || ''), src = String((e && e.source) || '');
  if (src === POS_SOURCE) return n.split('；').filter((x) => x.indexOf('pay11=') !== 0).join('；');
  return /費用請款:(例行款|手動匯款)/.test(src) ? n.replace(/^\[APV-[\d-]+\]\s*/, '') : n;
}
/** 被自動讓位取代（作廢）的那筆：「每月固定 85,000」＋「，已由 12/05 匯款取代」。依後端 getMonth.superseded 的 by（異動紀錄來的，不看備註字）；沒有 by 回 null */
export function supersededText(e) {
  const by = String((e && e.by) || '');
  return /^已由.{1,20}取代$/.test(by) ? { head: sourceName(e.source) + ' ' + cellText(Number(e.amount)), tail: '，' + by } : null;
}

/** 人填的明細（格子裡可以直接改）；跟後端 isHumanEntrySource_ 一致，另加上個月帶來的庫存 */
export function isHuman(src) { return src === '手動' || src === '確認為0' || src === '上月結轉' || /^匯入:T\d/.test(String(src || '')); }

/** '2026-11' → '2026 年 11 月' */
export function monthText(m) { return m.slice(0, 4) + ' 年 ' + Number(m.slice(5, 7)) + ' 月'; }

/** 同一年只寫月份：'10 月'；不同年：'2025 年 12 月' */
export function monthShortText(m, cur) { return String(m).slice(0, 4) === String(cur).slice(0, 4) ? Number(m.slice(5, 7)) + ' 月' : monthText(m); }

export function nextMonth(m) {
  const y = Number(m.slice(0, 4)), n = Number(m.slice(5, 7));
  return n === 12 ? (y + 1) + '-01' : y + '-' + String(n + 1).padStart(2, '0');
}

/** 格子裡打的字 → {empty}｜{amount}｜{error}（全形、正確的千分位、NT$ 都收；逗號位置不對的擋下；小數照原樣存，畫面才取兩位） */
export function parseAmount(text) {
  const s = String(text || '').normalize('NFKC').replace(/NT\$|[$\s元]/gi, '');
  if (!s) return { empty: true };
  if (/^[-−–(]/.test(s)) return { error: '不能填負數' };
  const odd = s.match(/[^\d.,]/);
  if (odd) return { error: '只能填數字，請拿掉「' + odd[0] + '」' };
  if (s.split('.').length > 2) return { error: '小數點只能有一個' };
  if (/\..*,/.test(s)) return { error: '小數點後面不能有逗號' };
  // 逗號只能是正確的千分位（每三位一組：1,234、12,345.6）；「1,5」「1,23」「12,34」「1,0000」不是千分位，擋下，不猜它是 15、123 或 1234。
  const intPart = s.split('.')[0];
  if (intPart.indexOf(',') !== -1 && !/^[1-9]\d{0,2}(,\d{3})+$/.test(intPart)) return { error: '逗號要每三位一組（例如 1,234），或直接拿掉逗號' };
  const n = s.replace(/,/g, '');
  return /\d/.test(n) ? { amount: Number(n) } : { error: '請輸入數字' };
}

/** 輸入格顯示的數字（千分位、最多兩位小數） */
export function cellText(n) { return typeof n === 'number' && isFinite(n) ? (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) : ''; }

const bySort = (a, b) => (a.sort || 0) - (b.sort || 0);
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);

// ---------- 收款別分列（2026-12-28，墨竹亭六店）----------
// 後端把達鈦 11 個收款欄的當月合計附記在 A001 那筆機器明細的備註：…；pay11=v1|cash:13500|card:2000|…|misc:0；…
// 畫面讀得到、而且加總對得上帳上的 A001～A005，才把那五列換成八列；任何一條不成立就照舊顯示。金額與計算完全不動。
// misc（達鈦的「其他支付」）畫面上叫「外送」：就是門市自己的外送單（主管 2026-12-28 查證）。
const POS_SOURCE = '匯入:POS自動';
const POS_REV_IDS = ['A001', 'A002', 'A003', 'A004', 'A005'];
const PAY11_KEYS = ['cash', 'card', 'lp', 'lpo', 'fp', 'ue', 'jkp', 'jko', 'qy', 'qyo', 'misc'];   // 固定順序，跟後端的共同契約
/** 畫面上的八列：[列代號, 名稱, 由哪幾欄相加] */
const PAY_ROWS = [['cash', '現金', ['cash']], ['lp', 'LINE Pay', ['lp', 'lpo']], ['fp', 'foodpanda', ['fp']], ['ue', 'Uber Eats', ['ue']],
  ['jk', '街口', ['jkp', 'jko']], ['qy', '全盈', ['qy', 'qyo']], ['card', '信用卡', ['card']], ['misc', '外送', ['misc']]];
const cents = (v) => Math.round(v * 100);

/** 明細備註 → {cash:…,…,misc:…}（元）；沒有附記、版本不是 v1、鍵少／多／重複／順序不對、數字格式不對 → null */
export function parsePay11(note) {
  const segs = String(note || '').split('；').filter((x) => x.indexOf('pay11=') === 0);
  if (segs.length !== 1) return null;
  const parts = segs[0].slice('pay11='.length).split('|');
  if (parts.length !== PAY11_KEYS.length + 1 || parts[0] !== 'v1') return null;
  const out = {};
  for (let i = 0; i < PAY11_KEYS.length; i++) {
    const m = /^([a-z]+):(\d{1,12}(\.\d{1,2})?)$/.exec(parts[i + 1]);
    if (!m || m[1] !== PAY11_KEYS[i]) return null;
    out[m[1]] = Number(m[2]);
  }
  return out;
}

/** 可以分列就回 {pay, count}，否則 null。vals＝result.accounts */
function paySplit(data, vals) {
  if (data.own_accounts === true) return null;
  const live = (data.entries || []).filter((e) => e.void !== true && POS_REV_IDS.indexOf(e.acc_id) !== -1);
  const machine = live.filter((e) => e.acc_id === 'A001' && e.source === POS_SOURCE);
  if (machine.length !== 1) return null;
  // 有人工金額就不分。A002～A005 那幾列換八列時會被拿掉，所以連人工 0 元（確認為0）也不分，不然看不到、也作廢不了
  if (live.some((e) => e.source !== POS_SOURCE && (e.acc_id !== 'A001' || Number(e.amount) !== 0))) return null;
  const pay = parsePay11(machine[0].note);
  if (!pay || PAY11_KEYS.reduce((t, k) => t + cents(pay[k]), 0) !== cents(POS_REV_IDS.reduce((t, id) => t + num(vals[id]), 0))) return null;
  return { pay, count: live.filter((e) => e.acc_id === 'A001').length };
}

/** 把營收大項裡的 A001～A005 換成八列（原地改 groups）。這八列不是科目：acc 指到 A001，點開看的是 A001 那筆明細 */
function applyPaySplit(groups, split) {
  if (!split) return;
  groups.forEach((g) => g.sections.forEach((s) => {
    const at = s.rows.findIndex((r) => r.id === 'A001');
    if (at === -1) return;
    const base = s.rows[at];
    const rows = PAY_ROWS.map((p) => {
      const id = 'A001-' + p[0];
      const row = { id, ids: [id], acc: 'A001', name: p[1], note: '', custom: false, removable: false, sub: base.sub, group: base.group,
        count: split.count, value: p[2].reduce((t, k) => t + cents(split.pay[k]), 0) / 100, entry: null, amount: null, miss: false, estimated: false, source: 'POS', last: null, kind: 'auto' };
      if (base.notInPnl) row.notInPnl = true;
      return row;
    });
    s.rows.splice(at, 1, ...rows);
    s.rows = s.rows.filter((r) => POS_REV_IDS.indexOf(r.id) === -1);
  }));
}

/**
 * 還缺的科目：後端算的待補，去掉「這個單位從來沒用過」和「本月系統還會自動帶入」的。
 * 首頁提醒用這一個；本月損益、比較走勢的「還缺 N 項」照畫面的列數，用 missingCount。
 */
export function missingIds(data, accounts, month, thisMonth) {
  const res = (data && data.result) || {};
  const prev = (data.prev && data.prev.accounts) || {};
  const manualFixed = data.manual_fixed || [];
  const byId = {};
  (data.accounts || accounts || []).forEach((a) => { byId[a.acc_id] = a; });
  return (Array.isArray(res.pending) ? res.pending : []).filter((id) => {
    const a = byId[id];
    if (!a) return false;
    // 公式科目的待補（params.requires，例：總公司-包材等總公司帳單，2026-12-09）不用人填：
    // 依賴的那一格（總公司帳單）本身就在待補裡，填了這格就自動算好，所以不另外列、也不在定稿時問。
    if (a.mode === '公式') return false;
    const p = a.params || {};
    const used = data.own_accounts === true || p.custom === true || !!(data.prefill || {})[id] || !!(data.suggest || {})[id] || !!prev[id];
    const auto = a.mode === '連接器' || a.mode === '匯入' || (a.mode === '固定' && manualFixed.indexOf(id) === -1);
    return used && (!auto || month < thisMonth);
  });
}

/**
 * 單位自己清單裡「換成總部的項目」帶進來的（非自訂）項目，能不能在畫面上停用、移除。規則跟後端 unitListItemBlock_ 一樣
 * （後端才是正本，這裡只決定要不要顯示按鈕）：手動填的選填項目，不是庫存兩格，也沒被清單裡別的公式用到。
 * 全域科目（沒有自己清單的單位）不可以。
 */
export function listItemRemovable(a, list, own) {
  const p = (a && a.params) || {};
  if (own !== true || p.custom === true || a.mode !== '手動' || p.optional !== true || p.pair || p.carry_from || p.from_payroll) return false;
  const re = new RegExp('(^|[^A-Za-z0-9_])' + a.acc_id + '($|[^A-Za-z0-9_])');
  return !(list || []).some((x) => x && x.acc_id !== a.acc_id && x.mode === '公式' && re.test(String((x.params || {}).formula || '')));
}

/** 點開一列後可以做的維護動作：自己加的＝改名、停用、移除；清單裡的項目＝停用、移除（改名這次不開放）；其餘沒有 */
export function itemActions(r) {
  return !r ? [] : r.custom ? ['rename', 'stop', 'remove'] : r.removable ? ['stop', 'remove'] : [];
}

/**
 * 整頁的內容。shown：這次開頁已經顯示過的列（填完不會突然消失）。
 * 收款別分列的八列多一個 acc（實際科目 A001），kind 一律 auto。
 * 列的 kind：input 直接填｜multi 兩筆以上或有分攤（點開看）｜auto 系統帶入｜wait 系統還沒帶入｜calc 算出來的｜stock 庫存（上個月、這個月）｜inv 庫存盤點帶入（兩格都只能看，到庫存盤點頁改）
 */
export function buildSheet({ data, accounts, month, thisMonth, shown }) {
  const own = data.own_accounts === true;
  const list = (data.accounts || accounts || []).filter((a) => a && a.active === true && (own || !HIDDEN_SHARED[a.acc_id])).sort(bySort);
  const res = data.result || {}, vals = res.accounts || {}, blocks = res.blocks || {};
  const prev = (data.prev && data.prev.accounts) || {}, prefill = data.prefill || {}, suggest = data.suggest || {};
  const manualFixed = data.manual_fixed || [];
  const est = Object.assign({}, res.estimates || {}, res.cost_estimate_basis || {});
  const estBlocks = estimatedBlocks(res, list);
  const miss = {};
  missingIds(data, accounts, month, thisMonth).forEach((id) => { miss[id] = true; });
  const live = {};
  (data.entries || []).forEach((e) => { if (e.void !== true) (live[e.acc_id] = live[e.acc_id] || []).push(e); });
  const byId = {};
  list.forEach((a) => { byId[a.acc_id] = a; });
  const paid = (data.entries || []).some((e) => e.void !== true && sourceName(e.source) === '薪酬計算');
  // 以前的月份有沒有填過東西；完全沒有＝第一次用，手動科目全部列出來
  const history = own || Object.keys(prefill).length > 0 || Object.keys(prev).some((k) => prev[k]);

  const groups = [], groupOf = {};
  function group(key, title, block) {
    if (!groupOf[key]) { groupOf[key] = { key, title: partName(title), block, stock: false, sections: [], sum: 0, accs: [] }; groups.push(groupOf[key]); }
    return groupOf[key];
  }
  if (!own) SHARED_GROUPS.forEach((g) => group(g[0], g[1], g[0]));
  function section(g, key, name, custom) {
    let s = g.sections.filter((x) => x.key === key)[0];
    if (!s) { s = { key, name: name || partName(key), custom: custom === true, rows: [], hidden: [], sum: 0 }; g.sections.push(s); }
    return s;
  }
  const place = (a) => (own || (a.params || {}).custom ? a.params.group : a.block);
  const inv = data.inventory || null;   // 庫存盤點：這個單位這個月由盤點帶入的組（{driven:{本月格: 來源}, prev_status}）
  const lastOf = {};   // 這個月那一格 → 上個月那一格
  list.forEach((a) => { const t = byId[(a.params || {}).carry_from]; if (t && (t.params || {}).sign === -1) lastOf[t.acc_id] = a; });
  const isLast = {};
  Object.keys(lastOf).forEach((k) => { isLast[lastOf[k].acc_id] = true; });

  list.forEach((a) => {
    const p = a.params || {}, last = lastOf[a.acc_id] || null;
    const g = group(place(a), place(a), a.block);
    g.accs.push(a.acc_id);
    const subKey = p.sub || (!own && !p.custom && (last || isLast[a.acc_id]) ? '庫存' : '');
    const s = section(g, subKey);
    if (a.in_pnl) s.sum += num(vals[a.acc_id]);
    if (isLast[a.acc_id]) return;
    if (last && own && !subKey) g.stock = true;

    const entries = live[a.acc_id] || [], lastEntries = last ? live[last.acc_id] || [] : [];
    const manual = a.mode === '手動' || (a.mode === '固定' && manualFixed.indexOf(a.acc_id) !== -1);
    const one = entries.length === 1 && isHuman(entries[0].source) && !(Number(entries[0].split_months) > 1) ? entries[0] : null;
    const value = num(vals[a.acc_id]);
    const row = {
      id: a.acc_id, ids: last ? [last.acc_id, a.acc_id] : [a.acc_id], name: last ? stockName(a.name) : showName(a.name), note: [p.note, p.custom === true && !a.in_pnl ? '不計入費用' : ''].filter(Boolean).join('，'), custom: p.custom === true, removable: listItemRemovable(a, list, own), sub: subKey, group: g.key,
      count: entries.length, value, entry: one, amount: one ? Number(one.amount) : null, miss: miss[a.acc_id] === true, estimated: !!est[a.acc_id] && !entries.length,
      source: '', last: null
    };
    if (!a.in_pnl) row.notInPnl = true;   // 科目表「計入損益」沒勾：照樣列在畫面上（輸入欄要留），只是不進小計；下載的 Excel 不列這種列
    if (!own && a.acc_id === 'A023' && !a.in_pnl) { row.sumNote = BILL_NOTE; row.note = [row.note, BILL_NOTE].filter(Boolean).join('，'); }
    if (last) {
      const l1 = lastEntries.length === 1 && isHuman(lastEntries[0].source) && !(Number(lastEntries[0].split_months) > 1) ? lastEntries[0] : null;
      row.last = { id: last.acc_id, entry: l1, count: lastEntries.length, amount: lastEntries.length ? lastEntries.reduce((t, e) => t + (Number(e.amount) || 0) / (Number(e.split_months) > 1 ? Number(e.split_months) : 1), 0) : null };
      row.miss = row.miss || miss[last.acc_id] === true;
      row.kind = entries.length > 1 || (entries.length === 1 && !one) ? 'multi' : 'stock';
      if (inv && inv.driven && inv.driven[a.acc_id]) {   // 由庫存盤點帶入：兩格都不能在這裡填
        row.kind = 'inv';
        row.source = inv.driven[a.acc_id];
        row.nowAmount = entries.length ? entries.reduce((t, e) => t + (Number(e.amount) || 0) / (Number(e.split_months) > 1 ? Number(e.split_months) : 1), 0) : null;
        row.nowNote = entries.length ? '' : (row.source === '門市盤點' ? '本月尚未完成盤點' : '還沒盤點');
        row.lastNote = lastEntries.length ? '' : (inv.prev_status === '定稿' ? '還沒帶入（第一次使用到庫存盤點填期初）' : '上月尚未定稿');
      }
    } else if (a.mode === '公式' || (a.mode === '固定' && !manual)) {
      row.kind = 'calc';
      row.source = a.mode === '固定' ? '每月固定' : (p.note || CALC_SOURCE[a.acc_id] || '照營收算');
      if (p.note) row.note = '';
    } else if (one) row.kind = 'input';
    else if (entries.length && entries.every((e) => !isHuman(e.source))) {
      row.kind = 'auto';
      row.source = entries.map((e) => sourceName(e.source)).filter((x, i, arr) => arr.indexOf(x) === i).join('、');
    } else if (entries.length) row.kind = 'multi';
    else if (manual) row.kind = 'input';
    else if (own && paid && a.block === '人事') { row.kind = 'auto'; row.source = '薪酬計算'; }   // 薪資已帶入、這一項沒有金額＝0
    else {
      row.kind = 'wait';
      row.source = a.block === '人事' ? '薪酬計算' : '';
    }
    // 成對的庫存兩格（盤點帶入、或科目有 params.pair）只有一格有明細時，引擎兩格都當 0：列上的數字不在小計裡，要講出來
    if (last && (row.kind === 'inv' || p.pair) && (entries.length > 0) !== (lastEntries.length > 0)) {
      row.pairNote = '上個月、這個月兩格都有金額才會算，' + (entries.length ? '這個月的金額' : '上個月的金額') + '目前沒算進去';
    }
    // 庫存兩格只有一邊有實際金額：後端判斷不能定稿的那幾組（opening_missing），列上也講；上面那句還在就接在後面，兩句都看得到。
    // 這個月還沒過完、本來就還沒盤點的不講（按定稿時才講）。
    const gap = last ? openingBlocks(data).filter((x) => x.now_id === a.acc_id)[0] : null;
    if (gap && gap.outdated) row.pairNote = (row.pairNote ? row.pairNote + '；' : '') + '「上個月」還是之前的估計值，上個月現在的盤點是 ' + cellText(gap.outdated.to) + '，換掉才能定稿';
    else if (gap && (gap.has_zero || month < thisMonth || (gap.reason !== 'NOW_MISSING' && gap.now_blank !== true))) {
      const now = gap.reason === 'NOW_MISSING', which = now ? '這個月的盤點' : '上個月的庫存';
      const why = which + (gap.has_zero ? '是 0、不是實際盤點金額' : '還沒有金額');
      row.pairNote = row.pairNote ? row.pairNote + '；' + why + '，補好才能定稿' : why + '，淨利會' + (now && gap.uncalc !== true ? '少' : '多') + '算，補好才能定稿';
    }
    // 估計值（那個月沒有實際盤點）：列上小字；自己填的格子可以標成估計值／改成實際盤點。上個月有盤點（盤出 0 也算）時，上個月那格不給標（該由上月定稿帶過來）。
    // 後端沒回 inventory_estimates＝舊版，標了也不會記，不畫按鈕
    if (last) {
      const isEst = (id) => (data.inventory_estimates || []).some((x) => x.acc_id === id);
      const canMark = (e) => Array.isArray(data.inventory_estimates) && row.kind === 'stock' && !!e && e.source === '手動' && Number(e.amount) > 0;
      const prevCounted = (data.inventory_prev_counted || []).indexOf(a.acc_id) !== -1 || !!num(prev[a.acc_id]);
      row.estNow = isEst(a.acc_id); row.estLast = isEst(last.acc_id);
      const bits = (row.estLast ? ['上個月'] : []).concat(row.estNow ? ['這個月'] : []);
      if (bits.length) row.estNote = bits.join('、') + '是估計值，沒有實際盤點';
      row.marks = (canMark(row.last.entry) && !prevCounted ? [{ id: last.acc_id, to: !row.estLast, which: '上個月' }] : [])
        .concat(canMark(row.entry) ? [{ id: a.acc_id, to: !row.estNow, which: '這個月' }] : []);
    }
    if (row.kind === 'input' && !entries.length) {
      row.suggest = suggest[a.acc_id] || null;
      row.prefill = row.suggest ? null : prefill[a.acc_id] || null;
    }

    const addable = manual || a.mode === '連接器';
    const usedBefore = !!(prefill[a.acc_id] || suggest[a.acc_id] || prev[a.acc_id] || (last && prev[last.acc_id]));
    const optional = p.optional === true;
    const visible = entries.length > 0 || lastEntries.length > 0 || value !== 0 || row.miss || usedBefore && manual || row.custom || (shown && shown.has(a.acc_id)) ||
      (own ? p.hide_empty !== true : manual && !optional && !history);
    if (visible) s.rows.push(row);
    else if (addable) s.hidden.push({ id: a.acc_id, name: row.name });
  });

  (data.subs || []).forEach((x) => { if (groupOf[x.group]) { const s = section(groupOf[x.group], x.sub, x.name, true); s.name = x.name; s.custom = true; } });
  applyPaySplit(groups, paySplit(data, vals));

  const rev = num(blocks['營收']);
  let stockUsed = 0;
  groups.forEach((g) => {
    // 有中項的大項：沒分組的項目排最後（例：人事的「減：支援收入」）
    if (g.sections.length && g.sections[0].key) g.sections = g.sections.filter((s) => s.key).concat(g.sections.filter((s) => !s.key));
    g.sum = own ? g.sections.reduce((t, s) => t + s.sum, 0) : num(blocks[g.block]);
    g.estimated = !own && estBlocks[g.block] === true;
    g.pct = !own && rev > 0 && COST_BLOCKS.indexOf(g.block) !== -1 ? Math.round(g.sum / rev * 100) : null;
    if (!g.sections.some((s) => !s.key)) g.sections.push({ key: '', name: '', custom: false, rows: [], hidden: [], sum: 0 });
    if (own && g.stock) stockUsed += g.sum;
  });

  const net = num(res.net_profit);
  const missing = [];
  groups.forEach((g) => g.sections.forEach((s) => s.rows.forEach((r) => { if (r.miss) missing.push({ id: r.id, name: r.name }); })));
  // 還缺、而且沒有任何估算代打的列數（「淨利」卡片要講有幾項沒算進去）。食材／包材的區塊估算涵蓋 basis.acc_ids；
  // 不計入小計的列（總公司帳單）就算在涵蓋清單裡，估的金額也不含它。
  const covered = {};
  Object.keys(est).forEach((id) => { covered[id] = true; });
  Object.keys(res.block_estimates || {}).forEach((b) => { ((res.block_estimates[b] || {}).acc_ids || []).forEach((id) => { covered[id] = true; }); });
  let unpriced = 0;
  groups.forEach((g) => g.sections.forEach((s) => s.rows.forEach((r) => { if (r.miss && (r.notInPnl || !r.ids.some((id) => covered[id]))) unpriced++; })));
  const out = { own, groups, missing, unpriced, estimated: Object.keys(estBlocks).length > 0, income: rev };
  if (own) {
    const plain = net + stockUsed;
    out.income = rev + num(blocks['營業外收入']);   // 換清單前自己加的其他收入，也列在「營業收入」這個大項
    out.expense = out.income - plain; out.net = plain; out.real = groups.some((g) => g.stock) ? net : null;
    out.lines = [['收入', out.income], ['支出', -out.expense], ['淨利', plain, true]];
    if (out.real !== null) out.lines.push(['這個月用掉的庫存', -stockUsed], ['實際耗用淨利', net, true]);
  } else {
    out.expense = COST_BLOCKS.reduce((t, b) => t + num(blocks[b]), 0); out.net = net; out.real = null;
    out.lines = [['收入', rev], ['支出', -out.expense], ['營業稅', -num(blocks['營業稅'])], ['其他收入', num(blocks['營業外收入'])], ['淨利', net, true]];
  }
  return out;
}

/**
 * 「淨利」卡片的呈現（2026-12-07 主管指示：預設顯示耗用淨利，下方才是淨利）。
 * 有庫存資料（sheet.real 不是 null）：標題「耗用淨利」、大字＝算進庫存後（sheet.real）、小字「淨利 <sheet.net>」。
 * 沒庫存資料：維持原樣，標題「淨利」、大字＝sheet.net，小字是原本的說明。只換呈現，不改任何計算。
 */
export function netCard(sheet, fmt) {
  const n = sheet.unpriced || 0;
  const left = n ? (n === sheet.missing.length ? '還缺的 ' + n + ' 項沒算進去' : '還缺的項目有 ' + n + ' 項沒算進去') : '';
  const est = (t) => [t, sheet.estimated ? '含估算' : '', left].filter(Boolean).join('，');
  if (sheet.real === null) return { title: '淨利', big: fmt(sheet.net), small: est(sheet.own ? '' : '已扣營業稅、加其他收入'), neg: sheet.net < 0 };
  return { title: '耗用淨利', big: fmt(sheet.real), small: est('淨利 ' + fmt(sheet.net)), neg: sheet.real < 0 };
}

/**
 * 畫面上的「還缺 N 項」（本月損益、比較走勢共用）：照本月損益頁的列算，庫存上個月、這個月合成一列，兩格都缺也只算 1 項；
 * 畫面不顯示的科目不算。args 同 buildSheet。
 */
export function missingCount(args) { return buildSheet(args).missing.length; }

/** 「沿用」按鈕上的字。金額是那一筆的整筆金額 */
export function prefillLabel(p, month) {
  return '沿用 ' + monthShortText(p.month, month) + ' ' + cellText(p.amount);
}

/** 分幾個月算的要在按鈕上另起一行寫出來（當月只認列其中一份）；一個月的回 '' */
export function prefillSplitNote(p) {
  return p.split_months > 1 ? '（分 ' + p.split_months + ' 個月算）' : '';
}

/** 庫存兩格只有一邊有實際金額、現在不能定稿的那幾組（後端 getMonth 的 opening_missing；舊後端沒有這欄＝空的，由定稿那一步擋） */
export function openingBlocks(data) {
  return data && data.status !== '定稿' && Array.isArray(data.opening_missing) ? data.opening_missing : [];
}

/** 標成估計值／改成實際盤點送出、重讀之後：後端的清單裡真的有（沒有）這一格才算成功 */
export function estimateApplied(data, accId, want) {
  if (!data || !Array.isArray(data.inventory_estimates)) return false;
  return data.inventory_estimates.some((x) => x.acc_id === accId) === want;
}

/** 上個月重新定稿後金額變了、這裡還是舊的（後端 carry_stale）：定稿前提醒，不擋 */
export function staleCarries(data) {
  return data && data.status !== '定稿' && Array.isArray(data.carry_stale) ? data.carry_stale : [];
}

/** 定稿時還沒有金額的科目：ask＝要一項一項勾的；rest＝從來沒填過，一次確認 */
export function finalizeLists(data, accounts) {
  const ask = missingIds(data, accounts, '', '9');   // 定稿當下系統還沒帶入的也要問
  const pending = (data.result && data.result.pending) || [];
  return { ask, rest: pending.filter((id) => ask.indexOf(id) === -1) };
}
