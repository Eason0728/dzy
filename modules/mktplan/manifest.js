/**
 * modules/mktplan/manifest.js — 年度計畫（行銷部門，2026-12-22）
 * 行銷同仁排每個品牌、每一年的 12 個月計畫（本月主軸、檔期／新品、執行細節、聯名進度、備註，每項分 W1–W4）。
 * 打平台後端（MktPlan.gs 的 mktplan* action），ns／backend＝platform。
 * 權限：platform.mktplan-view（查看）、platform.mktplan-edit（編輯，隱含查看）。兩個碼任一個有就看得到選單；
 * 真正能不能改一律後端判（mktplanMeta 回 can_edit），前端不拿權限碼自己猜。
 */
'use strict';

const ANY = ['platform.mktplan-view', 'platform.mktplan-edit'];

export default {
  id: 'mktplan',
  ns: 'platform',
  backend: 'platform',
  name: '年度計畫',
  desc: '品牌年度的主軸、活動與聯名計畫',
  icon: 'mktplan',
  work: 'store',               // 手機「功能」頁的工作分類（platform/config.js WORK_GROUPS）
  dept: 'marketing',
  keepAlive: 30 * 60 * 1000,   // 切走保留 30 分鐘（改到一半去看別的不會不見）
  requires: ANY,
  views: [
    { id: 'plan', name: '年度計畫', requires: ANY }
  ],
  entry: () => import('./index.js')
};
