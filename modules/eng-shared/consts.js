/**
 * modules/eng-shared/consts.js — 不是資料、不會變的常數（站名、部門、工種、圖面分類…）。
 * 今天固定當成 2026-12-24：假資料的日期都是照這一天排的。正式版由後端給今天。
 */
'use strict';

export const TODAY = '12/24';
export const TODAY_TEXT = '12/24（四）';
export const STATIONS = ['簽約', '圖面定稿', '進場施工', '設備進場', '點交', '教育訓練', '試營運', '開幕'];
export const DEPTS = ['工程部', '營運部', '採購部', '財務部', '行銷部'];
export const TRADES = ['拆除', '泥作', '水電', '木作', '油漆', '空調', '消防', '設備', '清潔'];
export const DOC_CATS = ['平面圖', '水電圖', '消防安檢', '其他'];
export const BRANDS = ['小辛辣', '墨竹亭', '一悟'];
export const KINDS = ['加盟店', '直營店'];
export const VENDORS = ['示範水電行', '示範空調工程', '示範木作行', '示範鐵件行'];
export const ENGINEERS = ['示範工程師甲', '示範工程師乙'];
/** 變更單四步 */
export const CHANGE_STEPS = ['開單', '加盟主簽回', '通知廠商', '廠商完工'];
/** 「快到期」的門檻（天） */
export const SOON_DAYS = 7;
/** 上傳單檔上限（MB）。原型的暫定值，正式值由後端與雲端硬碟存法決定（未確認） */
export const MAX_UPLOAD_MB = 20;
