/**
 * modules/eng-shared/data.js — 工程部門第一批「完工預覽」用的假資料。
 * 店名、人名、電話、金額全部虛構；今天固定當成 2026-12-24（consts.js）。正式版資料由平台後端提供。
 * 畫面檔不准 import 這一檔：只有 store.js 讀它（之後接後端就是換掉 store.js）。
 */
'use strict';


/** 一站：orig 原訂、plan 目前預計、done 實際完成（空＝還沒到）、late 這一站自己延了幾天、why 原因 */
const st = (orig, plan, done, late, why) => ({ orig, plan, done: done || '', late: late || 0, why: why || '' });
/** 一項待辦。離期限還有幾天由 store 依今天算，不手填 */
const td = (dept, text, due, done) => ({ dept, text, due, done: done || '' });

export const PROJECTS = [
  {
    id: 'P1', store: '示範竹北店', brand: '小辛辣', kind: '加盟店', pm: '示範工程師甲',
    owner: { name: '示範加盟主甲', phone: '0900-000-001' },
    budget: 2800000, billed: 1120000,
    stations: [
      st('11/03', '11/03', '11/03'),
      st('11/17', '11/17', '11/20', 3, '加盟主要求改吧台位置（變更單 01）'),
      st('11/24', '11/27', '11/27'),
      st('12/21', '12/29', '', 5, '排煙風管改道（變更單 03），等材料到'),
      st('01/09', '01/17'), st('01/16', '01/24'), st('01/27', '02/04'), st('01/29', '02/06')
    ],
    todos: [
      td('工程部', '水電圖送審', '11/15', '11/14'),
      td('工程部', '消防安檢申請', '12/28'),
      td('工程部', '瓦斯管線檢查', '01/05'),
      td('工程部', '招牌安裝', '01/10'),
      td('營運部', '店長人選確認', '12/15', '12/12'),
      td('營運部', '人員招募', '12/31'),
      td('營運部', 'POS 與外送平台開通', '01/08'),
      td('營運部', '教育訓練排程', '01/12'),
      td('採購部', '開店物料下單', '12/20'),
      td('採購部', '餐具與包材到貨確認', '01/15'),
      td('財務部', '加盟金入帳確認', '11/05', '11/04'),
      td('財務部', '發票機申請', '01/05'),
      td('行銷部', '開幕活動規劃', '01/15')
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
    budget: 2600000, billed: 2180000,
    stations: [
      st('10/06', '10/06', '10/06'), st('10/20', '10/20', '10/20'), st('10/27', '10/27', '10/27'), st('12/08', '12/08', '12/08'),
      st('12/26', '12/26'), st('12/29', '12/29'), st('01/06', '01/06'), st('01/09', '01/09')
    ],
    todos: [
      td('工程部', '消防安檢申請', '12/10', '12/09'),
      td('工程部', '點交缺失複查', '12/26'),
      td('營運部', '人員招募', '12/15', '12/14'),
      td('營運部', '教育訓練排程', '12/27'),
      td('採購部', '開店物料下單', '12/18', '12/17'),
      td('行銷部', '開幕活動規劃', '12/30')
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
        { item: '吧台檯面', text: '吧台檯面右側有刮痕', vendor: '示範木作行', due: '12/29', state: 'open' },
        { item: '製冰機', text: '製冰機排水管漏水', vendor: '示範水電行', due: '12/24', state: 'fixed', fixed: '12/23' }
      ]
    }
  },
  {
    id: 'P2', store: '示範南屯店', brand: '墨竹亭', kind: '加盟店', pm: '示範工程師甲',
    owner: { name: '示範加盟主丙', phone: '0900-000-003' },
    budget: 3200000, billed: 320000,
    stations: [
      st('12/08', '12/08', '12/08'), st('12/30', '12/30'), st('01/11', '01/11'), st('02/15', '02/15'),
      st('03/01', '03/01'), st('03/08', '03/08'), st('03/17', '03/17'), st('03/20', '03/20')
    ],
    todos: [
      td('工程部', '平面圖給加盟主確認', '12/27'),
      td('工程部', '水電圖送審', '01/05'),
      td('財務部', '加盟金入帳確認', '12/10', '12/09'),
      td('營運部', '店長人選確認', '01/20')
    ],
    changes: [], diary: [], handover: { state: 'todo', date: '03/01', items: [], defects: [] }
  },
  {
    id: 'P4', store: '示範永康店', brand: '一悟', kind: '直營店', pm: '示範工程師乙',
    owner: null,
    budget: 2400000, billed: 2370000,
    stations: ['08/25', '09/08', '09/15', '10/27', '11/14', '11/17', '11/25', '11/28'].map((d) => st(d, d, d)),
    todos: [td('工程部', '消防安檢申請', '10/30', '10/28'), td('營運部', '教育訓練排程', '11/15', '11/14')],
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
  { text: '平面圖給加盟主確認', dept: '工程部', st: '圖面定稿', dir: '前', days: 3 },
  { text: '水電圖送審', dept: '工程部', st: '進場施工', dir: '前', days: 7 },
  { text: '消防安檢申請', dept: '工程部', st: '點交', dir: '前', days: 20 },
  { text: '瓦斯管線檢查', dept: '工程部', st: '點交', dir: '前', days: 12 },
  { text: '招牌安裝', dept: '工程部', st: '點交', dir: '前', days: 7 },
  { text: '加盟金入帳確認', dept: '財務部', st: '簽約', dir: '後', days: 2 },
  { text: '發票機申請', dept: '財務部', st: '試營運', dir: '前', days: 30 },
  { text: '店長人選確認', dept: '營運部', st: '設備進場', dir: '前', days: 14 },
  { text: '人員招募', dept: '營運部', st: '教育訓練', dir: '前', days: 24 },
  { text: 'POS 與外送平台開通', dept: '營運部', st: '教育訓練', dir: '前', days: 16 },
  { text: '教育訓練排程', dept: '營運部', st: '教育訓練', dir: '前', days: 12 },
  { text: '開店物料下單', dept: '採購部', st: '設備進場', dir: '前', days: 9 },
  { text: '餐具與包材到貨確認', dept: '採購部', st: '教育訓練', dir: '前', days: 9 },
  { text: '開幕活動規劃', dept: '行銷部', st: '開幕', dir: '前', days: 22 }
];
