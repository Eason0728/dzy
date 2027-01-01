/**
 * modules/pnl/views/inventory-lib.js — 「庫存盤點」頁的純函式（不碰 DOM，node 可直接測）
 * 金額一律用後端 getInventory／saveInventory 回的（品項金額、分類合計、各組上月／本月），這裡只排版、轉文字、組匯出表。
 * 規則（主管定案 ~/加盟名單平台/_brain_out/pnl-inventory/decisions.md）：
 *   總部／央廚自己盤；門市由門市營運的「完成盤點」帶入、這裡只能看。分類金額跟上月差超過 30% 標黃（只提醒）。
 */
'use strict';

import { parseAmount, cellText } from './month-lib.js';

/** 數量／單價格子：空白＝沒盤（null）；其餘照本月損益的輸入規則（千分位、全形都收，負數擋），小數最多 4 位 */
export function parseQty(text, what) {
  const v = parseAmount(text);
  if (v.empty) return { value: null };
  if (v.error) return { error: (what || '數量') + v.error.replace(/^請輸入數字$/, '要是數字') };
  if ((String(v.amount).split('.')[1] || '').length > 4) return { error: (what || '數量') + '最多 4 位小數' };
  return { value: v.amount };
}

/** 總部下拉選單要列的「組」：只列已有的一組（kind pair）；可新建一組的科目（kind new）一律不列。
 *  例外：這個分類現在算到的（cur）就是 kind new 的科目（舊資料）→ 只留它自己，避免選單空掉。 */
export function visibleOptions(options, cur) {
  return (options || []).filter((o) => o.kind !== 'new' || (!!cur && o.acc_id === cur));
}

/** ISO 時間 → 台北 'YYYY-MM-DD HH:mm'（壞值回 ''） */
export function taipeiTime(iso) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') : '';
}

/** 數量顯示（最多 4 位小數，不補零） */
export function qtyText(n) {
  return typeof n === 'number' && isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '';
}

/** 分類跟上月比：{text, warn}；上月沒盤或這個月還沒盤＝不比 */
export function diffInfo(cat) {
  if (!cat || !cat.counted || typeof cat.prev_total !== 'number') return { text: '', warn: false };
  if (cat.prev_total === 0) return { text: '上月 0', warn: false };
  const pct = Math.round((cat.total - cat.prev_total) / cat.prev_total * 100);
  return { text: '上月 ' + cellText(cat.prev_total) + '，' + (pct > 0 ? '+' : '') + pct + '%', warn: cat.diff_warn === true };
}

/** 一組的上月格：金額或說明（上月尚未定稿、第一次使用…） */
export function lastText(g) {
  if (typeof g.last_amount === 'number') return cellText(g.last_amount) + (g.last_estimate ? '（估計值）' : g.last_source === '期初' ? '（期初）' : '');
  return g.last_note || '—';
}

/** 後端收得了估計值（舊版沒有 can_estimate，填了會存不進去或沒標上）→ 才畫估計值的欄位 */
export function canEstimate(s) { return !!(s && s.can_estimate === true); }

/** 估計值存檔後，回來的這一組真的有標上才算成功；沒標上回要顯示的話。field＝last_estimate（上月格）｜now_estimate（本月格） */
export function estimateMissing(s, nowId, field) {
  const g = ((s && s.groups) || []).filter((x) => x.now_id === nowId)[0];
  return g && g[field] ? '' : '金額可能存了，但沒有標成估計值，請重新整理再試一次';
}

/** 頁首狀態一句話 */
export function statusLine(s) {
  if (!s) return '';
  if (s.status === '定稿') return '已定稿：數字鎖住，要改請管理者到本月損益解除定稿';
  if (s.mode === 'hq' && s.template_from && !s.materialized) return '沿用 ' + s.template_from + ' 的分類與品項（單價照舊、數量空白），填了數量就存';
  return '';
}

/** 門市分類：對到哪裡 */
export function storeCatTarget(c) {
  if (!c.acc_id) return '不計入';
  return c.acc_name + (c.auto ? '（自動配對）' : '');
}

/**
 * 匯出／列印用的表（二維陣列）。總部：每個分類一段（品名、單位、單價、數量、金額、備註）＋小計；最後各組上月／本月。
 * 門市：營運系統的商品類別金額＋對到哪一組。數字留數字型別（Excel 可以再加總）。
 */
export function exportRows(s, unitName) {
  const out = [['庫存盤點', unitName || s.store_id, s.month, s.status === '定稿' ? '已定稿' : '未定稿']];
  if (s.mode === 'store') {
    out.push([]);
    out.push(['營運工具完成盤點', (s.store && s.store.finish && s.store.finish.at) || '本月尚未完成盤點']);
    out.push(['商品類別', '金額', '算到']);
    (s.cats || []).forEach((c) => out.push([c.name, c.total, storeCatTarget(c)]));
  } else {
    (s.cats || []).forEach((c) => {
      out.push([]);
      out.push([c.name, '算到 ' + c.acc_name]);
      out.push(['品名', '單位', '單價', '數量', '金額', '備註']);
      c.items.forEach((it) => out.push([it.name, it.unit || '', it.price, it.qty === null ? '' : it.qty, it.amount === null ? '' : it.amount, it.note || '']));
      out.push(['小計', '', '', '', c.counted ? c.total : '', diffInfo(c).text]);
    });
  }
  out.push([]);
  out.push(['損益科目', '上月庫存盤點', '本月庫存盤點']);
  (s.groups || []).forEach((g) => out.push([g.name, typeof g.last_amount === 'number' ? g.last_amount : lastText(g), g.counted ? g.now_amount : typeof g.now_estimate === 'number' ? g.now_estimate : '',
    ...(g.last_estimate || typeof g.now_estimate === 'number' ? [(g.last_estimate ? '上月' : '') + (g.last_estimate && typeof g.now_estimate === 'number' ? '、' : '') + (typeof g.now_estimate === 'number' ? '本月' : '') + '是估計值'] : [])]));
  if (typeof s.total === 'number') out.push(['合計', '', s.total]);
  return out;
}

/** 檔名：庫存盤點_<單位>_<月份>.xlsx（拿掉檔名不能用的字） */
export function exportFilename(unitName, month) {
  return ('庫存盤點_' + String(unitName || '') + '_' + month).replace(/[\\/:*?"<>|\s]+/g, '_') + '.xlsx';
}

/** 重新抓取排隊後：工作結束了沒（done／fail）；sinceAt＝按下去的時間，舊工作不算 */
export function jobFinished(job, sinceAt) {
  if (!job || !/^(done|fail)$/.test(job.status)) return false;
  return !sinceAt || String(job.at || '') >= sinceAt;
}
