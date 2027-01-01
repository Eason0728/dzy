/**
 * modules/eng-fees/forms.js — 加盟店費用、對帳單、單價表所有「要填的東西」：整頁表單（沒有彈出框）。外殼在 eng-shared/ext-form.js。
 * 費用明細（F2）：每一項「品項（可從單價表挑，也可手打）、數量（−／＋，可小數兩位）、單位、單價（帶單價表、可改，不同時標橘字）」。
 * 合計不在這裡算：存檔後由後端算出（照規格 D4，前端不自己加總、不自己算稅）。
 * 二次確認：作廢費用、作廢對帳單、登錄付款、撤回付款都有 ask（用平台殼的 ctx.ui.confirm），字裡寫出店名、月份、總金額。
 */
'use strict';

import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as Pick from '../eng-shared/ext-pick.js';
import * as Api from '../eng-shared/ext-api.js';
import { makeFormPage, guard, markField, rules, rulesAll } from '../eng-shared/ext-form.js';
import * as D from './data.js';
import { amtText, monthLabel, idsOf, isDocFile } from './fmt.js';
import { isDirectSite, DIRECT_HINT, genLabel } from './screens.js';

export { guard, markField };
const E = U.esc;
const opt = (txt) => ` <span class="eng-muted">${txt}</span>`;
const REQ = ' <span class="eng-req">必填</span>';
const wd = (name, more) => `<span data-wd="${E(name)}"></span>${more ? (more.startsWith('　') ? '' : '　') + more : ''}`;
const dateIn = (name, o) => U.input(name, { type: 'date', attrs: Object.assign({}, o && o.max ? { max: o.max } : {}, o && o.min ? { min: o.min } : {}) });
const money = (s) => String(s == null ? '' : s).replace(/[,\s]/g, '');
const dw = (d) => (d ? C.dw(d) : '');

/* ───────────────────────── 費用明細的小工具（純函式，測試直接驗） ───────────────────────── */

export const LINES_MAX = 50;
export const FEE_DAYS_AHEAD = 60;
/** 數量：大於 0、最多 9,999.99、最多兩位小數；回數字或 NaN */
export function parseQty(s) {
  const t = money(s);
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  const n = Number(t);
  return n > 0 && n <= 9999.99 ? n : NaN;
}
/** 單價：整數 0～9,999,999；回數字或 NaN */
export function parsePrice(s) {
  const t = money(s);
  if (!/^\d+$/.test(t)) return NaN;
  const n = Number(t);
  return n <= 9999999 ? n : NaN;
}
/** −／＋ 一次加減 1：不會減到 0 以下（維持原數）；空的＋就是 1；算的是數量（不是金額） */
export function stepQty(cur, dir) {
  const base = Number(money(cur));
  if (!Number.isFinite(base) || base <= 0) return dir > 0 ? 1 : NaN;
  const next = Math.round((base + dir) * 100) / 100;
  return next > 0 && next <= 9999.99 ? next : base;
}
/** 單價跟單價表不同時的橘字（tp＝單價表在費用日期的單價；沒有就不提）。只比數字、不算錢 */
export function priceNote(price, tp) {
  if (tp === '' || tp == null || money(price) === '') return '';
  return money(price) === String(tp) ? '' : `與單價表不同（單價表 ${amtText(tp)}）`;
}
const addDaysISO = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const lineKeys = (i) => ({ item: `l${i}_item`, tp: `l${i}_tp`, name: `l${i}_name`, unit: `l${i}_unit`, qty: `l${i}_qty`, price: `l${i}_price` });
/** 讀出表單裡的明細列 → 後端要的 lines（數量、單價轉成數字；金額不送，後端算） */
export function linesFromVals(v) {
  const n = Math.max(0, Number(v.lines_n) || 0);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const k = lineKeys(i);
    out.push({ item_id: v[k.item] || '', name: String(v[k.name] || '').trim(), unit: String(v[k.unit] || '').trim(), qty: parseQty(v[k.qty]), price: parsePrice(v[k.price]) });
  }
  return out;
}
/** 明細缺的全部：[[白話, 欄位名, 短名], …]（欄位名是「第幾項的哪一格」，例 l2_qty；一項都沒有就是整塊 lines） */
export function linesMissingAll(v) {
  const n = Math.max(0, Number(v.lines_n) || 0);
  if (n < 1) return [['至少要有一項明細', 'lines', '明細']];
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const k = lineKeys(i);
    const no = `第 ${i + 1} 項`;
    if (!String(v[k.name] || '').trim()) out.push([`${no}還沒寫品項`, k.name, `${no}品項`]);
    if (!String(v[k.unit] || '').trim()) out.push([`${no}還沒寫單位`, k.unit, `${no}單位`]);
    if (Number.isNaN(parseQty(v[k.qty]))) out.push([`${no}的數量要大於 0，最多兩位小數`, k.qty, `${no}數量`]);
    if (Number.isNaN(parsePrice(v[k.price]))) out.push([`${no}的單價要填整數元`, k.price, `${no}單價`]);
  }
  return out;
}
/** 明細第一個缺的：[白話, 欄位名]，齊了回 null */
export function linesMissingAt(v) {
  const r = linesMissingAll(v)[0];
  return r ? [r[0], r[1]] : null;
}
/** 明細還缺什麼（一句白話；都齊了回空字串） */
export function linesMissing(v) {
  const r = linesMissingAt(v);
  return r ? r[0] : '';
}
/** 後端的欄位名 → 畫面上的欄位名：lines[2].qty → l2_qty */
export function fieldName(field) {
  const f = String(field || '');
  const m = /^lines\[(\d+)\](?:\.(\w+))?$/.exec(f);
  if (m) return `l${m[1]}_${{ qty: 'qty', price: 'price', unit: 'unit', name: 'name', item_id: 'name' }[m[2] || 'name'] || 'name'}`;
  if (f === 'lines') return 'lines';
  if (f === 'value') return 'fee_due_days';
  return f;
}

