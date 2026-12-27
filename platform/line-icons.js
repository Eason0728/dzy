/**
 * platform/line-icons.js — 手機版單色線條圖示（2026-12-23 手機版 A 版；docs/mobile-v2/spec.md「A 版」一節）。
 *
 * 純資料＋純函式（node 測試直接 import）。只給手機（≤860px）用；電腦版照舊是 assets/icons/*.png 彩色圖示。
 * 全部同一套畫法：24×24、描邊、線寬 1.75、圓端圓角、currentColor（顏色由 CSS 給），線寬寫在 svgOf()，單顆圖示不自己指定。
 *
 * 找圖示的順序（iconName）：'<模組>/<分頁>' → '<分頁>' → 預設圖示。分頁列由嵌入頁傳來的模組（考勤、排班、營運工具、貨單核對）
 * 之後多了新分頁，沒有登記也會有預設圖示，不會空白。要補圖示：在 ICONS 畫一顆、在 VIEW_ICONS 加一行。
 */
'use strict';

const P = (...ds) => ds.map((d) => `<path d="${d}"/>`).join('');
const C = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
const R = (x, y, w, h, rx) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
const DOC = P('M6 3h8l4 4v14H6z', 'M14 3v4h4');
const CAL = R(4, 5, 16, 16, 2) + P('M4 10h16', 'M8 3v4', 'M16 3v4');
const CLIP = R(5, 5, 14, 16, 2) + P('M9 3h6v4H9z');
const SHOP = P('M4 4h16l1 5a2.6 2.6 0 0 1-4.5 1.7a3 3 0 0 1-4.5 0a3 3 0 0 1-4.5 0A2.6 2.6 0 0 1 3 9z', 'M5 11.5V20h14v-8.5');

