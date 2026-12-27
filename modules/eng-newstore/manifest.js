/**
 * modules/eng-newstore/manifest.js — 工程部門：新店工程（第一批；資料來自後端 Eng.gs，規格 docs/eng/spec.md）
 * 三種身分：eng-edit 工程部可修改全部／eng-ops 營運部只看進度與待辦／eng-fin 財務部只看預算與變更。
 * 分頁看不看得到只看這裡的 requires；真正回哪些欄位一律後端裁。
 */
'use strict';

const ANY = ['platform.eng-edit', 'platform.eng-ops', 'platform.eng-fin'];

export default {
  id: 'eng-newstore',
  ns: 'platform',
  backend: 'platform',
  name: '新店工程',
  desc: '新店進度、待辦、變更單、預算、日誌、點交',
  icon: 'eng-newstore',
  work: 'store',
  dept: 'eng',
  requires: ANY,
  views: [
    { id: 'projects', name: '新店專案', requires: ANY },
    { id: 'todo', name: '全部待辦', requires: ['platform.eng-edit', 'platform.eng-ops'] },
    { id: 'tpl', name: '檢核表範本', requires: ['platform.eng-edit'] },
    { id: 'hvtpl', name: '預設點交清單', requires: ['platform.eng-edit'] }
  ],
  entry: () => import('./index.js')
};
