/**
 * modules/eng-shared/consts.js — 不是資料、不會變的常數（站名、部門、工種、圖面分類…）。
 * 「今天」「站名」「部門」「工種」的正本在後端（engMe）；這裡只放畫面標籤用的固定字，engMe 回來的東西以後端為準。
 */
'use strict';

export const STATIONS = ['簽約', '圖面定稿', '進場施工', '設備進場', '點交', '教育訓練', '試營運', '開幕'];
export const DEPTS = ['工程部', '營運部', '採購部', '財務部', '行銷部'];
export const TRADES = ['拆除', '泥作', '水電', '木作', '油漆', '空調', '消防', '設備', '清潔'];
export const DOC_CATS = ['平面圖', '水電圖', '消防安檢', '其他'];
/** 品牌：值＝後端代號 */
export const BRANDS = [{ v: 'mala', text: '小辛辣' }, { v: 'mzt', text: '墨竹亭' }, { v: 'yiwu', text: '一悟' }];
export const KINDS = ['加盟店', '直營店'];
/** 變更單四步 */
export const CHANGE_STEPS = ['開單', '加盟主簽回', '通知廠商', '廠商完工'];
/** 「快到期」的分組門檻（天）：只用來把待辦分段顯示，跟後端 soonDays 同值 */
export const SOON_DAYS = 7;
/** 圖面分類：中文名 → 後端代號 */
export const DOC_CAT_CODES = { 平面圖: 'plan', 水電圖: 'mep', 消防安檢: 'fire', 其他: 'other' };
/** 上傳上限（位元組）：照片壓成 ≤180KB；PDF ≤20MB；後端 engMe.limits 有給就以它為準 */
export const LIMITS = { partBytes: 184320, photoMax: 184320, docMax: 20971520 };
/** 「簽回」白話：第一次出現的畫面（變更單頁、進度頁）各放一行小字 */
export const SIGN_HINT = '「簽回」＝加盟主簽好報價單，確認要做這筆變更。';
/** 第 5 站（點交）已標完成時，點交頁「加一項」那個位置改顯示這一句（後端也擋 station_done） */
export const HV_LOCK_MSG = '點交這一站已經標完成。要再加項目，請先到「進度」把這一站取消完成。';
/** 同上，已經打開「修改一項」表單時底部那一句（改、刪都會被擋） */
export const HV_LOCK_EDIT_MSG = '點交這一站已經標完成。要改或刪項目，請先到『進度』把這一站取消完成。';
/** 同上，「記一個點交缺失」表單底部那一句（判有問題也會被擋） */
export const HV_LOCK_DEFECT_MSG = '點交這一站已經標完成，要先取消完成才能再加';
/** 點交項目還有待修／等複查的缺失：不能刪（後端 has_open_defect 同一句） */
export const HV_OPEN_DEFECT_MSG = '這一項還有缺失沒處理完，要先把缺失複查通過，才能刪掉。';
/** 預設點交清單存檔時版本不合 */
export const HV_STALE_MSG = '清單剛被別人改過，已更新成最新的。你剛才的修改沒有存進去，請再改一次。';
/** 單店點交：修改／刪掉一項時撞到別人剛改過同一項，回點交頁最上面寫這一句 */
export const HV_ITEM_STALE_MSG = '這一項剛被別人改過，已更新成最新的。你剛才的修改沒有存進去，請再改一次。';
/** 預設點交清單最多幾項（後端 ENG_HV_MAX 同值） */
export const HV_MAX = 100;
/** 單店點交項目已滿（後端同一句） */
export const HV_FULL_MSG = `點交項目最多 ${HV_MAX} 項，要先刪掉不用的才能再加`;
/** 開幕（第 8 站）已標完成時，後端擋「取消第 1～7 站的完成」（opened_locked）的白話；前端把前面站的取消入口收起、改顯示這一句 */
export const OPENED_LOCK_MSG = '已經標開幕了，要先取消開幕才能改前面的站';