/** 圖示名稱 → 24×24 的 SVG 內容（只有形狀，不含顏色與線寬） */
export const ICONS = {
  // 預設：沒有登記的項目都用這顆
  default: R(4, 4, 16, 16, 3) + P('M8 9h8', 'M8 13h8', 'M8 17h4'),
  // 介面
  back: P('M15 5l-7 7l7 7'),
  go: P('M9 5l7 7l-7 7'),
  search: C(11, 11, 7) + P('M16 16l5 5'),
  link: P('M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'),
  home: P('M4 11l8-7l8 7v9h-5.5v-6h-5v6H4z'),
  helmet: P('M5 15a7 7 0 0 1 14 0', 'M3 15h18v3.5H3z', 'M10 8.4V12', 'M14 8.4V12'),
  wrench: P('M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z'),
  folder: P('M3 6.5h6l2 2.5h10v10.5H3z', 'M7.5 14h9'),
  grid: R(4, 4, 6.5, 6.5, 1) + R(13.5, 4, 6.5, 6.5, 1) + R(4, 13.5, 6.5, 6.5, 1) + R(13.5, 13.5, 6.5, 6.5, 1),
  check: P('M4 13l5 5L20 7'),
  person: C(12, 8, 4) + P('M4.5 21c.6-4.5 3.5-6.5 7.5-6.5s6.9 2 7.5 6.5'),
  // 內容
  people: C(9, 8, 3.5) + P('M2.5 20c.4-4 2.8-6 6.5-6s6.1 2 6.5 6', 'M15.5 4.8a3.5 3.5 0 0 1 0 6.4', 'M17.5 14.4c2.3.7 3.7 2.5 4 5.6'),
  personadd: C(10, 8, 4) + P('M3 21c.5-4.5 3-6.5 7-6.5c1.5 0 2.8.3 3.9.9', 'M18 14v6', 'M15 17h6'),
  personcheck: C(10, 8, 4) + P('M3 21c.5-4.5 3-6.5 7-6.5c1.2 0 2.2.2 3.1.5', 'M14.5 18l2.3 2.3L21 16'),
  clock: C(12, 12, 8.5) + P('M12 7v5l3 2.5'),
  history: P('M4 5v5h5', 'M4.6 9.6A8.3 8.3 0 1 1 4 14', 'M12 8v4.5l3 2'),
  calendar: CAL,
  calendarcheck: CAL + P('M8.5 15.5l2.5 2.3l4.5-4.3'),
  calendarperson: CAL + C(12, 14, 1.8) + P('M8.7 19c.3-1.9 1.5-2.7 3.3-2.7s3 .8 3.3 2.7'),
  calendarx: CAL + P('M9.5 13.5l5 5', 'M14.5 13.5l-5 5'),
  money: R(3, 6, 18, 12, 2) + C(12, 12, 2.5) + P('M6.5 12h.01', 'M17.5 12h.01'),
  star: P('M12 3.5l2.6 5.4l5.9.8l-4.3 4.1l1 5.9L12 16.9l-5.2 2.8l1-5.9L3.5 9.7l5.9-.8z'),
  bed: P('M3 6v13', 'M3 16h18', 'M21 19v-6a3 3 0 0 0-3-3h-8v6', 'M3 12h7'),
  box: P('M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5l8-4.5', 'M12 12v9'),
  list: P('M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'),
  shop: SHOP + P('M10 20v-5h4v5'),
  shopgear: SHOP + P('M9 16h6', 'M12 13.5v5'),
  plan: R(4, 4, 16, 16, 2) + P('M4 9h16', 'M8 13h8', 'M8 16.5h5'),
  doc: DOC + P('M9.5 12h5', 'M9.5 16h5'),
  docplus: DOC + P('M12 11v6', 'M9 14h6'),
  doccheck: DOC + P('M9 14.5l2.2 2l3.8-4'),
  docsearch: P('M18 11V7l-4-4H6v18h5', 'M14 3v4h4') + C(16, 16.5, 3) + P('M18.3 18.8L21 21.5'),
  report: R(5, 3, 14, 18, 2) + P('M9 8h6', 'M9 12h6', 'M9 16h4'),
  receipt: P('M6 3h12v18l-2-1.5l-2 1.5l-2-1.5L10 21l-2-1.5L6 21z', 'M9.5 8h5', 'M9.5 12h5'),
  receiptcheck: P('M6 3h12v18l-2-1.5l-2 1.5l-2-1.5L10 21l-2-1.5L6 21z', 'M9.3 10.5l2 2l3.5-3.8'),
  swap: P('M4 8h15', 'M15.5 4.5L19 8l-3.5 3.5', 'M20 16H5', 'M8.5 12.5L5 16l3.5 3.5'),
  chart: P('M4 4v16h16', 'M8.5 16v-4', 'M12.5 16V8', 'M16.5 16v-6'),
  trend: P('M4 4v16h16', 'M7.5 15l4-4.5l3 2.5L20 7', 'M16 7h4v4'),
  pie: P('M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z', 'M15.5 3.9a8.5 8.5 0 0 1 4.6 4.6h-4.6z'),
  bank: P('M3.5 9.5L12 4l8.5 5.5z', 'M6 13v4.5', 'M10 13v4.5', 'M14 13v4.5', 'M18 13v4.5', 'M4 20.5h16'),
  book: P('M12 6.5C10 5 7 4.5 4 5v13.5c3-.5 6 0 8 1.5c2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z', 'M12 6.5V20'),
  chat: P('M4 5h16v11h-8l-4.5 4v-4H4z', 'M9 10.5h.01', 'M12 10.5h.01', 'M15 10.5h.01'),
  question: C(12, 12, 8.5) + P('M9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 1.9', 'M12 16.7h.01'),
  key: C(7.5, 12, 3.5) + P('M11 12h10', 'M17 12v3.5', 'M20.5 12v2.5'),
  shield: P('M12 3l7.5 3v5.5c0 4.5-3 8-7.5 9.5c-4.5-1.5-7.5-5-7.5-9.5V6z', 'M9 12l2.2 2.2L15 10'),
  sliders: P('M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9') + C(15, 7, 2) + C(9, 17, 2),
  tag: P('M4 4h8l8.5 8.5l-8 8L4 12z', 'M8.5 8.5h.01'),
  horn: P('M4 10v4h3l9 4.5v-13L7 10z', 'M19 9.5v5', 'M8 14.5V19h2.5v-3.2'),
  pencil: P('M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z', 'M13.5 7l3.5 3.5'),
  inbox: P('M4 5h16v14H4z', 'M4 13h4.5l1.5 2.5h4l1.5-2.5H20'),
  qr: R(4, 4, 6, 6, 1) + R(14, 4, 6, 6, 1) + R(4, 14, 6, 6, 1) + P('M14 14h2.5v2.5', 'M20 14v2', 'M14 20h2.5', 'M20 19v1h-1'),
  phone: R(7, 3, 10, 18, 2) + P('M11 18h2'),
  trash: P('M4.5 7h15', 'M9.5 7V4h5v3', 'M6.5 7l1 13.5h9l1-13.5', 'M10.5 11v5.5', 'M13.5 11v5.5'),
  board: R(3, 4, 18, 12, 2) + P('M7 8.5h6', 'M7 12h10', 'M12 16v4', 'M8 20h8'),
  clipcheck: CLIP + P('M8.8 14l2.3 2.3l4.2-4.5'),
  cliplist: CLIP + P('M9 12h6', 'M9 16h6'),
  truck: P('M3 6h11v11H3z', 'M14 10h4l3 3.5V17h-7z') + C(7.5, 18, 2) + C(17, 18, 2),
  lock: R(5, 11, 14, 10, 2) + P('M8 11V8a4 4 0 0 1 8 0v3', 'M12 15v2'),
  download: P('M12 4v11', 'M7.5 11l4.5 4.5l4.5-4.5', 'M4 20h16'),
  upload: P('M12 16V5', 'M7.5 9L12 4.5L16.5 9', 'M4 20h16'),
  repeat: P('M5 11V9a3 3 0 0 1 3-3h11', 'M16 3l3 3l-3 3', 'M19 13v2a3 3 0 0 1-3 3H5', 'M8 21l-3-3l3-3'),
  pin: P('M12 21s-7-6.3-7-11.3a7 7 0 0 1 14 0C19 14.7 12 21 12 21z') + C(12, 9.7, 2.5),
  warn: P('M12 4l9 16H3z', 'M12 10v4.5', 'M12 17.3h.01'),
  bell: P('M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15z', 'M10.5 21h3'),
  medal: C(12, 9, 5) + P('M8.8 13L7.5 21l4.5-2.5l4.5 2.5l-1.3-8'),
  gauge: P('M4.5 18.5a9 9 0 1 1 15 0', 'M12 14l4-4.5') + C(12, 14, 1.2),
  door: P('M6 21V4h12v17', 'M3.5 21h17', 'M14.5 12.5h.01'),
  card: R(3, 5, 18, 14, 2) + C(8.5, 11, 2) + P('M5.5 16c.3-1.6 1.3-2.3 3-2.3s2.7.7 3 2.3', 'M14.5 10h4', 'M14.5 14h4'),
  calc: R(5, 3, 14, 18, 2) + P('M8.5 7.5h7', 'M8.7 12h.01', 'M12 12h.01', 'M15.3 12h.01', 'M8.7 16.5h.01', 'M12 16.5h.01', 'M15.3 16.5h.01')
};

