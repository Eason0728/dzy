/**
 * modules/eng-repair/data.js — 報修派工與廠商：每支後端 action 一個函式（參數名與規格 5.2、5.3 一致）。
 * 讀取回資料（拿不到回 null，並把錯誤放在 lastError 讓畫面講白話）；寫入回 { ok, id, ver, data } 或 { ok:false, code, error, field?, conflict?, current? }。
 * 狀態、天數、統計一律後端算；這裡只整理鍵，不做任何加減。
 */
'use strict';

import * as Api from '../eng-shared/ext-api.js';

export const FEAT = 'repair';
/** 五站的鍵與名稱（後端 stations 有給名稱就用後端的；這張只在畫面標籤用） */
export const STATES = ['wait', 'sent', 'doing', 'check', 'closed'];
export const STATE_NAME = { wait: '待處理', sent: '已派廠商', doing: '廠商處理中', check: '完工待確認', closed: '結案', void: '已作廢' };

export let lastError = null;
const read = async (action, payload) => {
  const r = await Api.call(action, payload);
  lastError = r.ok ? null : r;
  return r.ok ? r.data : null;
};

/** filter：open（預設）／closed／void／all。回 { counts, rows } */
export const listRepairs = (filter, extra) => read('engRepairList', Object.assign({ filter: filter || 'open' }, extra || {}));
/** 回 { repair, stations, timeline, vendor, docsLink } */
export const getRepair = (id) => read('engRepairGet', { id });
export const listVendors = (o) => read('engVendorList', o || {});
/** 回 { vendor, quotes, repairs } */
export const getVendor = (id) => read('engVendorGet', { id });

/* ───────── 報修單 ───────── */
/** v：{ id, site, title, detail, skill, urgent('1'｜''), reported_on, reporter, photos[檔號], equip_id?（第四批：同店、使用中的設備；沒選就不送） } */
export const createRepair = (v) => Api.write('engRepairCreate', Object.assign({
  id: v.id, site: v.site, title: v.title, detail: v.detail || '', skill: v.skill || '', urgent: v.urgent ? '1' : '',
  reported_on: v.reported_on, reporter: v.reporter || '', photos: v.photos || []
}, v.equip_id ? { equip_id: v.equip_id } : {}));
/** 「連到設備」可挑的：這家店使用中的設備（設備功能沒開、讀不到就回 []，表單只剩「不連」） */
export async function equipOfSite(site) {
  const r = await Api.call('engEquipList', { site });
  return r.ok ? ((r.data && r.data.rows) || []).filter((x) => x.state === 'active') : [];
}
/** 報修詳情用：連到的那台設備現在是什麼狀態（active／retired／void）；讀不到（設備功能沒開、這個人看不到、已被清掉）回 null */
export async function equipInfo(id) {
  const r = await Api.call('engEquipGet', { id });
  return r.ok && r.data && r.data.equip ? { id, name: r.data.equip.name, state: r.data.equip.state } : null;
}
/** changes：只放有改的欄位（site／title／detail／skill／urgent／reported_on／reporter） */
export const saveRepair = (id, ver, changes, reqId) => Api.write('engRepairSave', Object.assign({ id, ver }, changes), reqId);
/** to：sent／doing／check／closed；vendor_id 在目前沒有廠商時一定要給 */
export const stepRepair = (id, ver, v, reqId) => Api.write('engRepairStep', Object.assign({ id, ver, to: v.to }, v.on ? { on: v.on } : {}, v.vendor_id ? { vendor_id: v.vendor_id } : {}, v.note ? { note: v.note } : {}, v.photos && v.photos.length ? { photos: v.photos } : {}), reqId);
export const backRepair = (id, ver, reason, reqId) => Api.write('engRepairBack', { id, ver, reason }, reqId);
/** 處理紀錄：id 是前端產生的 EN 編號（重送同號＝同一筆） */
export const noteRepair = (v) => Api.write('engRepairNote', Object.assign({ id: v.id, repair_id: v.repair_id }, v.text ? { text: v.text } : {}, v.photos && v.photos.length ? { photos: v.photos } : {}));
export const voidRepair = (id, ver, reason, reqId) => Api.write('engRepairVoid', { id, ver, reason }, reqId);

/* ───────── 廠商 ───────── */
/** v：{ id, ver?, name, contact, phone, skills[], note } */
export const saveVendor = (v, reqId) => Api.write('engVendorSave', Object.assign({ id: v.id, name: v.name, contact: v.contact || '', phone: v.phone || '', skills: v.skills || [], note: v.note || '' }, v.ver != null ? { ver: v.ver } : {}), reqId);
export const offVendor = (id, ver, off, reason, reqId) => Api.write('engVendorOff', Object.assign({ id, ver, off: !!off }, reason ? { reason } : {}), reqId);
/** v：{ id(EN), vendor_id, on, title, amount?(整數), files[], ref_id?, note? } */
export const addQuote = (v) => Api.write('engVendorQuoteAdd', Object.assign({ id: v.id, vendor_id: v.vendor_id, on: v.on, title: v.title, files: v.files || [] },
  v.amount != null && v.amount !== '' ? { amount: v.amount } : {}, v.ref_id ? { ref_id: v.ref_id } : {}, v.note ? { note: v.note } : {}));
export const voidQuote = (id, ver, reason, reqId) => Api.write('engVendorQuoteVoid', { id, ver, reason }, reqId);