/** 一列明細的 HTML（第 i 列，共 n 列）。n=1 時不給刪 */
export function lineHtml(i, n) {
  const k = lineKeys(i);
  return `<div class="eng-ln" data-i="${i}">`
    + `<div class="eng-ln-h"><b>第 ${i + 1} 項</b>${n > 1 ? U.link('刪掉這項', 'ln-del', { 'data-i': i }) : ''}</div>`
    + `<input type="hidden" name="${k.item}"><input type="hidden" name="${k.tp}">`
    + U.field(`品項${REQ}`, U.input(k.name, { placeholder: '例：冷氣清洗', attrs: { maxlength: '40' } }))
    + `<div class="eng-acts eng-ln-pk">${U.btn('從單價表挑', 'ln-pick', { kind: 'secondary', attrs: { 'data-i': i } })}</div>`
    + `<div class="eng-ln-g">`
    + U.field(`數量${REQ}`,`<div class="eng-qty"><button type="button" class="eng-qty-b" data-act="ln-dec" data-i="${i}" aria-label="數量減 1">−</button>${U.input(k.qty, { inputmode: 'decimal', placeholder: '1', attrs: { maxlength: '8' } })}<button type="button" class="eng-qty-b" data-act="ln-inc" data-i="${i}" aria-label="數量加 1">＋</button></div>`)
    + U.field(`單位${REQ}`, U.input(k.unit, { placeholder: '例：台、式、次', attrs: { maxlength: '10' } }))
    + `</div>`
    + U.field(`單價（元）${REQ}`, U.input(k.price, { inputmode: 'numeric', placeholder: '例：1500' }))
    + `<p class="eng-ln-d" data-ln-d hidden></p></div>`;
}
export const linesHtml = (n) => Array.from({ length: n }, (_, i) => lineHtml(i, n)).join('');
const valuesOfLines = (rows) => {
  const o = { lines_n: String(rows.length) };
  rows.forEach((r, i) => { const k = lineKeys(i); o[k.item] = r.item || ''; o[k.tp] = r.tp == null ? '' : String(r.tp); o[k.name] = r.name || ''; o[k.unit] = r.unit || ''; o[k.qty] = r.qty == null ? '' : String(r.qty); o[k.price] = r.price == null ? '' : String(r.price); });
  return o;
};
/** 後端的 fee.lines → 表單值（修改時把原本的明細填回去） */
export const lineValuesFromFee = (lines) => valuesOfLines((lines || []).map((l) => ({ item: l.itemId || '', tp: l.tablePrice, name: l.name, unit: l.unit, qty: l.qty, price: l.price })));

/** 單價表挑品項的面板（整個表單只有一個，點哪一列的「從單價表挑」就移到那一列下面） */
export function itemPanel(items) {
  const list = items || [];
  return `<div class="eng-pi" data-pi hidden>${U.searchBox('找品項', 'pi-q', '')}<div class="eng-pi-list">`
    + (list.length ? list.map((it) => `<button type="button" class="eng-pi-i" data-act="ln-item" data-id="${E(it.itemId)}" data-text="${E((it.name + ' ' + (it.cat || '')).toLowerCase())}">`
      + `<span class="eng-pi-n">${E(it.name)}</span><span class="eng-pi-s">${E(it.unit)}・${it.price == null ? '還沒生效' : amtText(it.price)}${it.cat ? '・' + E(it.cat) : ''}</span></button>`).join('')
      : `<p class="eng-pick-none">單價表還是空的，請手打品項（或先到「單價表」加進去）</p>`)
    + `</div></div>`;
}
/** 連到報修單的選項（只列這家店的；picked 不在名單裡也留一格，舊資料才看得到） */
export function repairChips(rows, picked) {
  const list = (rows || []).slice(0, 15).map((r) => ({ v: r.id, text: `${E(r.title)}（${E(C.d(r.reportedOn))}）` }));
  if (picked && !list.some((x) => x.v === picked)) list.push({ v: picked, text: '（已選的報修單）' });
  return U.chips([{ v: '', text: '不連' }].concat(list), { name: 'repair_id', picked: picked || '' });
}
const repairOpen = (v) => { const f = v.me && v.me.features && v.me.features.repair; return !!(f && f.inited && f.open); };

