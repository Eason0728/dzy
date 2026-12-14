/**
 * modules/remit/manifest.js — 匯款清單（財務部門，2026-11-18 Eason；規格 docs/remit/progress.md）
 * 個人代墊照 docs/approvals/adv-matrix.md 的表簽完、單位請款照核決權限簽完再經財務部主管核准後，自動列進這裡「待出帳」；單位會計出帳後標記已匯款＝結案。
 * 也在這裡設定廠商銀行帳戶、各單位的會計。原生畫面，打平台後端（Approvals.gs 第 11 節），所以 ns／backend＝platform。
 * 權限碼 platform.remit（財務部門預設有、可在權限設定個別加人；不鎖碼）。
 * 2026-12-09：加「薪資」分頁（docs/remit-salary/progress.md）：薪資鎖定後每位同仁的實付，標記已匯款；要 platform.remit＋薪資門市權限，不推損益。
 * 2026-12-08：加「例行款」分頁（每月固定匯款自動排入）與匯款清單「＋ 新增匯款」；設定權限＝admin、財務部主管、該單位的單位會計（後端擋）。
 */
'use strict';

export default {
  id: 'remit',
  ns: 'platform',
  backend: 'platform',
  name: '匯款清單',
  desc: '代墊、請款、例行款的出帳與廠商帳戶',
  icon: 'remit',
  work: 'money',               // 手機「功能」頁的工作分類（platform/config.js WORK_GROUPS）
  keepAlive: 30 * 60 * 1000,   // 切走後保留 30 分鐘（同財務部門其他功能；登出時一起卸載）
  dept: 'fin',
  requires: ['platform.remit'],
  views: [
    { id: 'list', name: '匯款清單', requires: ['platform.remit'] },
    { id: 'recur', name: '例行款', requires: ['platform.remit'] },   // 2026-12-08 每月固定匯款
    { id: 'salary', name: '薪資', requires: ['platform.remit'] },   // 2026-12-09 已鎖定月份的同仁實付（另要薪資門市權限，後端擋；不推損益）
    { id: 'vendors', name: '廠商帳戶', requires: ['platform.remit'] },
    { id: 'accts', name: '單位會計', requires: ['platform.remit'] }
  ],
  entry: () => import('./index.js')
};
