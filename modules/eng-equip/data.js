/**
 * modules/eng-equip/data.js — 設備與保養：每支後端 action 一個函式（參數名與規格 5.5 一致；形狀以 EngEquip.gs 為準）。
 * 讀取回資料（拿不到回 null，並把錯誤放在 lastError 讓畫面講白話）；寫入回 { ok, id, ver, dup, data } 或 { ok:false, code, error, field?, conflict?, current? }。
 * 寫入成功一律回整包（＝engEquipGet 的 data：equip、maints、repairs、repairN365）；engMaintAdd／engMaintVoid 的 id、ver 是保養那一筆的，另帶 maint。
 * 下次保養日、還剩幾天、狀態一律後端算；這裡只整理鍵，不做任何日期計算。
 */
'use strict';

import * as Api from '../eng-shared/ext-api.js';

export const FEAT = 'equip';

export let lastError = null;
const read = async (action, payload) => {
  const r = await Api.call(action, payload);
  lastError = r.ok ? null : r;
  return r.ok ? r.data : null;
};

/* ───────── 清冊上有沒有設備（保養到期頁是空的時候，分得出「還沒登記」跟「還沒到期」） ───────── */
// 讀別的清單時順便記住，不為了這件事每次多打後端；新增、報廢、恢復使用、清除／復原測試資料（Api.epochOf 會變）、離開模組之後重認
let known = null;   // { any, epoch }
const note = (any) => { known = { any, epoch: Api.epochOf() }; };
const fresh = () => !!known && known.epoch === Api.epochOf();
export const forgetKnown = () => { known = null; };
/** true＝清冊上一台使用中的設備都沒有；讀不到回 false（畫面照舊講「沒有要保養的」） */
export async function noEquip() {
  if (!fresh() && !(await listStores())) return false;
  return !known.any;
}

/* ───────── 讀取 ───────── */
/** 全部店：回 { stores[{siteKey,store,n,overdueN,soonN}], rows[] }（沒設備的店不在 stores 裡，畫面用 engExtMe.sites 補 0 台） */
export const listStores = async () => {
  const d = await read('engEquipList', {});
  if (d) note(!!(d.stores || []).length);
  return d;
};
/** 一家店：回 { rows[] }（含報廢的，畫面分開放）。site 可以是 U:… 或 P:…（後端會歸戶） */
export const listSite = async (site) => {
  const d = await read('engEquipList', { site, include_retired: true });
  if (d && (d.rows || []).some((r) => r.state === 'active')) note(true);
  return d;
};
/** 跨店到期：回 { stores, rows[] }，逾期在上、再來快到期，依下次保養日 */
export const listDue = async () => {
  const d = await read('engEquipList', { due: 'due' });
  if (d && (d.rows || []).length) note(true);
  return d;
};
/** 回 { id, ver, equip, maints[], repairs[], repairN365 } */
export const getEquip = (id) => read('engEquipGet', { id });
/** 這家店「使用中」的設備（報修表單挑設備用；報修單連設備只能連使用中的）。讀不到回 [] */
export async function activeOfSite(site) {
  const r = await Api.call('engEquipList', { site });
  return r.ok ? ((r.data && r.data.rows) || []).filter((x) => x.state === 'active') : [];
}
/** 報修詳情用：這台設備現在是不是還在用。讀不到（沒權限、被清掉）回 null */
export async function equipState(id) {
  const r = await Api.call('engEquipGet', { id });
  return r.ok && r.data && r.data.equip ? { id, state: r.data.equip.state, name: r.data.equip.name } : null;
}
/** 負責廠商、保養廠商可挑的名單：只有廠商功能（報修派工）開了才有；讀不到回 null（畫面就不出現這一格） */
export async function vendors() {
  const r = await Api.call('engVendorList', {});
  return r.ok ? ((r.data && r.data.rows) || []).filter((x) => x.state !== 'off') : null;
}

/* ───────── 寫入 ───────── */
/** 新增／報廢／恢復之後（不論成敗，斷線時不確定有沒有寫進去）重認清冊上有沒有設備 */
const changing = async (p) => { const r = await p; forgetKnown(); return r; };
/**
 * 新增或修改設備。v：{ id(EQ), ver?, site, cat, name, brand_model, installed_on, cycle_months(整數｜null), next_due, vendor_id, photos[], note }
 * 新增不帶 ver；修改一定要帶 ver。
 */
export const saveEquip = (v, reqId) => changing(Api.write('engEquipSave', Object.assign({
  id: v.id, site: v.site, cat: v.cat, name: v.name, brand_model: v.brand_model || '', installed_on: v.installed_on || '',
  cycle_months: v.cycle_months == null ? null : v.cycle_months, next_due: v.next_due || '', vendor_id: v.vendor_id || '', photos: v.photos || [], note: v.note || ''
}, v.ver != null ? { ver: v.ver } : {}), reqId));
/** 報廢（要寫原因）；back:true＝恢復使用 */
export const retireEquip = (id, ver, reason, reqId) => changing(Api.write('engEquipRetire', { id, ver, reason }, reqId));
export const restoreEquip = (id, ver, reqId) => changing(Api.write('engEquipRetire', { id, ver, back: true }, reqId));
/** 登錄保養。v：{ id(EN), equip_id, on, vendor_id?, note?, photos[], next_due?(自己指定) }；回整包＋maint */
export const addMaint = (v, reqId) => Api.write('engMaintAdd', Object.assign({ id: v.id, equip_id: v.equip_id, on: v.on, note: v.note || '', photos: v.photos || [] },
  v.vendor_id ? { vendor_id: v.vendor_id } : {}, v.next_due ? { next_due: v.next_due } : {}), reqId);
/** 作廢最近一次保養（id、ver 是那一筆保養的） */
export const voidMaint = (id, ver, reason, reqId) => Api.write('engMaintVoid', { id, ver, reason }, reqId);