/* ───────────────────────── 費用表單 F2 ───────────────────────── */

const feeFields = (v, o) => U.card(
  U.field(`哪一家店${REQ}`, Pick.sitePick(v.sites, o.site || '', 'site') + `<p class="eng-note is-warn" data-direct-hint hidden>${E(DIRECT_HINT)}</p>`, (v.sites || []).some((s) => s.kind === 'project') ? '加盟店；還沒對應門市的新店，點有「新店」標記的' : '加盟店')
  + U.field(`標題${REQ}`, U.input('title', { placeholder: '例：冷藏櫃壓縮機更換', attrs: { maxlength: '60' } }))
  + U.field(`費用日期${REQ}`, dateIn('fee_on', { max: addDaysISO(v.today, FEE_DAYS_AHEAD) }), wd('fee_on', '施工或完工那天；決定預設單價與列入哪個月'))
  + (repairOpen(v) ? U.field(`連到報修單${opt('可不選')}`, repairChips(o.repairs, o.repair || ''), '只列這家店、沒作廢的報修單') : ''),
  'eng-form')
  + U.card(`<div class="eng-field eng-lines" data-field="lines"><div class="eng-field-l">明細</div>`
    + `<input type="hidden" name="lines_n" value="${o.n}"><div class="eng-lns">${linesHtml(o.n)}</div>${itemPanel(o.items)}`
    + `<div class="eng-acts">${U.btn(`${U.icon.plus}<span>再加一項</span>`, 'ln-add', { kind: 'secondary' })}</div>`
    + `<p class="eng-field-h">合計與每一列的金額，存檔後由系統算出（金額均含稅）。</p></div>`, 'eng-form')
  + U.card(
    (o.quoteKeep && o.quoteKeep.length ? U.field('已上傳的廠商原始報價單', U.chips(o.quoteKeep.map((f, i) => ({ v: f.id, text: `${isDocFile(f) ? '報價單' : '照片'} ${i + 1}` })), { name: 'qkeep', multi: true, picked: o.quoteKeep.map((f) => f.id) }), '點一下取消勾選，就是不再附這個檔') : '')
    + U.field(`廠商原始報價單${opt('可不傳')}`, U.uploadBox('拍照或選檔案', '照片或 PDF 都可以，最多 10 個', 'quote_files', { kind: 'doc' }))
    + U.field(`備註${opt('可不寫')}`, U.textarea('note', { rows: 2, attrs: { maxlength: '500' } })), 'eng-form');

const feeRules = (v, d, up, box, env) => {
  const out = [];
  if (!v.site) out.push(['還沒選是哪一家店', 'site', '哪一家店']);
  if (!v.title) out.push(['還沒寫標題', 'title', '標題']);
  if (!v.fee_on) out.push(['還沒選費用日期', 'fee_on', '費用日期']);
  else if (env && env.v && env.v.today && v.fee_on > addDaysISO(env.v.today, FEE_DAYS_AHEAD)) out.push([`費用日期最晚只能填今天起 ${FEE_DAYS_AHEAD} 天內`, 'fee_on', '費用日期']);
  out.push(...linesMissingAll(v));
  if ((v.qkeep || []).length + (up ? up.ok : 0) > 10) out.push(['廠商原始報價單最多 10 個', 'quote_files', '原始報價單']);
  return out;
};
const feeSubmit = (edit) => (v, env, d, up, h) => D.saveFee({
  id: edit ? d.fee.id : h.id('EF'), ver: edit ? d.fee.ver : undefined, site: v.site, title: v.title, fee_on: v.fee_on, repair_id: v.repair_id || '',
  lines: linesFromVals(v), quote_files: (v.qkeep || []).concat(up.ids || []), note: v.note
}, h.reqId);

