/**
 * modules/eng-shared/data.js — 工程部門第一批「完工預覽」用的假資料。
 * 店名、人名、電話、金額全部虛構；今天固定當成 2026-12-24。正式版資料由平台後端提供。
 */
'use strict';

export const TODAY_LABEL = '12/24（四）';
export const STATIONS = ['簽約', '圖面定稿', '進場施工', '設備進場', '點交', '教育訓練', '試營運', '開幕'];
export const DEPTS = ['工程部', '營運部', '採購部', '財務部', '行銷部'];
export const TRADES = ['拆除', '泥作', '水電', '木作', '油漆', '空調', '消防', '設備', '清潔'];

/** 一站：orig 原訂、plan 目前預計、done 實際完成（空＝還沒到）、late 這一站自己延了幾天、why 原因 */
const st = (orig, plan, done, late, why) => ({ orig, plan, done: done || '', late: late || 0, why: why || '' });
/** 一項待辦：left＝離期限還有幾天（負數＝逾期） */
const td = (dept, text, due, left, done) => ({ dept, text, due, left, done: done || '' });

export const PROJECTS = [
  {
    id: 'P1', store: '示範竹北店', brand: '小辛辣', kind: '加盟店', pm: '示範工程師甲',
    owner: { name: '示範加盟主甲', phone: '0900-000-001' },
    budget: 2800000, billed: 1120000, late: 8, origOpen: '01/29', open: '02/06',
    stations: [
      st('11/03', '11/03', '11/03'),
      st('11/17', '11/17', '11/20', 3, '加盟主要求改吧台位置（變更單 01）'),
      st('11/24', '11/27', '11/27'),
      st('12/21', '12/29', '', 5, '排煙風管改道（變更單 03），等材料到'),
      st('01/09', '01/17'), st('01/16', '01/24'), st('01/27', '02/04'), st('01/29', '02/06')
    ],
    todos: [
      td('工程部', '水電圖送審', '11/15', 0, '11/14'),
      td('工程部', '消防安檢申請', '12/28', 4),
      td('工程部', '瓦斯管線檢查', '01/05', 12),
      td('工程部', '招牌安裝', '01/10', 17),
      td('營運部', '店長人選確認', '12/15', 0, '12/12'),
      td('營運部', '人員招募', '12/31', 7),
      td('營運部', 'POS 與外送平台開通', '01/08', 15),
      td('營運部', '教育訓練排程', '01/12', 19),
      td('採購部', '開店物料下單', '12/20', -4),
      td('採購部', '餐具與包材到貨確認', '01/15', 22),
      td('財務部', '加盟金入帳確認', '11/05', 0, '11/04'),
      td('財務部', '發票機申請', '01/05', 12),
      td('行銷部', '開幕活動規劃', '01/15', 22)
    ],
    changes: [
      { no: '04', title: '加裝一組冷藏展示櫃電源', amt: 38000, days: 0, state: 'wait', opened: '12/20', waitDays: 4, vendor: '示範水電行' },
      { no: '03', title: '排煙風管改道（避開樑）', amt: 52000, days: 5, state: 'work', opened: '12/19', signed: '12/22', vendor: '示範空調工程' },
      { no: '02', title: '取消後場一面隔間', amt: -14000, days: 0, state: 'done', opened: '11/28', signed: '11/30', vendor: '示範木作行', finished: '12/05' },
      { no: '01', title: '吧台位置改到入口右側', amt: 48000, days: 3, state: 'done', opened: '11/18', signed: '11/19', vendor: '示範木作行', finished: '12/08' }
    ],
    diary: [
      { date: '12/23（三）', by: '示範工程師甲', trades: ['空調', '木作'], text: '排煙風管改道第 2 天，天花板骨架完成約七成。', photos: 3, issue: '' },
      { date: '12/22（二）', by: '示範工程師甲', trades: ['空調'], text: '風管改道開工，舊管拆除完成。', photos: 2, issue: '原管線跟樑衝突，已開變更單 03，設備進場延到 12/29。' },
      { date: '12/21（一）', by: '示範工程師乙', trades: ['水電', '泥作'], text: '廚房地板防水完成，試水 24 小時。', photos: 4, issue: '' }
    ],
    handover: { state: 'todo', date: '01/17', items: [], defects: [] }
  },
  {
    id: 'P3', store: '示範中壢店', brand: '小辛辣', kind: '加盟店', pm: '示範工程師乙',
    owner: { name: '示範加盟主乙', phone: '0900-000-002' },
    budget: 2600000, billed: 2180000, late: 0, origOpen: '01/09', open: '01/09',
    stations: [
      st('10/06', '10/06', '10/06'), st('10/20', '10/20', '10/20'), st('10/27', '10/27', '10/27'), st('12/08', '12/08', '12/08'),
      st('12/26', '12/26'), st('12/29', '12/29'), st('01/06', '01/06'), st('01/09', '01/09')
    ],
    todos: [
      td('工程部', '消防安檢申請', '12/10', 0, '12/09'),
      td('工程部', '點交缺失複查', '12/26', 2),
      td('營運部', '人員招募', '12/15', 0, '12/14'),
      td('營運部', '教育訓練排程', '12/27', 3),
      td('採購部', '開店物料下單', '12/18', 0, '12/17'),
      td('行銷部', '開幕活動規劃', '12/30', 6)
    ],
    changes: [
      { no: '02', title: '廚房加一台製冰機（含給排水）', amt: 66000, days: 0, state: 'done', opened: '11/20', signed: '11/21', vendor: '示範水電行', finished: '12/02' },
      { no: '01', title: '外帶區加做層板與插座', amt: 58000, days: 0, state: 'done', opened: '11/05', signed: '11/07', vendor: '示範木作行', finished: '11/20' }
    ],
    diary: [
      { date: '12/23（三）', by: '示範工程師乙', trades: ['設備', '清潔'], text: '設備全數定位，開始點交前清潔。', photos: 5, issue: '' }
    ],
    handover: {
      state: 'doing', date: '12/26',
      items: [
        { area: '廚房設備', name: '排煙機', ok: true }, { area: '廚房設備', name: '四口爐台', ok: true },
        { area: '廚房設備', name: '冷藏工作台', ok: true }, { area: '廚房設備', name: '製冰機', ok: false, bad: true },
        { area: '廚房設備', name: '洗碗機', ok: false },
        { area: '水電消防', name: '濾水設備', ok: true }, { area: '水電消防', name: '滅火器與偵煙器', ok: true },
        { area: '水電消防', name: '緊急照明', ok: false },
        { area: '裝修', name: '吧台檯面', ok: false, bad: true }, { area: '裝修', name: '招牌燈箱', ok: true }
      ],
      defects: [
        { text: '吧台檯面右側有刮痕', vendor: '示範木作行', due: '12/29', state: 'open' },
        { text: '製冰機排水管漏水', vendor: '示範水電行', due: '12/24', state: 'fixed', fixed: '12/23' }
      ]
    }
  },
  {
    id: 'P2', store: '示範南屯店', brand: '墨竹亭', kind: '加盟店', pm: '示範工程師甲',
    owner: { name: '示範加盟主丙', phone: '0900-000-003' },
    budget: 3200000, billed: 320000, late: 0, origOpen: '03/20', open: '03/20',
    stations: [
      st('12/08', '12/08', '12/08'), st('12/30', '12/30'), st('01/11', '01/11'), st('02/15', '02/15'),
      st('03/01', '03/01'), st('03/08', '03/08'), st('03/17', '03/17'), st('03/20', '03/20')
    ],
    todos: [
      td('工程部', '平面圖給加盟主確認', '12/27', 3),
      td('工程部', '水電圖送審', '01/05', 12),
      td('財務部', '加盟金入帳確認', '12/10', 0, '12/09'),
      td('營運部', '店長人選確認', '01/20', 27)
    ],
    changes: [], diary: [], handover: { state: 'todo', date: '03/01', items: [], defects: [] }
  },
  {
    id: 'P4', store: '示範永康店', brand: '一悟', kind: '直營店', pm: '示範工程師乙',
    owner: null,
    budget: 2400000, billed: 2370000, late: 0, origOpen: '11/28', open: '11/28',
    stations: ['08/25', '09/08', '09/15', '10/27', '11/14', '11/17', '11/25', '11/28'].map((d) => st(d, d, d)),
    todos: [td('工程部', '消防安檢申請', '10/30', 0, '10/28'), td('營運部', '教育訓練排程', '11/15', 0, '11/14')],
    changes: [{ no: '01', title: '取消戶外座位區雨遮', amt: -30000, days: 0, state: 'done', opened: '09/20', signed: '09/22', vendor: '示範鐵件行', finished: '10/02' }],
    diary: [], handover: { state: 'done', date: '11/14', items: [], defects: [] }
  }
];