/** 模組 id → 圖示（功能頁、首頁與待處理每一列用） */
export const MODULE_ICONS = {
  'ai-help': 'chat', approvals: 'doc', attendance: 'clock', 'audit-ops': 'list', 'audit-stock': 'box', bulletin: 'horn',
  cashbook: 'money', dorm: 'bed', eval: 'star', inspection: 'clipcheck', me: 'person', mktplan: 'plan', payroll: 'calc',
  perms: 'shield', pnl: 'chart', purchase: 'receipt', remit: 'bank', schedule: 'calendar', staff: 'people', storeops: 'shop',
  'transfer-fin': 'swap', users: 'key',
  'eng-newstore': 'helmet', 'eng-docs': 'folder', 'eng-repair': 'wrench', 'eng-fees': 'receiptcheck', 'eng-equip': 'gauge'
};

/** 分頁 → 圖示。鍵是 '<模組>/<分頁>'；同一個分頁 id 在不同模組都一樣時可以只寫 '<分頁>' */
export const VIEW_ICONS = {
  // 工程部門
  'eng-newstore/projects': 'helmet', 'eng-newstore/todo': 'clipcheck', 'eng-newstore/tpl': 'cliplist', 'eng-newstore/hvtpl': 'door', 'eng-docs/stores': 'folder', 'eng-repair/tickets': 'wrench', 'eng-repair/vendors': 'people',
  'eng-fees/fees': 'money', 'eng-fees/stmts': 'receiptcheck', 'eng-fees/prices': 'tag',
  'eng-equip/stores': 'shop', 'eng-equip/due': 'bell',
  // 小幫手管理
  'ai-help/pending': 'question', 'ai-help/kb': 'book', 'ai-help/usage': 'chart',
  // 表單簽核
  'approvals/submit': 'docplus', 'approvals/mine': 'doc', 'approvals/sign': 'pencil', 'approvals/handle': 'inbox',
  'approvals/all': 'list', 'approvals/thr': 'shield', 'approvals/tcfg': 'sliders',
  // 考勤管理（營運系統 modules/duty）
  'attendance/main': 'clock', 'attendance/overview': 'chart', 'attendance/approve': 'clock', 'attendance/request': 'inbox',
  'attendance/summary': 'report', 'attendance/auditlog': 'history', 'attendance/qr': 'qr', 'attendance/device': 'phone',
  'attendance/roster': 'people', 'attendance/notice': 'horn',
  // 稽核兩支
  'audit-ops/overview': 'chart', 'audit-ops/fill': 'pencil', 'audit-ops/report': 'report', 'audit-ops/my': 'shop',
  'audit-stock/overview': 'chart', 'audit-stock/fill': 'pencil', 'audit-stock/report': 'report', 'audit-stock/analysis': 'search',
  'audit-stock/my': 'shop', 'audit-stock/stores': 'list',
  // 公告專區
  'bulletin/board': 'horn', 'bulletin/hist': 'history', 'bulletin/manage': 'sliders', 'bulletin/new': 'docplus',
  // 收支管理
  'cashbook/rows': 'list', 'cashbook/lock': 'lock', 'cashbook/export': 'download', 'cashbook/subjects': 'tag',
  // 宿舍合約
  'dorm/list': 'doc', 'dorm/handover': 'door',
  // 績效評核
  'eval/results': 'chart', 'eval/fill': 'pencil', 'eval/self': 'person', 'eval/mine': 'medal', 'eval/newbie': 'personadd', 'eval/settings': 'sliders',
  // 營運巡檢
  'inspection/list': 'cliplist', 'inspection/fill': 'clipcheck', 'inspection/bank': 'sliders',
  // 我的資料
  'me/profile': 'card', 'me/unit': 'phone', 'me/review': 'personcheck', 'me/team': 'people', 'me/clock': 'clock', 'me/settings': 'bell',
  // 年度計畫
  'mktplan/plan': 'plan',
  // 薪酬計算
  'payroll/dash': 'gauge', 'payroll/group': 'chart', 'payroll/emp': 'people', 'payroll/cfg': 'sliders', 'payroll/punch': 'clock',
  'payroll/att': 'calendarcheck', 'payroll/bonus': 'star', 'payroll/run': 'calc', 'payroll/slip': 'receipt', 'payroll/export': 'download',
  'payroll/attexp': 'report', 'payroll/oplog': 'history', 'payroll/guide': 'book',
  // 權限設定
  'perms/map': 'shield', 'perms/ex': 'key', 'perms/stores': 'shop', 'perms/audit': 'history',
  // 損益試算
  'pnl/month': 'report', 'pnl/inventory': 'box', 'pnl/dashboard': 'trend', 'pnl/settings': 'sliders',
  // 貨單核對（貨單辨識系統 web/js/common.js EMBED_TABS）
  'purchase/main': 'receipt', 'purchase/review': 'docsearch', 'purchase/confirmed': 'receiptcheck', 'purchase/failed': 'warn',
  'purchase/alerts': 'bell', 'purchase/price': 'trend', 'purchase/cost': 'pie', 'purchase/daily': 'calendar', 'purchase/items': 'tag', 'purchase/users': 'people',
  // 匯款清單
  'remit/list': 'bank', 'remit/recur': 'repeat', 'remit/salary': 'money', 'remit/vendors': 'truck', 'remit/accts': 'people',
  // 排班管理（營運系統 modules/schedule；go-* 是換到另一種排班的入口）
  'schedule/main': 'calendar', 'schedule/board': 'calendar', 'schedule/needs': 'calendarx', 'schedule/staff': 'people', 'schedule/shifts': 'clock',
  'schedule/locklog': 'lock', 'schedule/self': 'calendarperson', 'schedule/approve': 'calendarcheck', 'schedule/hqstaff': 'people',
  'schedule/fixed': 'calendar', 'schedule/fixedstaff': 'repeat', 'schedule/go-store': 'shop', 'schedule/go-hq': 'bank', 'schedule/go-cf': 'box',
  // 同仁名單
  'staff/list': 'people', 'staff/import': 'upload', 'staff/clockmap': 'clock', 'staff/regions': 'pin',
  // 營運工具（營運系統 web/js/registry.js MODULES＋首頁、本店同仁權限、後台管理）
  'storeops/main': 'shop', 'storeops/home': 'home', 'storeops/purchase': 'receipt', 'storeops/cashbook': 'money', 'storeops/duty': 'clock',
  'storeops/transfer': 'swap', 'storeops/loss': 'trash', 'storeops/inventory': 'box', 'storeops/board': 'board', 'storeops/schedule': 'calendar',
  'storeops/checklist': 'clipcheck', 'storeops/vorder': 'truck', 'storeops/staffperm': 'key', 'storeops/admin': 'sliders',
  // 調撥管理
  'transfer-fin/report': 'chart', 'transfer-fin/memory': 'box', 'transfer-fin/cats': 'tag',
  // 人員管理
  'users/list': 'people'
};

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** 模組的圖示名稱；沒登記＝預設 */
export function moduleIcon(moduleId) { return own(MODULE_ICONS, moduleId) ? MODULE_ICONS[moduleId] : 'default'; }

/** 某一項的圖示名稱；沒登記＝預設 */
export function viewIcon(moduleId, viewId) {
  const k = `${moduleId}/${viewId}`;
  if (own(VIEW_ICONS, k)) return VIEW_ICONS[k];
  return own(VIEW_ICONS, viewId) ? VIEW_ICONS[viewId] : 'default';
}

/** 圖示名稱 → 完整 <svg>（固定字串，沒有任何使用者資料，可以放 innerHTML） */
export function svgOf(name) {
  const body = own(ICONS, name) ? ICONS[name] : ICONS.default;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}
