/**
 * modules/eng-equip/manifest.js — 工程部門：設備與保養（第四批；資料來自後端 EngExt／EngEquip，規格 docs/eng/spec-batch2.md）
 * 已開放給工程部：有 platform.eng-edit 的同仁與系統管理者看得到卡片與分頁；「開始正式使用」是另一道開關、由後端把關。
 * 改 GATE 要重跑 node tools/gen-preload.mjs 與 node tools/gen-aihelp-pages.mjs，先更新平台後端、再部署前端（規格 6.6）。
 */
'use strict';

const GATE = ['platform.eng-edit'];

export default {
  id: 'eng-equip',
  ns: 'platform',
  backend: 'platform',
  name: '設備與保養',
  desc: '各店設備清冊與保養到期',
  icon: 'eng-equip',
  work: 'store',
  dept: 'eng',
  requires: GATE,
  views: [
    { id: 'stores', name: '設備清冊', requires: GATE },
    { id: 'due', name: '保養到期', requires: GATE }
  ],
  entry: () => import('./index.js')
};
