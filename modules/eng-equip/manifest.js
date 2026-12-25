/**
 * modules/eng-equip/manifest.js — 工程部門：設備與保養（第四批；資料來自後端 EngExt／EngEquip，規格 docs/eng/spec-batch2.md）
 * 試用期：只有系統管理者看得到卡片與分頁。GATE 用 platform.eng-trial——它不是權限碼（不進 PERM_GRANTABLE、不進權限設定畫面），
 * 任何角色都不會有，只有管理者的「*」讓前端 can() 為真；後端另有 not_open 擋住知道網址直接打的人。
 * 開放（管試過、清完測試資料、按「開始正式使用」之後）：GATE 改成 ['platform.eng-edit']，重跑 node tools/gen-preload.mjs 與
 * node tools/gen-aihelp-pages.mjs，前端部署＋同日平台後端更新（規格 6.6）。
 */
'use strict';

const GATE = ['platform.eng-trial'];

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
