/**
 * modules/eng-equip/forms.js — 設備與保養所有「要填的東西」：整頁表單（沒有彈出框）。外殼在 eng-shared/ext-form.js（打字存草稿、連點只送一次、錯誤標在欄位）。
 *  eq-new／eq-edit 設備表單（Q3）｜mt-add 登錄保養（Q5）｜mt-void 作廢最近一次保養｜eq-retire 報廢（要寫原因）｜eq-settings 類別與提醒天數。
 * 三個會留下痕跡的動作都有二次確認（平台殼的 ctx.ui.confirm，字裡寫出店名與設備名）：報廢（ask）、作廢保養（ask）、恢復使用（index.js 用 restoreConfirmText）。
 * 下次保養日由後端算：存完保養，toast 直接寫後端回的 equip.nextDue；前端不算日期（只比較兩個 YYYY-MM-DD 字串的先後來擋明顯填錯的）。
 * 新增設備時網址的 v 參數＝預先選好的店（siteKey；草稿鍵跟著它走，A 店沒填完的字不會跑到 B 店）。
 */
'use strict';

import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as Pick from '../eng-shared/ext-pick.js';
import * as Api from '../eng-shared/ext-api.js';
import { makeFormPage, guard, markField } from '../eng-shared/ext-form.js';
import * as D from './data.js';
import { dwFull } from './fmt.js';

export { guard, markField };
const E = U.esc;
const opt = (txt) => ` <span class="eng-muted">${txt}</span>`;
const wd = (name, more) => `<span data-wd="${E(name)}"></span>${more ? (more.startsWith('　') ? '' : '　') + more : ''}`;
const dateIn = (name, o) => U.input(name, { type: 'date', attrs: Object.assign({}, o && o.max ? { max: o.max } : {}, o && o.min ? { min: o.min } : {}) });
const dw = (d) => (d ? dwFull(d) : '');   // 表單、確認字、toast 的日期一律寫出年份（設備的日期常跨年）
const idsOf = (list) => (Array.isArray(list) ? list : []).map((f) => (f && typeof f === 'object' ? f.id : f)).filter(Boolean);

export const PHOTOS_MAX = 12;
export const CYCLE_PRESETS = ['3', '6', '12'];
const vendorsOpen = (v) => { const f = v && v.me && v.me.features && v.me.features.repair; return !!(f && f.inited && f.open); };
const catsOf = (v) => (v && v.me && Array.isArray(v.me.equipCats) ? v.me.equipCats : []);

/** 保養週期（月）：整數 1～60；回數字或 NaN */
export function parseCycle(s) {
  const t = String(s == null ? '' : s).replace(/\s/g, '');
  if (!/^\d{1,2}$/.test(t)) return NaN;
  const n = Number(t);
  return n >= 1 && n <= 60 ? n : NaN;
}
/** 表單上的週期選項 → 後端要的 cycle_months（整數或 null＝不定期）。選「自己填」就讀自己填的那格 */
export function cycleOf(v) {
  if (!v.cycle) return null;
  const n = parseCycle(v.cycle === 'custom' ? v.cycle_custom : v.cycle);
  return Number.isNaN(n) ? NaN : n;
}
/** 後端的 cycle_months → 表單選項與自己填的那一格 */
export function cycleValues(m) {
  if (m == null || m === '') return { cycle: '', cycle_custom: '' };
  return CYCLE_PRESETS.includes(String(m)) ? { cycle: String(m), cycle_custom: '' } : { cycle: 'custom', cycle_custom: String(m) };
}
/** 後端的欄位名 → 畫面上的欄位名：cycle_months → 自己填那一格；value（設定存檔）→ 提醒天數那一格 */
export function fieldName(field) {
  const f = String(field || '');
  if (f === 'cycle_months') return 'cycle_custom';
  return f;
}

/* ───────────────────────── 設備表單 Q3 ───────────────────────── */

const vendorChips = (vendors, picked, keepName) => {
  const list = (vendors || []).map((x) => ({ v: x.id, text: E(x.name) }));
  if (picked && !list.some((x) => x.v === picked)) list.push({ v: picked, text: E(keepName || '（已選的廠商）') });
  return U.chips([{ v: '', text: '不指定' }].concat(list), { name: 'vendor_id', picked: picked || '' });
};

