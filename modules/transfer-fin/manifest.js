/**
 * modules/transfer-fin/manifest.js — 調撥管理（2026-10-24）：把調撥系統的會計頁（mala-transfer/report.html）嵌進財務部門。
 * 會計密碼只放在 Mac mini 的 module_secrets（transfer/write），瀏覽器拿不到；每次讀寫都經平台代轉 /platform/proxy（ns transfer），
 * 由後端 proxyAuthorize_ 依 transfer.write 放行，操作人也由平台依登入身分決定。
 */
'use strict';

export default {
  id: 'transfer-fin',
  ns: 'transfer',
  backend: 'transfer',
  name: '調撥管理',
  desc: '調撥總覽與月報、品項記憶、品項類別',
  icon: 'transfer',
  work: 'money',               // 手機「功能」頁的工作分類（platform/config.js WORK_GROUPS）
  keepAlive: 30 * 60 * 1000,   // 切走後保留 30 分鐘不重載（登出管理系統時一起卸載）
  dept: 'fin',
  requires: ['transfer.write'],
  // 分頁＝會計頁原本的分頁；要與 bridge.js TRANSFER_PAGES 一致（test/transfer-fin-module.test.mjs 比對）
  // 2026-12-22（財務三功能改外觀）：「月報」與「卡關總覽」合成第一個分頁「總覽」，id 仍叫 report（#/transfer-fin/report 舊連結照樣進總覽）
  views: [
    { id: 'report', name: '總覽', requires: ['transfer.write'] },
    { id: 'memory', name: '品項記憶', requires: ['transfer.write'] },
    { id: 'cats', name: '類別設定', requires: ['transfer.write'] }   // 2026-11-17：會計自訂品項類別
  ],
  viewAliases: { overview: 'report' },   // 舊網址 #/transfer-fin/overview（卡關總覽）轉到總覽；殼原本就支援，不動 platform/
  entry: () => import('./index.js')
};
