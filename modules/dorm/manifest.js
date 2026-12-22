/**
 * modules/dorm/manifest.js — 宿舍合約模組 manifest（T3-2）
 *
 * 正本規格：docs/spec.md §4.5（manifest 格式與本期三模組摘要表，dorm 那一列：
 * ns='dorm', backend='dorm', 分頁 list／create／handover）、§4.1（代號與 ns／backend
 * 約束——backend 必須等於 ns）、§4.2（權限碼：dorm.read／dorm.write）。
 *
 * 本模組分頁：2026-12-22 起兩個（合約、退宿點交；陣列第一個 list 是預設分頁），建單表單由合約清單的
 * 「建立合約」按鈕打開（create 畫面本身沒動，index.js 的 VIEW_MOUNTERS 仍接著）。
 */
'use strict';

export default {
  id:      'dorm',                     // 4.1 格式，全系統唯一
  ns:      'dorm',                     // 權限命名空間
  backend: 'dorm',                     // 用哪一支後端／哪一組通行碼（須等於 ns）
  name:    '宿舍合約',                  // 顯示名，2–8 字
  desc:    '合約清單、建單與退宿點交',   // 卡片副標，一句話 ≤20 字
  icon:    'dorm',                     // 對應 assets/icons/dorm.svg
  work: 'people',              // 手機「功能」頁的工作分類（platform/config.js WORK_GROUPS）
  keepAlive: 30 * 60 * 1000,   // 切走後保留 30 分鐘（2026-10-21 Eason：不用最新狀態沒關係；登出管理系統時一起卸載）
  dept: 'hr',                    // 左側選單掛在哪個部門（platform/config.js DEPARTMENTS）
  requires: ['dorm.read', 'dorm.write'], // 任一符合即可進入本模組
  views: [                             // 模組內分頁；陣列第一個＝預設分頁
    { id: 'list',     name: '合約',     requires: ['dorm.read'] },
    { id: 'handover', name: '退宿點交', requires: ['dorm.write'] }
  ],
  // 2026-12-22 改外觀：「建立合約」從分頁改成合約清單工具列的藍色按鈕（開同一張建單表單）；
  // 舊網址 #/dorm/create 轉到清單並直接打開建單表單。
  viewAliases: { create: 'list?new=1' },
  entry: () => import('./index.js')    // 動態載入模組本體
};