/** 文件圖面：每家店一個資料夾（含新店與既有門市） */
export const DOC_STORES = [
  { id: 'P1', store: '示範竹北店', brand: '小辛辣', note: '新店・施工中', files: 7, updated: '12/22' },
  { id: 'P3', store: '示範中壢店', brand: '小辛辣', note: '新店・點交中', files: 9, updated: '12/08' },
  { id: 'P2', store: '示範南屯店', brand: '墨竹亭', note: '新店・圖面確認中', files: 2, updated: '12/20' },
  { id: 'S1', store: '示範光復店', brand: '小辛辣', note: '營業中', files: 6, updated: '08/14' },
  { id: 'S2', store: '示範金山店', brand: '墨竹亭', note: '營業中', files: 5, updated: '05/02' },
  { id: 'S3', store: '示範六張犁店', brand: '墨竹亭', note: '營業中', files: 0, updated: '' }
];
export const DOC_CATS = ['平面圖', '水電圖', '消防安檢', '其他'];
export const DOC_FILES = [
  { cat: '平面圖', name: '平面配置圖', ver: 3, date: '12/02', by: '示範工程師甲', type: 'PDF', why: '吧台改到入口右側' },
  { cat: '平面圖', name: '天花板圖', ver: 2, date: '12/22', by: '示範工程師甲', type: 'PDF', why: '排煙風管改道' },
  { cat: '水電圖', name: '給排水圖', ver: 1, date: '11/14', by: '示範工程師乙', type: 'PDF', why: '' },
  { cat: '水電圖', name: '電力配置圖', ver: 2, date: '12/20', by: '示範工程師乙', type: 'PDF', why: '加冷藏展示櫃電源' },
  { cat: '消防安檢', name: '消防設備配置圖', ver: 1, date: '11/14', by: '示範工程師甲', type: 'PDF', why: '' },
  { cat: '其他', name: '現場丈量照片', ver: 1, date: '11/05', by: '示範工程師甲', type: '照片 12 張', why: '' },
  { cat: '其他', name: '租約影本', ver: 1, date: '11/03', by: '示範工程師甲', type: 'PDF', why: '' }
];

