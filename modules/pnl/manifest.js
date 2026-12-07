/**
 * modules/pnl/manifest.js — 損益試算（2026-10-24，財務部門）。2026-11-05 起是原生四頁（docs/pnl-native/），不再嵌 mala-pnl.github.io。
 * 損益後端金鑰只放在 Mac mini 的 module_secrets（pnl/read、pnl/write），瀏覽器拿不到；每次讀寫都經平台代轉 /platform/proxy（ns pnl），
 * 由 proxyAuthorize_ 依 pnl.read／pnl.write／pnl.admin 放行並算出等級，損益後端用影子帳號沿用既有角色與可看門市規則。
 * 文件：docs/pnl-native/（原生化）；嵌入期的 docs/pnl-fin/ 保留作歷史。
 */
'use strict';

const ANY = ['pnl.read', 'pnl.write', 'pnl.admin'];
const ADMIN = ['pnl.admin'];

export default {
  id: 'pnl',
  ns: 'pnl',
  backend: 'pnl',
  name: '損益試算',
  desc: '各店每月損益、四大費用、待補與定稿',
  icon: 'pnl',
  work: 'money',               // 手機「功能」頁的工作分類（platform/config.js WORK_GROUPS）
  keepAlive: 30 * 60 * 1000,   // 切走後保留 30 分鐘不重載（比照薪酬管理；登出管理系統時一起卸載）
  dept: 'fin',
  requires: ANY,
  // 頁頂分頁（2026-12-04 由 9 個併成 3 個；2026-12-07 加庫存盤點）；要與 bridge.js PNL_PAGES 一致（test/pnl-module.test.mjs 比對）
  views: [
    { id: 'month', name: '本月損益', requires: ANY },
    { id: 'inventory', name: '庫存盤點', requires: ANY },   // 2026-12-07：總部／央廚自己盤、門市由門市營運帶入（views/inventory.js）
    { id: 'dashboard', name: '比較走勢', requires: ANY },
    { id: 'settings', name: '設定', requires: ADMIN }
  ],
  // 舊網址（書籤、以前的提醒）轉到新的位置
  viewAliases: { pending: 'month', food: 'month', labor: 'month', controllable: 'month', uncontrollable: 'month', revenue: 'month', import: 'month?tool=import' },
  entry: () => import('./index.js')
};
