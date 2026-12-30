/**
 * modules/eng-fees/manifest.js — 工程部門：加盟店費用與每月對帳單（第三批；資料來自後端 EngExt／EngFee，規格 docs/eng/spec-batch2.md）
 * 已開放給工程部：有 platform.eng-edit 的同仁與系統管理者看得到卡片與分頁；「開始正式使用」是另一道開關、由後端把關。
 * 改 GATE 要重跑 node tools/gen-preload.mjs 與 node tools/gen-aihelp-pages.mjs，先更新平台後端、再部署前端（規格 6.6）。
 */
'use strict';

const GATE = ['platform.eng-edit'];

export default {
  id: 'eng-fees',
  ns: 'platform',
  backend: 'platform',
  name: '加盟店費用',
  desc: '費用、簽回、每月對帳單',
  icon: 'eng-fees',
  work: 'store',
  dept: 'eng',
  requires: GATE,
  views: [
    { id: 'fees', name: '費用', requires: GATE },
    { id: 'stmts', name: '對帳單', requires: GATE },
    { id: 'prices', name: '單價表', requires: GATE }
  ],
  entry: () => import('./index.js')
};