function equipFields(v, o) {
  const cycleChips = U.chips([{ v: '', text: '不定期' }, { v: '3', text: '每 3 個月' }, { v: '6', text: '每 6 個月' }, { v: '12', text: '每 12 個月' }, { v: 'custom', text: '自己填' }], { name: 'cycle' });
  return U.card(
    U.field('哪一家店', Pick.sitePick(v.sites, o.site || '', 'site'), '設備放在哪一家店；還沒對應門市的新店，點有「新店」標記的')
    + U.field('設備類別', Pick.skillChips(catsOf(v), { name: 'cat', picked: o.cat || '' }), '先有消防、濾水兩類；要增加類別，在清冊頁右上角「類別與提醒」')
    + U.field('品項', U.input('name', { placeholder: '例：滅火器', attrs: { maxlength: '40' } }))
    + U.field(`廠牌型號${opt('可不填')}`, U.input('brand_model', { placeholder: '例：示範型號 X', attrs: { maxlength: '60' } }))
    + U.field(`裝設日${opt('可不填')}`, dateIn('installed_on', { max: v.today }), wd('installed_on', '不能晚於今天'))
    + U.field('保養週期', cycleChips, '多久保養一次；沒有固定週期就選「不定期」（不會提醒）')
    + U.field('每幾個月保養一次', U.input('cycle_custom', { inputmode: 'numeric', placeholder: '例：4（1～60 的整數）' }), '', { when: 'cycle=custom' })
    + U.field(`下次保養日${opt('有保養週期就要填')}`, dateIn('next_due', {}), wd('next_due', '之後每登錄一次保養，系統會自動算出下一次')), 'eng-form')
    + U.card(
      (o.vendors ? U.field(`負責廠商${opt('可不指定')}`, vendorChips(o.vendors, o.vendor || '', o.vendorName), '登錄保養時會預設這一家；只列使用中的廠商') : '')
      + (o.keep && o.keep.length ? U.field('已上傳的照片', U.chips(o.keep.map((f, i) => ({ v: f.id, text: `照片 ${i + 1}` })), { name: 'pkeep', multi: true, picked: o.keep.map((f) => f.id) }), '點一下取消勾選，就是不再附這張') : '')
      + U.field(`照片${opt('可不傳')}`, U.uploadBox('拍照或選照片', `設備本體、銘牌、位置，最多 ${PHOTOS_MAX} 張`, 'photos', { kind: 'photo', camera: true }))
      + U.field(`備註${opt('可不寫')}`, U.textarea('note', { rows: 3, placeholder: '例：放在後場走道右側', attrs: { maxlength: '500' } })), 'eng-form');
}

const equipMissing = (v, d, up, box, env) => {
  if (!v.site) return '還沒選是哪一家店';
  if (!v.cat) return '還沒選設備類別';
  if (!v.name) return '還沒寫品項';
  if (v.installed_on && env && env.v && env.v.today && v.installed_on > env.v.today) return '裝設日不能晚於今天';
  if (v.cycle === 'custom' && Number.isNaN(parseCycle(v.cycle_custom))) return '保養週期要填 1～60 個月的整數';
  if (v.cycle && !v.next_due) return '有保養週期就要填下次保養日';
  if ((v.pkeep || []).length + (up ? up.ok : 0) > PHOTOS_MAX) return `照片最多 ${PHOTOS_MAX} 張`;
  return '';
};

function equipForm(edit) {
  return {
    view: 'stores',
    load: async (env) => {
      const vendors = vendorsOpen(env.v) ? await D.vendors() : null;
      if (!edit) return { vendors };
      const d = await D.getEquip(env.params.id);
      return d && d.equip && d.equip.state === 'active' ? Object.assign({ vendors }, d) : null;
    },
    title: () => (edit ? '修改設備資料' : '新增設備'), okLabel: () => '存檔',
    back: (env) => (edit ? { params: { id: env.params.id }, view: 'stores' } : { params: env.params.v ? { site: env.params.v } : {}, view: 'stores' }),
    backText: (env, d) => (edit ? E(d.equip.name) : env.params.v ? '這家店的設備' : '設備清冊'),
    html: (env, d) => equipFields(env.v, {
      site: edit ? d.equip.site : (env.params.v || ''), cat: edit ? d.equip.cat : '', vendors: d.vendors, vendor: edit ? d.equip.vendorId : '',
      vendorName: edit && d.equip.vendor ? `${d.equip.vendor.name}（已停用或找不到）` : '', keep: edit ? d.equip.photos : []
    }),
    initial: (env, d) => (edit
      ? Object.assign({ site: d.equip.site, cat: d.equip.cat, name: d.equip.name, brand_model: d.equip.brandModel || '', installed_on: d.equip.installedOn || '', next_due: d.equip.nextDue || '', vendor_id: d.equip.vendorId || '', note: d.equip.note || '' }, cycleValues(d.equip.cycleMonths))
      : { site: env.params.v || '', cat: '', name: '', brand_model: '', installed_on: '', cycle: '', cycle_custom: '', next_due: '', vendor_id: '', note: '' }),
    reloadOn: ['vendor_off'],
    fieldName,
    missing: equipMissing,
    submit: (v, env, d, up, h) => D.saveEquip({
      id: edit ? d.equip.id : h.id('EQ'), ver: edit ? d.equip.ver : undefined, site: v.site, cat: v.cat, name: v.name, brand_model: v.brand_model,
      installed_on: v.installed_on, cycle_months: cycleOf(v), next_due: v.next_due,
      vendor_id: v.vendor_id !== undefined ? v.vendor_id : (edit ? d.equip.vendorId || '' : ''),   // 廠商那一格沒畫出來（報修功能沒開）就保持原樣，不能存成空
      photos: (v.pkeep || []).concat(up.ids), note: v.note
    }, h.reqId),
    done: (res, env) => ({ toast: edit ? '設備資料改好了' : '設備登記好了', params: { id: res.id || env.params.id }, view: 'stores' })
  };
}

