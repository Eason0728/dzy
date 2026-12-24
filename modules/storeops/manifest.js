/**
 * modules/storeops/manifest.js — 營運工具（營運系統 mala-store-ops 嵌入，docs/approver/spec.md §2、§3 P5）
 * 營運系統是獨立系統（https://dzy-bulletin.github.io/dzy-store/，後端在 Mac mini），這裡只把它嵌進來並用入場券自動登入。
 * ns／backend 借用 platform（spec §4.1 backend＝ns）；requires platform.storeops＝後端衍生權限（StoreOps.gs storeOpsGate_，不寫進 roles；總開關 STORE_SSO_UNITS 空＝沒有；2026-12-24 起只開放品牌 mala／mzt 的門市與品牌辦公室，storeOpsScope_），
 * 能進哪些店、有哪些功能由營運系統後端向管理系統查身分決定。
 */
'use strict';

export default {
  id: 'storeops',
  ns: 'platform',
  backend: 'platform',
  name: '營運工具',
  desc: '貨單、現金收支、調撥、排班',
  icon: 'storeops',
  work: 'store',               // 手機「功能」頁的工作分類（platform/config.js WORK_GROUPS）
  openReturn: true,            // 沒有這個選單的人，營運系統 ?only=duty／schedule 的登入導回照做（embed.js returnOnly，2026-12-24）
  keepAlive: 30 * 60 * 1000,   // 切走後保留 30 分鐘不重載（2026-10-20 Eason；登出管理系統時一起卸載）
  dept: 'ops',
  requires: ['platform.storeops'],
  // 頁頂分頁＝營運系統送來的選單（platform/tabs.js）；views 只剩一個當進入權限的門
  dynamicTabs: true,
  // 「在新分頁開啟」畫在管理系統分頁列最右邊（2026-12-19；網址＝embed.js 的 STORE_BASE，test/tabbar-overflow.test.mjs 比對）
  tabLink: { text: '在新分頁開啟', href: 'https://dzy-bulletin.github.io/dzy-store/' },
  views: [
    { id: 'main', name: '營運工具', requires: ['platform.storeops'] }
  ],
  entry: () => import('./index.js')
};
