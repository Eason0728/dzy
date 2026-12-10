/**
 * modules/storeops/index.js — 營運工具：把營運系統整頁嵌進內容區（iframe），並自動登入。
 * 握手與 return 導回都在 embed.js（與 modules/attendance/embed.js 逐字相同）。
 *
 * 首頁提醒（2026-12-10）：開收班巡檢（營運系統 mala-store-ops PR 500），**只實作 badge()、刻意不實作 alerts()**。
 *   原因（殼 platform/shell.js fillGroup，spec §4.6）：模組一旦有 alerts()，回空陣列＝「沒有待辦」、回 null／拋錯＝「暫時讀不到」，
 *   首頁「營運工具」那組就不再是原本的功能說明連結——同仁會誤以為營運系統（貨單等）都沒有待辦。
 *   只有 badge() 時：回 null＝跟沒實作一樣（顯示功能說明連結）、回 N＞0＝多一列「N 件待處理」（點了進營運工具）。
 *   所以：有巡檢提醒回件數；沒有提醒、沒開功能、端點失敗、營運系統還沒部署 PR 500（舊伺服器不認 ckAlerts）一律回 null。
 *   手機「你要處理的事」／待處理＝同一列「N 件待處理」；側邊欄數字＝N；「我的資料 → 設定」靠有 badge() 列出「營運工具」開關。
 *   讀取走代轉 ns attendance、action ckAlerts → 營運系統 POST /store/api/svc/att-alerts（body.action='ckAlerts'），
 *   平台 Auth.gs 比照 reqMine：任何有同仁編號的人只看自己的（subject 由平台決定）。
 *   上游 {ok, data:{items:[{code,name,kind:'todo'|'check'|'missed',level,text}], asOf}}：負責人看自己區域沒做完的、
 *   檢查人看等他檢查的、店長看本單位全部。
 *   純函式寫在本檔，不另開檔：多一個 import 就要重產 platform/preload-map.js（平台層檔案）。
 */
'use strict';

import { createEmbed } from './embed.js';

const embed = createEmbed({
  title: '營運工具',
  query: '',
  allowReturn: true,
  tabs: true,   // 營運系統的選單（依人依店、帶待辦數字）畫在管理系統頁頂，2026-10-20
  tip: '用管理系統帳號自動登入；店長與有權限的同仁會看到對應功能'
});

// ============================================================
// 開收班巡檢提醒：純函式
// ============================================================

const CK_KINDS = { todo: true, check: true, missed: true };

/**
 * ctx.api.call('attendance','ckAlerts') 的結果 → 上游 data（{items:[…]}）；ok:false／形狀不對回 null。
 * attendance 是代轉 ns，api.js transformResponse_ 把上游 {ok,data:{items}} 包成 r.data.data.items（同 modules/attendance/alerts.js unwrap）。
 */
export function unwrapCk(r) {
  if (!r || r.ok !== true || !r.data || typeof r.data !== 'object') return null;
  const d = r.data;
  if (Array.isArray(d.items)) return d;
  if (d.data && typeof d.data === 'object' && Array.isArray(d.data.items)) return d.data;
  return null;
}

/** 只留形狀正確的項目：kind 認得、text 是非空字串 */
function ckValidItems(data) {
  if (!data || !Array.isArray(data.items)) return [];
  return data.items.filter((it) => it && typeof it === 'object' && Object.prototype.hasOwnProperty.call(CK_KINDS, it.kind)
    && typeof it.text === 'string' && it.text.trim() !== '');
}

/** 上游 data → 件數；讀不到回 null，讀得到回件數（0＝沒有）。badge() 再把 0 換成 null */
export function toCkBadge(data) {
  if (!data || !Array.isArray(data.items)) return null;
  return ckValidItems(data).length;
}

// ============================================================
// 開收班巡檢提醒：讀取
// ============================================================

/** 讀巡檢提醒 → 上游 data（{items}）；讀不到（沒權限、沒設定、舊營運系統回「不認得的動作」、斷線、逾時、形狀不對）回 null */
function fetchCk(ctx) {
  return Promise.resolve().then(() => ctx.api.call('attendance', 'ckAlerts')).then(unwrapCk, () => null);
}

export default {
  ...embed,
  // 首頁那組、手機待處理、側邊欄數字：有巡檢提醒回件數；其餘一律 null（與沒實作 badge 時的畫面完全相同，見檔頭）
  async badge(ctx) {
    const n = toCkBadge(await fetchCk(ctx));
    return n && n > 0 ? n : null;
  }
};