/* ───────────────────────── 登錄保養 Q5 ───────────────────────── */

const loadActive = async (env) => { const d = await D.getEquip(env.params.id); return d && d.equip && d.equip.state === 'active' ? d : null; };
const leadOf = (e) => U.lead(E(e.store), `${E(e.name)}${e.nextDue ? `・目前下次保養日 ${E(dw(e.nextDue))}` : ''}`);
const nameOf = (e) => `${e.store}・${e.name}`;

/** 保養完存好之後那句話：下次保養日直接用後端回的 equip.nextDue；補登較早的（maint.latest 為 false）只記歷史 */
export function maintDoneText(res) {
  const data = (res && res.data) || {};
  const e = data.equip || {};
  const m = data.maint || {};
  if (m.latest === false) return '補登好了：較早的保養只記進歷史，下次保養日沒有變';
  return e.nextDue ? `保養記好了。下次保養日：${dw(e.nextDue)}` : '保養記好了';
}

const MT_ADD = {
  view: 'stores',
  load: async (env) => { const d = await loadActive(env); return d ? Object.assign({ vendors: vendorsOpen(env.v) ? await D.vendors() : null }, d) : null; },
  title: () => '登錄保養', okLabel: () => '存檔',
  back: (env) => ({ params: { id: env.params.id }, view: 'stores' }), backText: (env, d) => E(d.equip.name),
  reloadOn: ['vendor_off'],
  html: (env, d) => leadOf(d.equip) + U.card(
    U.field('保養日', dateIn('on', { max: env.v.today }), wd('on', '不能晚於今天；補登比最近一次更早的保養，只會記進歷史，不會改下次保養日'))
    + (d.vendors ? U.field(`哪一家保養的${opt('可不指定')}`, vendorChips(d.vendors, d.equip.vendorId || '', d.equip.vendor && d.equip.vendor.name ? `${d.equip.vendor.name}（已停用或找不到）` : ''), '預設是這台設備的負責廠商') : '')
    + U.field(`保養內容${opt('可不寫')}`, U.textarea('note', { rows: 3, placeholder: '例：檢查壓力、更換封條', attrs: { maxlength: '500' } }))
    + U.field(`照片${opt('可不傳')}`, U.uploadBox('拍照或選照片', `保養單、現場，最多 ${PHOTOS_MAX} 張`, 'photos', { kind: 'photo', camera: true }))
    + U.field('下次保養日', U.chips([{ v: '', text: '讓系統自動算' }, { v: '1', text: '我自己指定' }], { name: 'own_next' }),
      d.equip.cycleMonths ? `沒有特別指定時，系統用「保養日 ＋ ${Number(d.equip.cycleMonths)} 個月」算出下次保養日，存好後會告訴你` : '這台設備是不定期，沒有指定的話，下次保養日不會變')
    + U.field('指定的下次保養日', dateIn('next_due', {}), wd('next_due', '要晚於這次保養日'), { when: 'own_next=1' }), 'eng-form'),
  initial: (env, d) => ({ on: env.v.today, vendor_id: d.equip.vendorId || '', note: '', own_next: '', next_due: '' }),
  fieldName,
  missing: (v, d, up, box, env) => {
    if (!v.on) return '還沒選保養日';
    if (env && env.v && v.on > env.v.today) return '保養日不能晚於今天';
    if (v.own_next === '1') {
      if (!v.next_due) return '還沒選下次保養日';
      if (v.next_due <= v.on) return '下次保養日要晚於這次保養日';
      if (d.equip.lastMaintOn && v.on < d.equip.lastMaintOn) return '補登較早的保養只記歷史，不能指定下次保養日';
    }
    return up && up.ok > PHOTOS_MAX ? `照片最多 ${PHOTOS_MAX} 張` : '';
  },
  submit: (v, env, d, up, h) => D.addMaint({
    id: h.id('EN'), equip_id: d.equip.id, on: v.on, vendor_id: v.vendor_id !== undefined ? v.vendor_id : '', note: v.note, photos: up.ids,
    next_due: v.own_next === '1' ? v.next_due : ''
  }, h.reqId),
  done: (res, env) => ({ toast: maintDoneText(res), params: { id: env.params.id }, view: 'stores' })
};