/** 接上動態行為：加／刪／−＋、挑單價表品項、選店→直營提示與報修單、單價不同的橘字。回清理函式 */
function wireFee(box, o) {
  const { env, data, change } = o;
  const priceCache = {};
  const host = box.querySelector('.eng-lns');
  const panel = box.querySelector('[data-pi]');
  const wrap = box.querySelector('.eng-lines');
  const nEl = () => box.querySelector('input[name="lines_n"]');
  const readRows = () => {
    const n = Number(nEl().value) || 0;
    const val = (nm) => { const el = box.querySelector(`[name="${nm}"]`); return el ? el.value : ''; };
    return Array.from({ length: n }, (_, i) => { const k = lineKeys(i); return { item: val(k.item), tp: val(k.tp), name: val(k.name), unit: val(k.unit), qty: val(k.qty), price: val(k.price) }; });
  };
  const redraw = (rows) => {
    wrap.appendChild(panel); panel.hidden = true;          // 面板先收回來，免得被一起洗掉
    host.innerHTML = linesHtml(rows.length);
    nEl().value = String(rows.length);
    U.fill(box, valuesOfLines(rows));
    notes();
  };
  const notes = () => box.querySelectorAll('.eng-ln').forEach((ln) => {
    const i = ln.getAttribute('data-i');
    const val = (nm) => { const el = ln.querySelector(`[name="l${i}_${nm}"]`); return el ? el.value : ''; };
    const p = ln.querySelector('[data-ln-d]');
    const t = priceNote(val('price'), val('tp'));
    p.textContent = t; p.hidden = !t;
  });
  const siteVal = () => { const g = box.querySelector('.eng-chips[data-name="site"] .eng-chip.is-on'); return g ? g.getAttribute('data-v') : ''; };
  const showDirect = () => {
    const s = (env.v.sites || []).find((x) => x.site === siteVal());
    const p = box.querySelector('[data-direct-hint]');
    if (p) p.hidden = !isDirectSite(s);
  };
  let repairSeq = 0;
  const loadRepairs = async () => {
    const holder = box.querySelector('.eng-chips[data-name="repair_id"]');
    if (!holder) return;
    const mine = (repairSeq += 1);
    const rows = siteVal() ? await D.repairsOfSite(siteVal()) : [];
    if (mine !== repairSeq) return;
    const cur = holder.querySelector('.eng-chip.is-on');
    const keep = cur ? cur.getAttribute('data-v') : '';
    const now = box.querySelector('.eng-chips[data-name="repair_id"]');
    if (now) now.outerHTML = repairChips(rows, rows.some((r) => r.id === keep) ? keep : '');
  };
  const itemsAt = async (at) => {
    if (!priceCache[at]) { const r = await D.listPrices({ at }); priceCache[at] = r ? r.items || [] : []; }
    return priceCache[at];
  };
  const filterPanel = () => {
    const q = String((panel.querySelector('input[data-act="pi-q"]') || {}).value || '').trim().toLowerCase();
    panel.querySelectorAll('.eng-pi-i').forEach((b) => { b.hidden = !!q && !String(b.getAttribute('data-text') || '').includes(q); });
  };
  const onClick = async (e) => {
    const b = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!b || !box.contains(b)) return;
    const act = b.getAttribute('data-act');
    const i = Number(b.getAttribute('data-i'));
    if (act === 'ln-add') {
      const rows = readRows();
      if (rows.length >= LINES_MAX) { o.say(`明細最多 ${LINES_MAX} 項`); return; }
      rows.push({}); redraw(rows); change();
    } else if (act === 'ln-del') {
      const rows = readRows(); rows.splice(i, 1);
      redraw(rows.length ? rows : [{}]); change();
    } else if (act === 'ln-dec' || act === 'ln-inc') {
      const inp = box.querySelector(`[name="l${i}_qty"]`);
      const nx = stepQty(inp.value, act === 'ln-inc' ? 1 : -1);
      if (Number.isFinite(nx)) { inp.value = String(nx); change(); }
    } else if (act === 'ln-pick') {
      const ln = box.querySelector(`.eng-ln[data-i="${i}"]`);
      if (!panel.hidden && panel.previousElementSibling === ln) { panel.hidden = true; return; }
      ln.after(panel); panel.hidden = false; panel.setAttribute('data-for', String(i)); filterPanel();
      const q = panel.querySelector('input[data-act="pi-q"]'); if (q && q.focus) q.focus();
    } else if (act === 'ln-item') {
      const row = Number(panel.getAttribute('data-for'));
      const at = (box.querySelector('[name="fee_on"]') || {}).value || env.v.today;
      const list = await itemsAt(at);
      const it = list.find((x) => x.itemId === b.getAttribute('data-id')) || (data.items || []).find((x) => x.itemId === b.getAttribute('data-id'));
      if (!it) return;
      const k = lineKeys(row);
      const set = (nm, val) => { const el = box.querySelector(`[name="${nm}"]`); if (el) el.value = val; };
      set(k.item, it.itemId); set(k.name, it.name); set(k.unit, it.unit);
      set(k.price, it.price == null ? '' : String(it.price)); set(k.tp, it.price == null ? '' : String(it.price));
      panel.hidden = true; wrap.appendChild(panel);
      if (it.price == null) o.say(it.next ? `「${it.name}」${C.d(it.next.effFrom)} 起才有單價，請自己填這一項的單價` : `「${it.name}」在這個日期還沒有單價，請自己填`, false);
      notes(); change();
    }
  };
  const onInput = (e) => {
    const t = e.target;
    if (t && t.matches && t.matches('input[data-act="pi-q"]')) { filterPanel(); return; }
    const m = t && t.name ? /^l(\d+)_(name|price)$/.exec(t.name) : null;
    if (m && m[2] === 'name') { const it = box.querySelector(`[name="l${m[1]}_item"]`); const tp = box.querySelector(`[name="l${m[1]}_tp"]`); if (it) it.value = ''; if (tp) tp.value = ''; }
    if (m) notes();
  };
  const onSite = (e) => { if (e.target.closest && e.target.closest('.eng-chips[data-name="site"] .eng-chip')) setTimeout(() => { showDirect(); loadRepairs(); }, 0); };
  box.addEventListener('click', onClick);
  box.addEventListener('input', onInput);
  box.addEventListener('click', onSite);
  notes(); showDirect();
  if (repairOpen(env.v) && siteVal() && !(data.repairs || []).length) loadRepairs();
  return () => { box.removeEventListener('click', onClick); box.removeEventListener('input', onInput); box.removeEventListener('click', onSite); };
}

