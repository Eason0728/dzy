/**
 * platform/tabs.js — 動態分頁（2026-10-20，Eason：營運工具（原門市營運）的選單要跟模組名在同一列，且依人依店不同、帶待辦數字）
 *
 * manifest 選填 dynamicTabs: true 的模組，ctx 多一個 tabs(list)：模組把「這個人此刻有的分頁」交給殼，殼畫在頁頂分頁列。
 * 權限仍由 manifest.views[0].requires 守（進得了模組＝每個動態分頁都看得到；分頁內容該不該給，是被嵌入系統自己的事）。
 * 本檔是純函式（node 測試直接 import）：只收乾淨的資料，其他一律丟掉，不信任模組（模組資料多半來自 iframe）。
 */
'use strict';

export const TAB_ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const TABS_MAX = 20;
const NAME_MAX = 12;

/** badge 只收數字（布林 true 不能變 1；2026-10-29）：非 number／NaN／負數→0，小數無條件捨去。
 *  與 modules/<模組>/embed.js 的 badgeNum 逐字相同（模組不能 import 平台，各留一份；test/dynamic-tabs.test.mjs 比對本文）。 */
export function badgeNum(v) { return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0; }

/** list → [{id, name, badge, err}]；整個不合格回 null（殼就不更新）。重複 id 只留第一個。badge 上限 999。 */
export function sanitizeTabs(list) {
  if (!Array.isArray(list) || list.length > TABS_MAX) return null;
  const out = [];
  const seen = new Set();
  for (const t of list) {
    if (!t || typeof t !== 'object') continue;
    const id = t.id;
    if (typeof id !== 'string' || !TAB_ID_RE.test(id) || seen.has(id)) continue;
    const name = typeof t.name === 'string' ? t.name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '';
    if (!name) continue;
    const badge = Math.min(badgeNum(t.badge), 999);
    seen.add(id);
    out.push({ id, name, badge, err: t.err === true });
  }
  return out;
}

/** 動態分頁模組的目前分頁：網址上的（合格才收）→ 已知第一個分頁 → manifest 第一個分頁 */
export function pickDynamicView(viewId, tabs, fallbackId) {
  if (typeof viewId === 'string' && TAB_ID_RE.test(viewId)) return viewId;
  if (Array.isArray(tabs) && tabs.length) return tabs[0].id;
  return fallbackId;
}

/**
 * 首頁「待辦與異常」一列的目的分頁 id（2026-10-29 從 shell.js alertTarget 搬成純函式）。
 * item.view 不是字串（模組只是提醒，例如「部分門市暫時讀不到」）→ null＝只顯示、不給連結樣式、不導頁。
 * dynamicTabs 模組且 view 合格、進得了模組（views[0] 有權限）→ 直接該分頁。
 * 其他：view 對到有權限的分頁就用它；對不到或沒權限 → 退回模組第一個有權限的分頁（沒有就 null）。
 * permitted(view) 由殼提供（看 requires）。
 */
export function alertViewId(manifest, item, permitted) {
  if (!item || typeof item.view !== 'string') return null;
  const views = Array.isArray(manifest && manifest.views) ? manifest.views : [];
  if (manifest.dynamicTabs && TAB_ID_RE.test(item.view) && views[0] && permitted(views[0])) return item.view;
  const view = views.find((v) => v.id === item.view && permitted(v)) || views.find(permitted);
  return view ? view.id : null;
}

