/**
 * modules/schedule/manifest.js — 排班管理（營運系統自動排班 ?only=schedule，營運系統 docs/autoschedule/hr-move-spec.md §5）
 * 看得到的人＝能排班的人（platform.sched：店長同等職、人資主管、管理員；2026-10-24 Eason）；能排、能鎖定由營運系統依 scheduleAdmin 決定，其他人唯讀。
 * 首頁提醒（alerts／badge）走代轉通道 schedule（hr-move-spec §5）。
 */
'use strict';

export default {
  id: 'schedule',
  ns: 'schedule',         // 首頁待辦走代轉通道 schedule（2026-10-24，hr-move-spec §5）；embed 換入場券仍依模組 id 走平台後端
  backend: 'schedule',
  name: '排班管理',
  desc: '四週變形排班、鎖定後送 LINE 班表',
  icon: 'schedule',
  work: 'people',              // 手機「功能」頁的工作分類（platform/config.js WORK_GROUPS）
  openReturn: true,            // 沒有這個選單的人，營運系統 ?only=duty／schedule 的登入導回照做（embed.js returnOnly，2026-12-24）
  keepAlive: 30 * 60 * 1000,   // 同考勤管理：切走後保留 30 分鐘不重載
  dept: 'hr',
  requires: ['platform.sched'],
  // 頁頂分頁＝營運系統自動排班送來的四個分頁（班表／指定與需求／同仁／班別與設定；platform/tabs.js）
  dynamicTabs: true,
  views: [
    { id: 'main', name: '排班管理', requires: ['platform.sched'] }
  ],
  entry: () => import('./index.js')
};