const feeForm = (edit) => ({
  view: 'fees',
  load: async (env) => {
    const prices = await D.listPrices({});
    const items = prices ? prices.items || [] : [];
    if (!edit) return { items, repairs: [] };
    const d = await D.getFee(env.params.id);
    if (!d || !d.fee || d.fee.state !== 'draft') return null;
    return Object.assign({ items }, d, { repairs: repairOpen(env.v) ? await D.repairsOfSite(d.fee.site) : [] });
  },
  title: () => (edit ? '修改費用' : '新增費用'), okLabel: () => '存檔',
  back: (env) => (edit ? { params: { id: env.params.id } } : { params: {} }), backText: (env, d) => (edit ? E(d.fee.title) : '全部費用'),
  html: (env, d) => feeFields(env.v, { site: edit ? d.fee.site : '', repair: edit ? d.fee.repairId : '', repairs: d.repairs, items: d.items, n: edit ? Math.max(1, d.fee.lines.length) : 1, quoteKeep: edit ? d.fee.quoteFiles : [] }),
  initial: (env, d) => (edit
    ? Object.assign({ site: d.fee.site, title: d.fee.title, fee_on: d.fee.feeOn, repair_id: d.fee.repairId || '', note: d.fee.note || '' }, lineValuesFromFee(d.fee.lines))
    : Object.assign({ site: '', title: '', fee_on: env.v.today, repair_id: '', note: '' }, valuesOfLines([{}]))),
  restore: (box, values) => {
    const n = Math.max(1, Math.min(LINES_MAX, Number(values.lines_n) || 1));
    box.querySelector('.eng-lns').innerHTML = linesHtml(n);
    box.querySelector('input[name="lines_n"]').value = String(n);
  },
  wire: wireFee,
  fieldName,
  ...rulesAll(feeRules),
  submit: feeSubmit(edit),
  done: (res, env) => ({ toast: edit ? '費用改好了' : '費用存好了，等加盟主簽回報價單', params: { id: res.id || env.params.id } })
});

/* ───────────────────────── 簽回、作廢費用 ───────────────────────── */

const feeLead = (fee) => U.lead(E(fee.store), `${E(fee.title)}・${amtTextHtml(fee.total)}`);
const amtTextHtml = (n) => E(amtText(n));
const loadFee = (states) => async (env) => { const d = await D.getFee(env.params.id); return d && d.fee && states.includes(d.fee.state) ? d : null; };

const FEE_SIGN = {
  view: 'fees',
  load: loadFee(['draft']),
  title: () => '確認簽回', okLabel: () => '確認簽回',
  back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.fee.title),
  html: (env, d) => feeLead(d.fee) + U.card(
    U.note('把報價單列印出來，請加盟主簽名或蓋章，拍照上傳。簽回之後金額就以這份為準，不能再改。', '')
    + U.field(`簽回日期${REQ}`, dateIn('signed_on', { max: env.v.today }), wd('signed_on', '加盟主簽回的那一天，不能晚於今天'))
    + U.field(`加盟主簽回的報價單（至少 1 個）${REQ}`, U.uploadBox('拍照或選檔案', '照片或 PDF 都可以，最多 10 個', 'files', { kind: 'doc' })), 'eng-form'),
  initial: (env) => ({ signed_on: env.v.today }),
  fieldName,
  ...rulesAll((v, d, up, box, env) => {
    const out = [];
    if (!v.signed_on) out.push(['還沒選簽回日期', 'signed_on', '簽回日期']);
    else if (v.signed_on > env.v.today) out.push(['簽回日期不能晚於今天', 'signed_on', '簽回日期']);
    if (up.ok < 1) out.push(['還沒上傳簽回的報價單（至少 1 個）', 'files', '簽回的報價單']);
    else if (up.ok > 10) out.push(['最多 10 個檔案', 'files', '簽回的報價單']);
    return out;
  }),
  submit: (v, env, d, up, h) => D.signFee(d.fee.id, d.fee.ver, { signed_on: v.signed_on, files: up.ids }, h.reqId),
  done: (res, env) => ({ toast: '簽回了，這筆費用之後會列進對帳單', params: { id: env.params.id } })
};