/* ───────────────────────── 作廢最近一次保養 ───────────────────────── */

/** 二次確認的字：店名、設備名、保養日；作廢後下次保養日怎麼還原（日期是後端記的 nextBefore） */
export function voidMaintAsk(equip, m) {
  const back = m.nextBefore !== m.nextAfter
    ? (m.nextBefore ? `作廢之後，下次保養日會回到 ${dw(m.nextBefore)}。` : '作廢之後，下次保養日會變成沒有日期。')
    : '作廢之後，下次保養日不變。';
  return `確定要作廢「${nameOf(equip)}」${dw(m.on)} 的保養紀錄嗎？${back}作廢之後不能復原。`;
}
const MT_VOID = {
  view: 'stores',
  load: async (env) => {
    const d = await D.getEquip(env.params.id);
    const m = d && d.equip && d.equip.state !== 'void' ? (d.maints || []).find((x) => x.id === env.params.v && x.state === 'active' && x.latest) : null;
    return m ? Object.assign({ m }, d) : null;
  },
  title: () => '作廢這筆保養', okLabel: () => '作廢這筆保養',
  back: (env) => ({ params: { id: env.params.id }, view: 'stores' }), backText: (env, d) => E(d.equip.name),
  ask: (env, d) => voidMaintAsk(d.equip, d.m),
  html: (env, d) => U.lead(E(d.equip.store), `${E(d.equip.name)}・${E(dw(d.m.on))} 的保養`) + U.card(
    U.note('只能作廢「最近一次」保養。作廢之後，下次保養日會還原成這次保養之前的樣子。', 'warn')
    + U.field('為什麼要作廢', U.textarea('reason', { rows: 3, placeholder: '例：日期登錄錯了', attrs: { maxlength: '200' } }), '一定要寫原因，會留下紀錄'), 'eng-form'),
  initial: () => ({}),
  missing: (v) => (!v.reason ? '還沒寫作廢的原因' : ''),
  submit: (v, env, d, up, h) => D.voidMaint(d.m.id, d.m.ver, v.reason, h.reqId),
  done: (res, env) => ({ toast: '作廢了，下次保養日已還原', params: { id: env.params.id }, view: 'stores' })
};

/* ───────────────────────── 報廢、恢復使用 ───────────────────────── */

export const retireAsk = (e) => `確定要報廢「${nameOf(e)}」嗎？報廢之後不再提醒保養，也不能再加保養紀錄；保養紀錄與報修紀錄都還在，之後可以按「恢復使用」。`;
/** 恢復使用的二次確認（index.js 在按鈕上用）：寫出店名、設備名、恢復之後的下次保養日（後端記的 nextDue） */
export const restoreAsk = (e) => `確定要讓「${nameOf(e)}」恢復使用嗎？恢復之後會重新提醒保養${e.nextDue ? `（下次保養日 ${dw(e.nextDue)}）` : ''}。`;
const EQ_RETIRE = {
  view: 'stores',
  load: loadActive,
  title: () => '報廢這台設備', okLabel: () => '報廢這台設備',
  back: (env) => ({ params: { id: env.params.id }, view: 'stores' }), backText: (env, d) => E(d.equip.name),
  ask: (env, d) => retireAsk(d.equip),
  html: (env, d) => leadOf(d.equip) + U.card(
    U.note('例如：設備壞了不用了、換新機。報廢之後不再提醒保養；之後還能按「恢復使用」。', 'warn')
    + U.field('為什麼要報廢', U.textarea('reason', { rows: 3, placeholder: '例：壞了，已換新機', attrs: { maxlength: '200' } }), '一定要寫原因，會留下紀錄'), 'eng-form'),
  initial: () => ({}),
  missing: (v) => (!v.reason ? '還沒寫報廢的原因' : ''),
  submit: (v, env, d, up, h) => D.retireEquip(d.equip.id, d.equip.ver, v.reason, h.reqId),
  done: (res, env) => ({ toast: '已報廢，不會再提醒', params: { id: env.params.id }, view: 'stores' })
};

