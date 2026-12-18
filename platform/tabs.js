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


// ============================================================
// 分頁列：手機一排最多四個、其餘收進「⋯」＋右端連結（2026-12-19，主管同意「營運工具改外觀」第 2、4 點）
// 全部模組共用同一條分頁列，所以這裡只做純計算；畫面在 platform/shell.js renderViewNav。
// ============================================================

/** 手機（≤860px）分頁列一排最多放幾個分頁；超過的收進「⋯」 */
export const MOBILE_TABS_MAX = 4;

/**
 * items → 哪些收進「⋯」：{ over: 收進去的分頁, overActive: 目前分頁在裡面, overBadge: 裡面有待辦數字, overErr: 裡面有紅色（異常）數字 }
 * 只有 items 超過 max 個才收；剛好 max 個以內一個都不收。items 每個至少有 id；badge／err 可省略。
 */
export function splitTabs(items, curId, max = MOBILE_TABS_MAX) {
  const list = Array.isArray(items) ? items : [];
  const over = list.length > max ? list.slice(max) : [];
  return {
    over,
    overActive: over.some((t) => t && t.id === curId),
    overBadge: over.some((t) => t && t.badge > 0),
    overErr: over.some((t) => t && t.badge > 0 && t.err === true)
  };
}

/**
 * manifest.tabLink（選填）：分頁列最右邊的連結（營運工具的「在新分頁開啟」）。
 * { text: 1~12 字, href: https 網址（無帳密）}；不合格回 null（殼就不畫）。manifest 是殼自己打包的程式，不是 iframe 傳來的資料。
 */
export function tabLinkOf(manifest) {
  const l = manifest && manifest.tabLink;
  if (!l || typeof l !== 'object') return null;
  if (typeof l.text !== 'string' || !l.text.trim() || l.text.length > 12) return null;
  if (typeof l.href !== 'string' || l.href.length > 300 || /[\u0000- \\]/.test(l.href)) return null;
  let u;
  try { u = new URL(l.href); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  return { text: l.text.trim(), href: u.href };
}
