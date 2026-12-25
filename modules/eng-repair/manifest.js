/**
 * modules/eng-repair/manifest.js — 工程部門：報修派工與廠商（第二批；資料來自後端 EngExt／EngVendor／EngRepair，規格 docs/eng/spec-batch2.md）
 * 試用期：只有系統管理者看得到卡片與分頁。GATE 用 platform.eng-trial——它不是權限碼（不進 PERM_GRANTABLE、不進權限設定畫面），
 * 任何角色都不會有，只有管理者的「*」讓前端 can() 為真；後端另有 not_open 擋住知道網址直接打的人。
 * 開放（管試過、清完測試資料、按「開始正式使用」之後）：GATE 改成 ['platform.eng-edit']，重跑 node tools/gen-preload.mjs 與
 * node tools/gen-aihelp-pages.mjs，前端部署＋同日平台後端更新（規格 6.6）。
 */
'use strict';

const GATE = ['platform.eng-trial'];

export default {
  id: 'eng-repair',
  ns: 'platform',
  backend: 'platform',
  name: '報修派工',
  desc: '門市報修、派廠商、追進度',
  icon: 'eng-repair',
  work: 'store',
  dept: 'eng',
  requires: GATE,
  views: [
    { id: 'tickets', name: '報修單', requires: GATE },
    { id: 'vendors', name: '廠商', requires: GATE }
  ],
  entry: () => import('./index.js')
};