const FEE_VOID = {
  view: 'fees',
  load: loadFee(['draft', 'signed']),
  title: () => '作廢這筆費用', okLabel: () => '作廢這筆費用',
  back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.fee.title),
  ask: (env, d) => `確定要作廢「${d.fee.store}・${d.fee.title}」這筆費用嗎？金額 ${amtText(d.fee.total)}。作廢之後不能復原${d.fee.state === 'signed' && d.stmt ? '，而且會從草稿對帳單裡拿掉' : ''}。`,
  html: (env, d) => feeLead(d.fee) + U.card(
    U.note(d.fee.state === 'signed' && d.stmt ? '這筆已經簽回，而且在草稿對帳單裡；作廢之後會從那張草稿拿掉，草稿的合計由系統重算。' : '例如：建錯了、加盟主不做了。作廢之後不能復原。', 'warn')
    + U.field(`為什麼要作廢${REQ}`, U.textarea('reason', { rows: 3, placeholder: '例：重複開單', attrs: { maxlength: '200' } }), '一定要寫原因，會留下紀錄'), 'eng-form'),
  initial: () => ({}),
  ...rules((v) => (!v.reason ? ['還沒寫作廢的原因', 'reason'] : null)),
  submit: (v, env, d, up, h) => D.voidFee(d.fee.id, d.fee.ver, v.reason, h.reqId),
  done: (res, env) => ({ toast: '作廢了', params: { id: env.params.id } })
};

/* ───────────────────────── 對帳單：作廢、登錄付款、撤回付款 ───────────────────────── */

const loadStmt = (states) => async (env) => { const d = await D.getStmt(env.params.id); return d && d.stmt && states.includes(d.stmt.state) ? d : null; };
const stmtName = (s) => `${s.store}・${monthLabel(s.month)}對帳單（第 ${Number(s.rev)} 版）`;
const stmtLead = (s) => U.lead(E(s.store), `${E(monthLabel(s.month))}對帳單・第 ${Number(s.rev)} 版・${amtTextHtml(s.total)}`);
const stmtBack = { back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => `${E(monthLabel(d.stmt.month))}對帳單` };

const STMT_VOID = Object.assign({
  view: 'stmts',
  load: loadStmt(['draft', 'confirmed']),
  title: () => '作廢這張對帳單', okLabel: () => '作廢這張對帳單',
  ask: (env, d) => `確定要作廢「${stmtName(d.stmt)}」嗎？總金額 ${amtText(d.stmt.total)}。作廢之後裡面的費用會回到「已簽回」，之後可以按「${genLabel(d.stmt.month, env.v.today)}」重開（版次加 1）。`,
  html: (env, d) => stmtLead(d.stmt) + U.card(
    U.note(d.stmt.state === 'confirmed' ? '這張已經確認過了。作廢之後會留下紀錄，費用回到「已簽回」，可以重新產生。' : '作廢之後裡面的費用會回到「已簽回」，可以重新產生。', 'warn')
    + U.field(`為什麼要作廢${REQ}`, U.textarea('reason', { rows: 3, placeholder: '例：有一筆金額打錯', attrs: { maxlength: '200' } }), '一定要寫原因，會留下紀錄'), 'eng-form'),
  initial: () => ({}),
  ...rules((v) => (!v.reason ? ['還沒寫作廢的原因', 'reason'] : null)),
  submit: (v, env, d, up, h) => D.voidStmt(d.stmt.id, d.stmt.ver, v.reason, h.reqId),
  done: (res, env) => ({ toast: '作廢了，費用都回到「已簽回」', params: { id: env.params.id } })
}, stmtBack);

const STMT_PAY = Object.assign({
  view: 'stmts',
  load: loadStmt(['confirmed']),
  title: () => '登錄付款', okLabel: () => '登錄付款',
  ask: (env, d, v) => `確定登錄「${stmtName(d.stmt)}」已付款嗎？總金額 ${amtText(d.stmt.total)}，付款日 ${dw(v.paid_on)}。`,
  html: (env, d) => stmtLead(d.stmt) + U.card(
    U.field(`付款日${REQ}`, dateIn('paid_on', { max: env.v.today, min: d.stmt.confirmedOn }), wd('paid_on', `加盟主付款的那一天；不能早於確認日（${C.d(d.stmt.confirmedOn)}），也不能晚於今天`))
    + U.field(`備註${opt('可不寫')}`, U.input('note', { placeholder: '例：匯款後四碼 1234', attrs: { maxlength: '200' } })), 'eng-form'),
  initial: (env) => ({ paid_on: env.v.today }),
  ...rules((v, d, up, box, env) => (!v.paid_on ? ['還沒選付款日', 'paid_on'] : v.paid_on > env.v.today ? ['付款日不能晚於今天', 'paid_on'] : d.stmt.confirmedOn && v.paid_on < d.stmt.confirmedOn ? [`付款日不能早於確認日（${C.d(d.stmt.confirmedOn)}）`, 'paid_on'] : null)),
  submit: (v, env, d, up, h) => D.payStmt(d.stmt.id, d.stmt.ver, { paid_on: v.paid_on, note: v.note }, h.reqId),
  done: (res, env) => ({ toast: '付款登錄好了', params: { id: env.params.id } })
}, stmtBack);