/* ───────────────────────── 設定：設備類別、提醒天數（Q1 右上） ───────────────────────── */

/** 設定頁：有改的 key → 要存的值（equip_cats 一次存整份；新類別不給 code，由後端產生） */
export function settingChanges(v, me) {
  const out = {};
  const cur = me.equipCats || [];
  const next = cur.map((s) => ({ code: s.code, name: String(v['ec_' + s.code] || '').trim(), off: v['eoff_' + s.code] === '1' }));
  const nw = String(v.ec_new || '').trim();
  if (nw) next.push({ name: nw, off: false });
  const changed = next.length !== cur.length || next.some((s, i) => cur[i] && (s.name !== cur[i].name || !!s.off !== !!cur[i].off));
  if (changed) out.equip_cats = next;
  const was = String((me.settings && me.settings.equipRemindDays) || 14);
  if (String(Number(v.equip_remind_days)) !== was) out.equip_remind_days = String(Number(v.equip_remind_days));
  return out;
}
/** 設定存檔的錯誤要標在哪一格：後端 field 一律是 'value'；天數就是那一格，類別清單指不出是哪一格（回空字串＝顯示成一般訊息） */
export function settingErrField(key, r) {
  const f = r && r.field;
  if (key === 'equip_remind_days' && (f === 'value' || (!f && r && r.code === 'bad_request'))) return 'equip_remind_days';
  return '';
}
const EQ_SETTINGS = {
  view: 'stores',
  load: async (env) => { const b = await Api.boot(env.ctx, D.FEAT, true); return b.ok ? { v: b.v } : null; },
  title: () => '類別與提醒', okLabel: () => '存檔',
  back: () => ({ params: {}, view: 'stores' }), backText: () => '設備清冊',
  html: (env, d) => U.card(
    U.field('設備類別', `<p class="eng-hint">類別只能停用、不能刪掉（舊的設備還用得到）。停用的類別不會出現在選單。至少要留一個使用中的類別。</p>`
      + (d.v.me.equipCats || []).map((s) => `<div class="eng-set">${U.input('ec_' + s.code, { attrs: { maxlength: '10', 'aria-label': `類別名稱：${s.name}` } })}${U.chips([{ v: '', text: '使用中' }, { v: '1', text: '停用' }], { name: 'eoff_' + s.code })}</div>`).join(''))
    + U.field(`新增一個類別${opt('可不填')}`, U.input('ec_new', { placeholder: '例：冷凍冷藏', attrs: { maxlength: '10' } }))
    + U.field('保養到期前幾天開始提醒', U.input('equip_remind_days', { inputmode: 'numeric', placeholder: '例：14' }), '1～90 天；快到保養日的設備會出現在首頁提醒與「保養到期」'), 'eng-form'),
  initial: (env, d) => {
    const o = { equip_remind_days: String((d.v.settings && d.v.settings.equipRemindDays) || 14), ec_new: '' };
    (d.v.me.equipCats || []).forEach((s) => { o['ec_' + s.code] = s.name; o['eoff_' + s.code] = s.off ? '1' : ''; });
    return o;
  },
  missing: (v, d) => {
    const cats = d.v.me.equipCats || [];
    for (const s of cats) if (!String(v['ec_' + s.code] || '').trim()) return '類別的名稱不能空白';
    if (cats.length && cats.every((s) => v['eoff_' + s.code] === '1') && !String(v.ec_new || '').trim()) return '至少要留一個使用中的類別';
    const n = Number(v.equip_remind_days);
    if (!Number.isInteger(n) || n < 1 || n > 90) return '天數要填 1～90 的整數';
    return Object.keys(settingChanges(v, d.v.me)).length ? '' : '還沒有改任何東西';
  },
  submit: async (v, env, d) => {
    const ch = settingChanges(v, d.v.me);
    let last = null;
    for (const key of Object.keys(ch)) {
      const r = await Api.saveSetting(key, ch[key], ((d.v.me.settingsAt || d.v.settingsAt) || {})[key]);
      if (!r.ok) { if (r.field || r.code === 'bad_request') r.field = settingErrField(key, r); return r; }
      last = r;
    }
    return last || { ok: true };
  },
  done: () => ({ toast: '設定存好了', params: {}, view: 'stores' })
};

export const FORMS = { 'eq-new': equipForm(false), 'eq-edit': equipForm(true), 'mt-add': MT_ADD, 'mt-void': MT_VOID, 'eq-retire': EQ_RETIRE, 'eq-settings': EQ_SETTINGS };
export const page = makeFormPage(FORMS, 'eq');
export { idsOf };
