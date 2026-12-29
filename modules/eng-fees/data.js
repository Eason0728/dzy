/**
 * modules/eng-fees/data.js — 加盟店費用與對帳單：每支後端 action 一個函式（參數名與規格 5.4 一致；形狀以 EngFee.gs 為準）。
 * 讀取回資料（拿不到回 null，並把錯誤放在 lastError 讓畫面講白話）；寫入回 { ok, id, ver, dup, data } 或 { ok:false, code, error, field?, conflict?, current?, hits? }。
 * 金額、狀態、逾期天數一律後端算；這裡只整理鍵，不做任何加減。
 */
'use strict';

import * as Api from '../eng-shared/ext-api.js';

export const FEAT = 'fee';

export let lastError = null;
const read = async (action, payload) => {
  const r = await Api.call(action, payload);
  lastError = r.ok ? null : r;
  return r.ok ? r.data : null;
};

/* ───────── 讀取 ───────── */
/** 單價表：o：{ q?, cat?, at?, include_void? }。回 { at, items[{itemId,cat,name,unit,price,effFrom,priceId,next,active,history[],recent[],ver}], cats[] } */
export const listPrices = (o) => read('engPriceList', o || {});
/** 單價表裡的一個品項（用 include_void 讀全部版本再挑；沒有 engPriceGet） */
export async function getItem(itemId) {
  const d = await read('engPriceList', { include_void: true });
  if (!d) return null;
  const it = (d.items || []).find((x) => x.itemId === itemId) || null;
  if (!it) lastError = { ok: false, code: 'not_found', error: '找不到這個品項，或它已被清除' };
  return it ? { item: it, at: d.at } : null;
}
/** filter：draft／signed／billed／void／all（all 不含作廢）；o：{ site?, month? }。回 { counts, rows } */
export const listFees = (filter, o) => read('engFeeList', Object.assign({ filter: filter || 'all' }, o || {}));
/** 回 { id, ver, fee, repair, stmt } */
export const getFee = (id) => read('engFeeGet', { id });
/** o：{ month?, filter? }。回 { month, deadline, sum, rows } */
export const listStmts = (o) => read('engStmtList', o || {});
/** 回 { id, ver, stmt } */
export const getStmt = (id) => read('engStmtGet', { id });
/** 連到報修單用：只列這家店、沒作廢的報修單（報修功能沒開／沒初始化就回 []） */
export async function repairsOfSite(site) {
  const r = await Api.call('engRepairList', { filter: 'all', site });
  return r.ok ? ((r.data && r.data.rows) || []).filter((x) => x.state !== 'void') : [];
}

/* ───────── 單價表寫入 ───────── */
/** 新品項：v：{ id(EI), name, unit, cat?, price, eff_from, note? }（item_id＝本次 id） */
export const addItem = (v, reqId) => Api.write('engPriceSave', { id: v.id, item_id: v.id, name: v.name, unit: v.unit, cat: v.cat || '', price: v.price, eff_from: v.eff_from, note: v.note || '' }, reqId);
/** 改名稱、單位、分類（每個版本一起改）：item：engPriceList 的一個品項（帶它的 ver） */
export const renameItem = (item, v, reqId) => Api.write('engPriceSave', { id: item.itemId, item_id: item.itemId, ver: item.ver, name: v.name, unit: v.unit, cat: v.cat || '' }, reqId);
/** 調價（加一個新的價格版本）：v：{ id(EI), item_id, price, eff_from, note? } */
export const setPrice = (v, reqId) => Api.write('engPriceSet', { id: v.id, item_id: v.item_id, price: v.price, eff_from: v.eff_from, note: v.note || '' }, reqId);
/** 作廢某個價格版本（要帶那個版本的 id 與 ver，不是品項的） */
export const voidPrice = (id, ver, reason, reqId) => Api.write('engPriceVoid', { id, ver, reason }, reqId);

/* ───────── 費用寫入 ───────── */
/**
 * v：{ id(EF), ver?, site, title, fee_on, repair_id?, lines[{item_id?,name,unit,qty,price}], quote_files[], note? }
 * 新增不帶 ver；修改（只限等簽回）一定要帶 ver。
 */
export const saveFee = (v, reqId) => Api.write('engFeeSave', Object.assign({
  id: v.id, site: v.site, title: v.title, fee_on: v.fee_on, repair_id: v.repair_id || '', lines: v.lines, quote_files: v.quote_files || [], note: v.note || ''
}, v.ver != null ? { ver: v.ver } : {}), reqId);
/** 加盟主簽回：v：{ signed_on, files[] }（至少一個檔） */
export const signFee = (id, ver, v, reqId) => Api.write('engFeeSign', { id, ver, signed_on: v.signed_on, files: v.files || [] }, reqId);
export const voidFee = (id, ver, reason, reqId) => Api.write('engFeeVoid', { id, ver, reason }, reqId);

/* ───────── 對帳單寫入 ───────── */
/** 產生某月對帳單（全部店，或只這一家 site_key）。回 { month, created[], refreshed[], skipped[] } */
export const generate = (month, siteKey, reqId) => Api.write('engStmtGenerate', Object.assign({ month }, siteKey ? { site_key: siteKey } : {}), reqId);
export const confirmStmt = (id, ver, reqId) => Api.write('engStmtConfirm', { id, ver }, reqId);
export const voidStmt = (id, ver, reason, reqId) => Api.write('engStmtVoid', { id, ver, reason }, reqId);
/** 登錄付款：v：{ paid_on?, note? }（沒給付款日後端當今天） */
export const payStmt = (id, ver, v, reqId) => Api.write('engStmtPay', Object.assign({ id, ver, paid: true }, v && v.paid_on ? { paid_on: v.paid_on } : {}, v && v.note ? { note: v.note } : {}), reqId);
/** 撤回付款（要寫原因） */
export const unpayStmt = (id, ver, reason, reqId) => Api.write('engStmtPay', { id, ver, paid: false, reason }, reqId);