const STMT_UNPAY = Object.assign({
  view: 'stmts',
  load: loadStmt(['paid']),
  title: () => '撤回付款', okLabel: () => '撤回付款',
  ask: (env, d) => `確定撤回「${stmtName(d.stmt)}」的付款紀錄嗎？總金額 ${amtText(d.stmt.total)}。撤回之後回到「已確認」，算沒付款。`,
  html: (env, d) => stmtLead(d.stmt) + U.card(
    U.note(`目前登錄的付款日是 ${E(dw(d.stmt.paidOn))}。撤回之後回到「已確認」，要作廢的話才有辦法作廢。`, 'warn')
    + U.field(`為什麼要撤回${REQ}`, U.textarea('reason', { rows: 3, placeholder: '例：登錄錯了，其實還沒收到款', attrs: { maxlength: '200' } }), '一定要寫原因，會留下紀錄'), 'eng-form'),
  initial: () => ({}),
  ...rules((v) => (!v.reason ? ['還沒寫撤回的原因', 'reason'] : null)),
  submit: (v, env, d, up, h) => D.unpayStmt(d.stmt.id, d.stmt.ver, v.reason, h.reqId),
  done: (res, env) => ({ toast: '撤回了，回到「已確認」', params: { id: env.params.id } })
}, stmtBack);

/* ───────────────────────── 單價表 ───────────────────────── */

const priceFields = (o) => U.card(
  U.field(`品項名稱${REQ}`, U.input('name', { placeholder: '例：冷氣清洗', attrs: { maxlength: '40' } }))
  + U.field(`單位${REQ}`, U.input('unit', { placeholder: '例：台、式、次、米', attrs: { maxlength: '10' } }))
  + U.field(`分類${opt('可不填')}`, U.input('cat', { placeholder: '例：冷氣、水電', attrs: { maxlength: '20' } }), '只用來篩選')
  + (o.price ? U.field(`單價（元）${REQ}`, U.input('price', { inputmode: 'numeric', placeholder: '例：1500' }), '只填整數，不用打逗號和小數點') : '')
  + (o.price ? U.field(`從哪天開始用${REQ}`, dateIn('eff_from', {}), wd('eff_from', '之前開的費用不會變')) : '')
  + (o.price ? U.field(`原因${opt('可不寫')}`, U.input('note', { placeholder: '例：材料漲價', attrs: { maxlength: '200' } })) : ''), 'eng-form');

const PR_NEW = {
  view: 'prices',
  load: async () => ({}),
  title: () => '新增品項', okLabel: () => '加進單價表',
  back: () => ({ params: {} }), backText: () => '單價表',
  html: () => priceFields({ price: true }),
  initial: (env) => ({ eff_from: env.v.today }),
  fieldName,
  ...rulesAll((v) => [
    !v.name && ['還沒寫品項名稱', 'name', '品項名稱'], !v.unit && ['還沒寫單位', 'unit', '單位'],
    Number.isNaN(parsePrice(v.price)) && ['單價要填整數元（0～9,999,999）', 'price', '單價'], !v.eff_from && ['還沒選從哪天開始用', 'eff_from', '從哪天開始用']
  ].filter(Boolean)),
  submit: (v, env, d, up, h) => D.addItem({ id: h.id('EI'), name: v.name, unit: v.unit, cat: v.cat, price: parsePrice(v.price), eff_from: v.eff_from, note: v.note }, h.reqId),
  done: (res) => ({ toast: '品項加好了', params: { id: res.id } })
};

const loadItem = async (env) => { const d = await D.getItem(env.params.id); return d && d.item && d.item.active ? d : null; };
const itemBack = { back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.item.name) };
const itemLead = (it) => U.lead(E(it.name), it.price == null ? '目前還沒有生效的單價' : `目前 ${E(amtText(it.price))} ／ ${E(it.unit)}（${E(dw(it.effFrom))} 起）`);

const PR_SET = Object.assign({
  view: 'prices',
  load: loadItem,
  title: () => '調價', okLabel: () => '存新的單價',
  html: (env, d) => itemLead(d.item) + U.card(
    U.field(`新的單價（元）${REQ}`, U.input('price', { inputmode: 'numeric', placeholder: '例：1500' }), '只填整數，不用打逗號和小數點')
    + U.field(`從哪天開始用${REQ}`, dateIn('eff_from', {}), wd('eff_from', '這天以後開的費用才用新價；之前開的不會變'))
    + U.field(`原因${opt('可不寫')}`, U.input('note', { placeholder: '例：材料漲價', attrs: { maxlength: '200' } })), 'eng-form'),
  initial: (env) => ({ eff_from: env.v.today }),
  fieldName,
  ...rulesAll((v) => [
    Number.isNaN(parsePrice(v.price)) && ['單價要填整數元（0～9,999,999）', 'price', '新的單價'], !v.eff_from && ['還沒選從哪天開始用', 'eff_from', '從哪天開始用']
  ].filter(Boolean)),
  submit: (v, env, d, up, h) => D.setPrice({ id: h.id('EI'), item_id: d.item.itemId, price: parsePrice(v.price), eff_from: v.eff_from, note: v.note }, h.reqId),
  done: (res, env) => ({ toast: '新的單價存好了', params: { id: env.params.id } })
}, itemBack);

