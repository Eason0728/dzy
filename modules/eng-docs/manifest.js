/**
 * modules/eng-docs/manifest.js — 工程部門：文件圖面（第一批；資料與檔案來自後端 Eng.gs／檔案庫）
 * 每家店一個資料夾：平面圖、水電圖、消防安檢；新版上傳時舊版保留。
 */
'use strict';

export default {
  id: 'eng-docs',
  ns: 'platform',
  backend: 'platform',
  name: '文件圖面',
  desc: '每家店的平面圖、水電圖、消防安檢',
  icon: 'eng-docs',
  work: 'store',
  dept: 'eng',
  requires: ['platform.eng-edit'],
  views: [{ id: 'stores', name: '門市圖面', requires: ['platform.eng-edit'] }],
  entry: () => import('./index.js')
};