/** 開店檢核表範本：新專案建立時自動帶入，期限依「哪一站前幾天」算 */
export const TEMPLATE = [
  { text: '平面圖給加盟主確認', dept: '工程部', rule: '圖面定稿 前 3 天' },
  { text: '水電圖送審', dept: '工程部', rule: '進場施工 前 7 天' },
  { text: '消防安檢申請', dept: '工程部', rule: '點交 前 20 天' },
  { text: '瓦斯管線檢查', dept: '工程部', rule: '點交 前 12 天' },
  { text: '招牌安裝', dept: '工程部', rule: '點交 前 7 天' },
  { text: '加盟金入帳確認', dept: '財務部', rule: '簽約 後 2 天' },
  { text: '發票機申請', dept: '財務部', rule: '試營運 前 30 天' },
  { text: '店長人選確認', dept: '營運部', rule: '設備進場 前 14 天' },
  { text: '人員招募', dept: '營運部', rule: '教育訓練 前 24 天' },
  { text: 'POS 與外送平台開通', dept: '營運部', rule: '教育訓練 前 16 天' },
  { text: '教育訓練排程', dept: '營運部', rule: '教育訓練 前 12 天' },
  { text: '開店物料下單', dept: '採購部', rule: '設備進場 前 9 天' },
  { text: '餐具與包材到貨確認', dept: '採購部', rule: '教育訓練 前 9 天' },
  { text: '開幕活動規劃', dept: '行銷部', rule: '開幕 前 22 天' }
];

/** 三種身分看得到什麼（正式版由後端依權限裁切，這裡只是預覽） */
export const ROLES = {
  eng: { name: '工程部', edit: true, money: true, owner: true, tabs: ['progress', 'todo', 'changes', 'diary', 'handover', 'docs'] },
  ops: { name: '營運部', edit: false, money: false, owner: false, tabs: ['progress', 'todo'] },
  fin: { name: '財務部', edit: false, money: true, owner: false, tabs: ['budget'] }
};
export const TAB_NAMES = { progress: '進度', todo: '待辦', changes: '變更單', diary: '日誌', handover: '點交', docs: '圖面', budget: '預算與變更' };