const PR_EDIT = Object.assign({
  view: 'prices',
  load: loadItem,
  title: () => '改名稱或單位', okLabel: () => '存檔',
  html: () => priceFields({}),
  initial: (env, d) => ({ name: d.item.name, unit: d.item.unit, cat: d.item.cat || '' }),
  fieldName,
  ...rulesAll((v, d) => {
    const out = [!v.name && ['品項名稱不能空白', 'name', '品項名稱'], !v.unit && ['單位不能空白', 'unit', '單位']].filter(Boolean);
    if (!out.length && v.name === d.item.name && v.unit === d.item.unit && String(v.cat || '') === String(d.item.cat || '')) out.push(['還沒有改任何東西', '']);
    return out;
  }),
  submit: (v, env, d, up, h) => D.renameItem(d.item, { name: v.name, unit: v.unit, cat: v.cat }, h.reqId),
  done: (res, env) => ({ toast: '改好了（已開立的費用不會變）', params: { id: env.params.id } })
}, itemBack);

const PR_VOID = Object.assign({
  view: 'prices',
  load: async (env) => {
    const d = await D.getItem(env.params.id);
    const ver = d && d.item ? (d.item.history || []).find((h) => h.id === env.params.v && h.state === 'active') : null;
    return ver ? Object.assign({}, d, { ver }) : null;
  },
  title: () => '作廢這個價格', okLabel: () => '作廢這個價格',
  ask: (env, d) => `確定要作廢「${d.item.name}」${dw(d.ver.effFrom)} 起 ${amtText(d.ver.price)} 的這個價格嗎？已經開立的費用不會變；之後開的費用會改用前一個價格。`,
  html: (env, d) => U.lead(E(d.item.name), `${E(dw(d.ver.effFrom))} 起 ${E(amtText(d.ver.price))}`) + U.card(
    U.field(`為什麼要作廢${REQ}`, U.textarea('reason', { rows: 3, placeholder: '例：打錯價格', attrs: { maxlength: '200' } }), '一定要寫原因'), 'eng-form'),
  initial: () => ({}),
  ...rules((v) => (!v.reason ? ['還沒寫作廢的原因', 'reason'] : null)),
  submit: (v, env, d, up, h) => D.voidPrice(d.ver.id, d.ver.ver, v.reason, h.reqId),
  done: (res, env) => ({ toast: '作廢了', params: { id: env.params.id } })
}, itemBack);

/** 設定：付款期限天數（確認日起幾天內要付；已確認的對帳單期限不會跟著變） */
const FEE_SETTINGS = {
  view: 'prices',
  load: async (env) => { const b = await Api.boot(env.ctx, D.FEAT, true); return b.ok ? { v: b.v } : null; },
  title: () => '付款期限設定', okLabel: () => '存檔',
  back: () => ({ params: {} }), backText: () => '單價表',
  html: () => U.card(U.field(`對帳單確認後幾天內要付款${REQ}`, U.input('fee_due_days', { inputmode: 'numeric', placeholder: '例：15' }), '1～90 天。超過就算逾期、會出現在首頁提醒。已經確認的對帳單期限不會跟著變。'), 'eng-form'),
  initial: (env, d) => ({ fee_due_days: String((d.v.settings && d.v.settings.feeDueDays) || 15) }),
  fieldName,
  ...rules((v, d) => {
    const n = Number(v.fee_due_days);
    if (!Number.isInteger(n) || n < 1 || n > 90) return ['天數要填 1～90 的整數', 'fee_due_days'];
    return String(n) === String((d.v.settings && d.v.settings.feeDueDays) || 15) ? ['還沒有改任何東西', ''] : null;
  }),
  submit: async (v, env, d) => Api.saveSetting('fee_due_days', String(Number(v.fee_due_days)), (d.v.settingsAt || {}).fee_due_days),
  done: () => ({ toast: '付款期限存好了', params: {} })
};

export const FORMS = {
  'fe-new': feeForm(false), 'fe-edit': feeForm(true), 'fe-sign': FEE_SIGN, 'fe-void': FEE_VOID,
  'st-void': STMT_VOID, 'st-pay': STMT_PAY, 'st-unpay': STMT_UNPAY,
  'pr-new': PR_NEW, 'pr-set': PR_SET, 'pr-edit': PR_EDIT, 'pr-void': PR_VOID, 'fee-settings': FEE_SETTINGS
};
export const page = makeFormPage(FORMS, 'fe');
export { idsOf };
