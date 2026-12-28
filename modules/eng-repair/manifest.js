/**
 * modules/eng-repair/manifest.js — 工程部門：報修派工與廠商（第二批；資料來自後端 EngExt／EngVendor／EngRepair，規格 docs/eng/spec-batch2.md）
 * 已開放給工程部（主管 2026-12-28 試用後同意）：有 platform.eng-edit 的同仁與系統管理者看得到卡片與分頁。
 * 「開始正式使用」是另一道開關、由後端把關：管理者還沒按之前，工程部同仁點進來只看到「這個功能還在試用」，一筆資料都拿不到。
 * 改 GATE 要重跑 node tools/gen-preload.mjs 與 node tools/gen-aihelp-pages.mjs，先更新平台後端、再部署前端（規格 6.6）。
 */
'use strict';

const GATE = ['platform.eng-edit'];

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
