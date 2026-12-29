/**
 * modules/eng-repair/forms.js — 報修派工與廠商的所有「要填的東西」：整頁表單（沒有彈出框、沒有點外面就關的東西）。
 * 一頁表單＝返回列＋標題＋欄位（卡片）＋固定在底部的存檔列（左邊一句還缺什麼）。網址是 ?form=名稱&…，瀏覽器／手機的上一頁就是返回。
 * 做法照第一批的 eng-shared/forms.js（那一檔不改，這裡自己有一份）：
 *  - 打過的字每次輸入都存進草稿（draft.js：sessionStorage）：按返回、切到別頁、重新整理再回來都還在；存檔成功或按「放棄」才清掉。
 *  - 送出中按鈕停用、寫「存檔中…」，連點只送一次；新增類的編號跟著草稿存，斷線重按用同一個編號（後端認得是同一筆）。
 *  - 差別：後端回錯帶 field（或能從錯誤碼猜出是哪一格）→ 那一格紅框＋一行白話，游標放進去；
 *    後端明確說不行（不是斷線）→ req_id 換新的；conflict／vendor_off → 把手上打的存起來、重畫成最新的、打的字不動。
 *  - 試跑模式（?dryrun=1）：平台攔下寫入，講「試跑模式：這次沒有真的存下去」，不清草稿。
 */
'use strict';

import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as Draft from '../eng-shared/draft.js';
import * as Up from '../eng-shared/uploader.js';
import * as Pick from '../eng-shared/ext-pick.js';
import * as Api from '../eng-shared/ext-api.js';
import * as D from './data.js';

const E = U.esc;
const opt = (txt) => ` <span class="eng-muted">${txt}</span>`;
const wd = (name, more) => `<span data-wd="${E(name)}"></span>${more ? (more.startsWith('　') ? '' : '　') + more : ''}`;
const dateIn = (name, v) => U.input(name, { type: 'date', attrs: v && v.today ? { max: v.today } : {} });
const goParams = (b) => Object.assign({}, b.params, b.view ? { _view: b.view } : {});
const STEP_TITLE = { doing: '廠商開始處理', check: '廠商說修好了', closed: '確認結案' };
const STEP_FROM = { doing: 'sent', check: 'doing', closed: 'check' };
const STEP_TOAST = { sent: '派給廠商了', doing: '已標成廠商處理中', check: '已標成完工，等你確認', closed: '結案了' };
const EDITABLE = ['wait', 'sent', 'doing', 'check'];
const money = (s) => String(s == null ? '' : s).replace(/[,\s]/g, '');
/**
 * 「還缺什麼」的規則寫成一支函式：缺的話回 [白話, 欄位名]，齊了回 null。
 * 同一份規則拿出兩個東西：missing（只要白話，底部那一句）與 missingAt（欄位名，要標紅框的那一格；沒有對應欄位＝'' ＝只講白話）。
 * 前端自己的必填檢查跟後端回的錯誤（field）走同一條路：reportError。
 */
const rules = (fn) => ({
  missing: (...a) => { const r = fn(...a); return r ? r[0] : ''; },
  missingAt: (...a) => { const r = fn(...a); return r && r[1] ? r[1] : ''; }
});

/* ───────────────────────── 共用小塊 ───────────────────────── */

const siteField = (v, locked, name) => (locked
  ? U.field('哪一家店', U.note('已經派給廠商了，不能換店。要換，請先退回到「待處理」。'))
  : U.field('哪一家店', Pick.sitePick(v.sites, '', name || 'site'), '門市用 LINE 報修的那一家；還沒對應門市的新店，點有「新店」標記的'));
/**
 * 建單的照片／影片格（整個系統只有這一格收影片）：kind media＝照片或影片；影片 mp4／mov、每支 ≤20MB、最多 3 支，原檔照傳不壓縮。
 * 不加 capture：手機才能從相簿選已經錄好的影片（點了會跳出「拍照或錄影／照片圖庫／選擇檔案」）。至少要 1 張照片，只有影片不行（後端 need_photo）。
 */
export const REPAIR_ACCEPT = 'image/*,video/mp4,video/quicktime';
const reqFields = (v, o) => (o.noPhoto ? '' : U.field('照片（至少 1 張）', U.uploadBox('拍照或選照片、影片', '可附照片，或最多 3 支影片（每支 20MB 以內）', 'photos', { kind: 'media', accept: REPAIR_ACCEPT, maxVideo: 3 }), '至少要有 1 張照片（只有影片不行）；影片只收 mp4、mov，傳的時候請留在這一頁'));
/**
 * 「連到設備」（第四批）：設備功能已初始化、而且這個人進得去（engExtMe.features.equip：inited 且 open）才會出現；
 * 選了店才列出那家店「使用中」的設備（wireEquip 負責），換店要清掉已選的設備。沒開的時候整格不出現（表單與送出的內容都跟以前一樣）。
 * 報修已正式使用、設備還在試用：整格不畫（這時只會列出測試設備，選了後端一定擋：正式報修單不能連測試設備）。
 */
export const equipOpen = (v) => {
  const fs = v && v.me && v.me.features;
  const f = fs && fs.equip;
  if (!(f && f.inited && f.open)) return false;
  return !(fs.repair && fs.repair.live && !f.live);
};
/** 設備膠囊：「不連」＋這家店使用中的設備（rows：engEquipList 的 rows）；picked 不在名單裡（例如設備後來報廢）也留一格，舊資料才看得到 */
export function equipChips(rows, picked, pickedName) {
  const list = (rows || []).map((r) => ({ v: r.id, text: `${E(r.name)}${r.catName || r.brandModel ? `（${[r.catName, r.brandModel].filter(Boolean).map(E).join('・')}）` : ''}` }));
  if (picked && !list.some((x) => x.v === picked)) list.push({ v: picked, text: pickedName ? `${E(pickedName)}（目前連的設備）` : '（已選的設備）' });
  return U.chips([{ v: '', text: '不連' }].concat(list), { name: 'equip_id', picked: picked || '' });
}
/** 修改報修時第一次畫就先放一格「目前連的設備」並選好（設備清單是非同步讀的；沒有這一格，表單讀到空字串，存檔會把連結悄悄清掉） */
const equipField = (v, cur) => (equipOpen(v)
  ? U.field(`連到設備${opt('可不選')}`, cur && cur.id ? equipChips([], cur.id, cur.name) : equipChips([], ''), '先選上面的店，才會列出那家店使用中的設備；換店之後要重新選') : '');
function repairFields(v, o) {
  return U.card(
    siteField(v, o.lockSite) +
    U.field('狀況（一句話）', U.input('title', { placeholder: '例：冷藏櫃不冷', attrs: { maxlength: '60' } })) +
    U.field(`詳細說明${opt('可不寫')}`, U.textarea('detail', { rows: 3, placeholder: '例：下午開始溫度 12 度', attrs: { maxlength: '1000' } })) +
    U.field(`類別${opt('可不選')}`, Pick.skillChips(v.skills, { name: 'skill', first: { v: '', text: '先不選' } }), '派工的時候會用它先挑出對的廠商') +
    U.field('影響營業嗎', U.chips([{ v: '', text: '不影響營業' }, { v: '1', text: '影響營業' }], { name: 'urgent' }), '影響營業的，首頁會標成紅色') +
    U.field('門市報修日', dateIn('reported_on', v), wd('reported_on', '門市在 LINE 報修的那一天，不能晚於今天')) +
    U.field(`誰報的${opt('可不填')}`, U.input('reporter', { placeholder: '例：示範店長', attrs: { maxlength: '20' } })) +
    equipField(v, o.equip) +
    reqFields(v, o), 'eng-form');
}
const repairInit = (r) => ({ site: r.site, title: r.title || '', detail: r.detail || '', skill: r.skill || '', urgent: r.urgent === '1' || r.urgent === true ? '1' : '', reported_on: r.reportedOn || '', reporter: r.reporter || '', equip_id: r.equip && r.equip.id ? r.equip.id : '' });

/** 設備清單還在讀的報修單（wireEquip 開始時放進來、讀完拿掉）；changes() 看它決定要不要送 equip_id */
const EQUIP_LOADING = new WeakSet();
/**
 * 接上「連到設備」：選了店就去讀那家店使用中的設備排進膠囊；換店（跟上一次選的不一樣）清掉已選的設備；草稿還原與修改時，沿用原本選的。
 * 這一格沒有畫出來（設備功能沒開）就什麼都不做。回清理函式。
 */
export function wireEquip(box, o) {
  if (!box.querySelector('.eng-chips[data-name="equip_id"]')) return null;
  const rep = o.data && o.data.repair ? o.data.repair : null;
  if (rep) EQUIP_LOADING.add(rep);                // 設備清單還沒讀完：changes() 不送 equip_id（見下）
  const picked0 = () => (box.querySelector('.eng-chips[data-name="equip_id"] .eng-chip.is-on') || { getAttribute: () => '' }).getAttribute('data-v') || '';
  const siteOf = () => { const g = box.querySelector('.eng-chips[data-name="site"] .eng-chip.is-on'); return g ? g.getAttribute('data-v') : (rep ? rep.site : ''); };
  let seq = 0;
  let lastSite = siteOf();
  let gone = false;
  const load = async (want, resave) => {
    const mine = (seq += 1);
    const site = siteOf();
    const rows = site ? await D.equipOfSite(site) : [];
    if (mine !== seq || gone) return;
    const holder = box.querySelector('.eng-chips[data-name="equip_id"]');
    if (!holder) return;
    const keepOld = rep && rep.equip && want === rep.equip.id && site === rep.site;
    const picked = rows.some((r) => r.id === want) || keepOld ? want : '';
    holder.outerHTML = equipChips(rows, picked, keepOld ? rep.equip.name : '');
    if (rep) EQUIP_LOADING.delete(rep);
    // 還原草稿後的第一次讀完：把套回去的設備也寫回草稿（草稿裡的設備不會因為清單讀完前的任何一次存檔而掉成「不連」）；其他情況只更新底部那句話，不存草稿（沒動過的表單不留草稿）
    if (resave && typeof o.change === 'function') o.change();
    else if (typeof o.refresh === 'function') o.refresh();
  };
  const onSite = (e) => {
    if (!(e.target.closest && e.target.closest('.eng-chips[data-name="site"] .eng-chip'))) return;
    setTimeout(() => { const s = siteOf(); const changed = s !== lastSite; lastSite = s; load(changed ? '' : ((box.querySelector('.eng-chips[data-name="equip_id"] .eng-chip.is-on') || { getAttribute: () => '' }).getAttribute('data-v') || '')); }, 0);
  };
  box.addEventListener('click', onSite);
  // 第一次讀：沿用畫面上已經選著的（修改＝原本連的那一格）；還原的草稿裡選過的設備（o.restored＝草稿值；那時膠囊只有「不連」，畫面上選不到）清單讀完套回去，
  // 清單讀完前先放一格「（已選的設備）」選著，讓這段時間任何一次存草稿都不會把它掉成「不連」；那台設備已經不在清單（報廢、換店…）就維持「不連」
  if (siteOf()) {
    const want0 = (o.restored && o.restored.equip_id) || (o.values && o.values.equip_id) || picked0();
    if (o.restored && o.restored.equip_id && !picked0()) {
      const h0 = box.querySelector('.eng-chips[data-name="equip_id"]');
      if (h0) h0.outerHTML = equipChips([], want0, rep && rep.equip && rep.equip.id === want0 ? rep.equip.name : '');
    }
    load(want0, !!o.restored);
  } else EQUIP_LOADING.delete(rep);
  return () => { gone = true; box.removeEventListener('click', onSite); };
}
const lead = (r) => U.lead(E(r.store), E(r.title));

/* ───────────────────────── 各張表單 ───────────────────────── */

export const FORMS = {
  'rp-new': {
    view: 'tickets',
    title: () => '新增報修', okLabel: () => '建立報修單',
    load: async () => ({}),
    back: () => ({ params: {} }), backText: () => '全部報修單',
    html: (env) => repairFields(env.v, {}),
    initial: (env) => ({ site: '', skill: '', urgent: '', reported_on: env.v.today }),
    wire: wireEquip,
    ...rules((v, d, up, box, env) => (!v.site ? ['還沒選是哪一家店', 'site'] : !v.title ? ['還沒寫狀況', 'title'] : !v.reported_on ? ['還沒選門市報修日', 'reported_on'] : v.reported_on > env.v.today ? ['門市報修日不能晚於今天', 'reported_on'] : (up.photoOk === undefined ? up.ok : up.photoOk) < 1 ? ['還沒附照片（至少 1 張）', 'photos'] : null)),
    submit: (v, env, d, up, h) => D.createRepair({ id: h.id('ER'), site: v.site, title: v.title, detail: v.detail, skill: v.skill, urgent: v.urgent === '1', reported_on: v.reported_on, reporter: v.reporter, photos: up.ids, equip_id: v.equip_id }),
    done: (res) => ({ toast: '報修單建好了', params: { id: res.id } })
  },
  'rp-edit': {
    view: 'tickets',
    load: async (env) => { const d = await D.getRepair(env.params.id); return d && d.repair && EDITABLE.includes(d.repair.state) ? d : null; },
    title: () => '修改報修內容', okLabel: () => '存檔',
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.repair.title),
    html: (env, d) => repairFields(env.v, { noPhoto: true, lockSite: d.repair.state !== 'wait', equip: d.repair.equip }),
    initial: (env, d) => repairInit(d.repair),
    wire: wireEquip,
    ...rules((v, d) => {
      if (!v.title) return ['狀況不能空白', 'title'];
      const ch = changes(v, d.repair);
      return Object.keys(ch).length ? null : ['還沒有改任何東西', ''];
    }),
    submit: (v, env, d, up, h) => D.saveRepair(d.repair.id, d.repair.ver, changes(v, d.repair), h.reqId),
    done: (res, env) => ({ toast: '改好了', params: { id: env.params.id } })
  },
  'rp-dispatch': {
    view: 'tickets',
    load: async (env) => {
      const d = await D.getRepair(env.params.id);
      if (!d || !d.repair || d.repair.state !== 'wait') return null;
      const vs = await D.listVendors({});
      return { d, vendors: ((vs && vs.rows) || []).filter((x) => x.state !== 'off') };
    },
    title: () => '派廠商', okLabel: () => '派給這家',
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, x) => E(x.d.repair.title),
    reloadOn: ['vendor_off'],
    html: (env, x) => lead(x.d.repair) + U.card(
      U.field('挑廠商', U.chips([{ v: '', text: '全部類別' }].concat(env.v.skills.filter((s) => !s.off).map((s) => ({ v: s.code, text: E(s.name) }))), { name: 'vskill' }) + Pick.vendorPick(x.vendors, '', 'vendor_id')
        + (x.vendors.length ? '' : `<div class="eng-acts">${U.btn('去新增廠商', 'form-nav', { kind: 'primary', attrs: { 'data-go': JSON.stringify({ form: 'vd-new', _view: 'vendors' }) } })}</div>`), '只列使用中的廠商；停用的不會出現') +
      U.field('派工日', dateIn('on', env.v), wd('on', '不能早於報修日，也不能晚於今天')) +
      U.field('派出去之後', U.chips([{ v: 'sent', text: '只先派出去' }, { v: 'doing', text: '廠商已在處理' }, { v: 'check', text: '已修好，等我確認' }], { name: 'to' }), '廠商當天來、當天修好的，可以一次標到位，不用一站一站按'), 'eng-form'),
    initial: (env, x) => ({ vskill: x.d.repair.skill || '', on: env.v.today, to: 'sent', vendor_id: '' }),
    ...rules((v) => (!v.vendor_id ? ['還沒挑廠商', 'vendor_id'] : !v.on ? ['還沒選派工日', 'on'] : null)),
    submit: (v, env, x, up, h) => D.stepRepair(x.d.repair.id, x.d.repair.ver, { to: v.to || 'sent', on: v.on, vendor_id: v.vendor_id }, h.reqId),
    done: (res, env, x, v) => ({ toast: STEP_TOAST[(v && v.to) || 'sent'] || '派出去了', params: { id: env.params.id } })
  },
  'rp-step': {
    view: 'tickets',
    load: async (env) => {
      const d = await D.getRepair(env.params.id);
      const to = env.params.to;
      return d && d.repair && STEP_FROM[to] && d.repair.state === STEP_FROM[to] ? d : null;
    },
    title: (env) => STEP_TITLE[env.params.to] || '換站', okLabel: (env) => (env.params.to === 'closed' ? '確認結案' : '確認'),
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.repair.title),
    html: (env, d) => lead(d.repair) + U.card(
      (env.params.to === 'closed' ? U.note('結案之後只能補備註，不能再改、不能退回、也不能作廢。', 'warn') : '') +
      U.field(env.params.to === 'closed' ? '結案日' : env.params.to === 'check' ? '完工日' : '開始處理日', dateIn('on', env.v), wd('on', '不能早於上一站的日期，也不能晚於今天')) +
      U.field(`備註${opt('可不寫')}`, U.textarea('note', { rows: 2, placeholder: '例：廠商換了壓縮機', attrs: { maxlength: '500' } })) +
      (env.params.to === 'check' ? U.field(`完工照片${opt('可不傳')}`, U.uploadBox('拍照或選照片', '修好之後的樣子', 'photos', { kind: 'photo', camera: true })) : ''), 'eng-form'),
    initial: (env) => ({ on: env.v.today }),
    ...rules((v) => (!v.on ? ['還沒選日期', 'on'] : null)),
    submit: (v, env, d, up, h) => D.stepRepair(d.repair.id, d.repair.ver, { to: env.params.to, on: v.on, note: v.note, photos: up.ids }, h.reqId),
    done: (res, env) => ({ toast: STEP_TOAST[env.params.to] || '好了', params: { id: env.params.id } })
  },
  'rp-back': {
    view: 'tickets',
    load: async (env) => { const d = await D.getRepair(env.params.id); return d && d.repair && ['sent', 'doing', 'check'].includes(d.repair.state) ? d : null; },
    title: () => '退回上一站', okLabel: () => '退回',
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.repair.title),
    html: (env, d) => {
      const to = D.STATE_NAME[({ sent: 'wait', doing: 'sent', check: 'doing' })[d.repair.state]];
      return lead(d.repair) + U.card(
        U.field('退回到哪一站', `<p class="eng-pre"><b>${E(D.STATE_NAME[d.repair.state])}</b> → <b>${E(to)}</b></p>`, d.repair.state === 'sent' ? '退回「待處理」會拿掉目前的廠商，之後要重新派工' : '') +
        U.field('為什麼要退回', U.textarea('reason', { rows: 3, placeholder: '例：零件不對，要重修', attrs: { maxlength: '200' } }), '一定要寫原因，會記在處理紀錄裡'), 'eng-form');
    },
    initial: () => ({}),
    ...rules((v) => (!v.reason ? ['還沒寫退回的原因', 'reason'] : null)),
    submit: (v, env, d, up, h) => D.backRepair(d.repair.id, d.repair.ver, v.reason, h.reqId),
    done: (res, env) => ({ toast: '退回了', params: { id: env.params.id } })
  },
  'rp-note': {
    view: 'tickets',
    load: async (env) => { const d = await D.getRepair(env.params.id); return d && d.repair && d.repair.state !== 'void' ? d : null; },
    title: (env, d) => (d && d.repair.state === 'closed' ? '加備註' : '補一筆處理紀錄'), okLabel: () => '存檔',
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.repair.title),
    html: (env, d) => lead(d.repair) + U.card(
      (d.repair.state === 'closed' ? U.note('這張單已經結案，只能補備註。', '') : '') +
      U.field('寫了什麼', U.textarea('text', { rows: 4, placeholder: '例：廠商說要等零件，週四來', attrs: { maxlength: '500' } })) +
      U.field(`照片${opt('可不傳')}`, U.uploadBox('拍照或選照片', '現場的狀況', 'photos', { kind: 'photo', camera: true })), 'eng-form'),
    initial: () => ({}),
    ...rules((v, d, up) => (!v.text && up.ok < 1 ? ['要寫一句話，或附一張照片', 'text'] : null)),
    submit: (v, env, d, up, h) => D.noteRepair({ id: h.id('EN'), repair_id: d.repair.id, text: v.text, photos: up.ids }),
    done: (res, env) => ({ toast: '紀錄存好了', params: { id: env.params.id } })
  },
  'rp-void': {
    view: 'tickets',
    load: async (env) => { const d = await D.getRepair(env.params.id); return d && d.repair && EDITABLE.includes(d.repair.state) ? d : null; },
    title: () => '作廢這張報修單', okLabel: () => '作廢這張單',
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.repair.title),
    ask: '作廢之後這張單就不能再處理了（會留著紀錄）。確定嗎？',
    html: (env, d) => lead(d.repair) + U.card(
      U.note('例如：建錯了、門市說不用修了。作廢之後不能復原。', 'warn') +
      U.field('為什麼要作廢', U.textarea('reason', { rows: 3, placeholder: '例：重複建單', attrs: { maxlength: '200' } }), '一定要寫原因'), 'eng-form'),
    initial: () => ({}),
    ...rules((v) => (!v.reason ? ['還沒寫作廢的原因', 'reason'] : null)),
    submit: (v, env, d, up, h) => D.voidRepair(d.repair.id, d.repair.ver, v.reason, h.reqId),
    done: (res, env) => ({ toast: '作廢了', params: { id: env.params.id } })
  },

  'vd-new': vendorForm(false),
  'vd-edit': vendorForm(true),
  'vd-quote': {
    view: 'vendors',
    load: async (env) => { const d = await D.getVendor(env.params.id); return d && d.vendor ? d : null; },
    title: () => '新增報價', okLabel: () => '存檔',
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, d) => E(d.vendor.name),
    html: (env, d) => U.lead(E(d.vendor.name), '記下這家廠商報的價；停用的廠商也可以補報價') + U.card(
      U.field('報價標題', U.input('title', { placeholder: '例：冷藏櫃壓縮機更換', attrs: { maxlength: '60' } })) +
      U.field('報價日', dateIn('on', env.v), wd('on', '不能晚於今天')) +
      U.field(`金額（元）${opt('可不填')}`, U.input('amount', { inputmode: 'numeric', placeholder: '例：38000' }), '只填整數，不用打小數點和文字') +
      U.field(`連到哪一張報修單${opt('可不選')}`, U.chips([{ v: '', text: '不連' }].concat((d.repairs || []).slice(0, 10).map((x) => ({ v: x.id, text: `${E(x.store)}・${E(x.title)}` }))), { name: 'ref_id' })) +
      U.field(`報價單檔案${opt('可不傳')}`, U.uploadBox('拍照或選檔案', '照片或 PDF 都可以（PDF 最大 20 MB），最多 5 個', 'files', { kind: 'doc' })) +
      U.field(`備註${opt('可不寫')}`, U.textarea('note', { rows: 2, attrs: { maxlength: '500' } })), 'eng-form'),
    initial: (env) => ({ on: env.v.today, ref_id: '' }),
    ...rules((v, d, up) => (!v.title ? ['還沒寫報價標題', 'title'] : !v.on ? ['還沒選報價日', 'on'] : v.amount && !/^\d+$/.test(money(v.amount)) ? ['金額只能填整數元', 'amount'] : up.ok > 5 ? ['報價單檔案最多 5 個', 'files'] : null)),
    submit: (v, env, d, up, h) => D.addQuote({ id: h.id('EN'), vendor_id: d.vendor.id, on: v.on, title: v.title, amount: v.amount ? Number(money(v.amount)) : null, files: up.ids, ref_id: v.ref_id, note: v.note }),
    done: (res, env) => ({ toast: '報價存好了', params: { id: env.params.id } })
  },
  'vd-qvoid': {
    view: 'vendors',
    load: async (env) => { const d = await D.getVendor(env.params.id); const q = d && (d.quotes || []).find((x) => x.id === env.params.q); return q ? { d, q } : null; },
    title: () => '作廢這筆報價', okLabel: () => '作廢',
    back: (env) => ({ params: { id: env.params.id } }), backText: (env, x) => E(x.d.vendor.name),
    html: (env, x) => U.lead(E(x.q.title), x.q.amount == null || x.q.amount === '' ? '沒填金額' : `${U.money(x.q.amount)} 元`) + U.card(
      U.field('為什麼要作廢', U.textarea('reason', { rows: 3, placeholder: '例：打錯金額', attrs: { maxlength: '200' } }), '一定要寫原因'), 'eng-form'),
    initial: () => ({}),
    ...rules((v) => (!v.reason ? ['還沒寫作廢的原因', 'reason'] : null)),
    submit: (v, env, x, up, h) => D.voidQuote(x.q.id, x.q.ver, v.reason, h.reqId),
    done: (res, env) => ({ toast: '作廢了', params: { id: env.params.id } })
  },
  'vd-settings': {
    view: 'vendors',
    load: async (env) => { const b = await Api.boot(env.ctx, D.FEAT, true); return b.ok ? { v: b.v } : null; },
    title: () => '類別與提醒', okLabel: () => '存檔',
    back: () => ({ params: {} }), backText: () => '全部廠商',
    html: (env, d) => U.card(
      U.field('報修類別', `<p class="eng-hint">類別只能停用、不能刪掉（舊的報修單還用得到）。停用的類別不會出現在選單。</p>`
        + (d.v.skills || []).map((s) => `<div class="eng-set">${U.input('sk_' + s.code, { attrs: { maxlength: '10', 'aria-label': `類別名稱：${s.name}` } })}${U.chips([{ v: '', text: '使用中' }, { v: '1', text: '停用' }], { name: 'off_' + s.code })}</div>`).join(''))
      + U.field(`新增一個類別${opt('可不填')}`, U.input('sk_new', { placeholder: '例：玻璃', attrs: { maxlength: '10' } }))
      + U.field('派出去幾天還沒修好要提醒', U.input('repair_slow_days', { inputmode: 'numeric', placeholder: '例：7' }), '1～60 天；超過的報修單會出現在首頁提醒'), 'eng-form'),
    initial: (env, d) => {
      const o = { repair_slow_days: String((d.v.settings && d.v.settings.repairSlowDays) || 7), sk_new: '' };
      (d.v.skills || []).forEach((s) => { o['sk_' + s.code] = s.name; o['off_' + s.code] = s.off ? '1' : ''; });
      return o;
    },
    ...rules((v, d) => {
      for (const s of d.v.skills || []) if (!String(v['sk_' + s.code] || '').trim()) return ['類別的名稱不能空白', 'sk_' + s.code];
      const n = Number(v.repair_slow_days);
      if (!Number.isInteger(n) || n < 1 || n > 60) return ['幾天要填 1～60 的整數', 'repair_slow_days'];
      return Object.keys(settingChanges(v, d.v)).length ? null : ['還沒有改任何東西', ''];
    }),
    submit: async (v, env, d) => {
      const ch = settingChanges(v, d.v);
      let last = null;
      for (const key of Object.keys(ch)) {
        const r = await Api.saveSetting(key, ch[key], (d.v.settingsAt || {})[key]);
        if (!r.ok) { if (r.field || r.code === 'bad_request') r.field = settingErrField(key, r); return r; }
        last = r;
      }
      return last || { ok: true };
    },
    done: () => ({ toast: '設定存好了', params: {} })
  }
};

function vendorForm(edit) {
  return {
    view: 'vendors',
    load: async (env) => { if (!edit) return {}; const d = await D.getVendor(env.params.id); return d && d.vendor ? d : null; },
    title: () => (edit ? '修改廠商資料' : '新增廠商'), okLabel: () => '存檔',
    back: (env) => (edit ? { params: { id: env.params.id } } : { params: {} }), backText: (env, d) => (edit ? E(d.vendor.name) : '全部廠商'),
    html: (env) => U.card(
      U.field('廠商名稱', U.input('name', { placeholder: '例：示範水電行', attrs: { maxlength: '40' } })) +
      U.field(`聯絡人${opt('可不填')}`, U.input('contact', { placeholder: '例：示範師傅', attrs: { maxlength: '20' } })) +
      U.field(`電話${opt('可不填')}`, U.input('phone', { type: 'tel', inputmode: 'tel', placeholder: '例：0900-000-001', attrs: { maxlength: '20' } })) +
      U.field(`專長${opt('可多選、可不選')}`, Pick.skillChips(env.v.skills, { name: 'skills', multi: true })) +
      U.field(`備註${opt('可不寫')}`, U.textarea('note', { rows: 3, attrs: { maxlength: '500' } })), 'eng-form'),
    initial: (env, d) => (edit
      ? { name: d.vendor.name || '', contact: d.vendor.contact || '', phone: d.vendor.phone || '', skills: (d.vendor.skills || []).map((s) => s.code), note: d.vendor.note || '' }
      : { skills: [] }),
    ...rules((v) => (!v.name ? ['還沒寫廠商名稱', 'name'] : null)),
    submit: (v, env, d, up, h) => D.saveVendor({ id: edit ? d.vendor.id : h.id('EW'), ver: edit ? d.vendor.ver : undefined, name: v.name, contact: v.contact, phone: v.phone, skills: v.skills || [], note: v.note }, h.reqId),
    done: (res, env) => ({ toast: edit ? '改好了' : '廠商建好了', params: { id: res.id || env.params.id } })
  };
}

/** 修改報修：只送有改的欄位（派了廠商之後不能換店，所以不是待處理就不送 site） */
export function changes(v, r) {
  const init = repairInit(r);
  const out = {};
  ['title', 'detail', 'skill', 'urgent', 'reported_on', 'reporter'].forEach((k) => { if (String(v[k] == null ? '' : v[k]) !== String(init[k])) out[k] = v[k] == null ? '' : v[k]; });
  if (r.state === 'wait' && v.site && v.site !== init.site) out.site = v.site;
  // 設備那一格沒畫出來（設備功能沒開）就不碰，免得把原本連的設備清掉；
  // 設備清單還沒讀完、而且沒換店：空字串不是使用者選的（畫面上那一格還沒就位）→ 不送，原本連的設備不動
  const loading = EQUIP_LOADING.has(r) && !('site' in out);
  if (v.equip_id !== undefined && String(v.equip_id || '') !== String(init.equip_id) && !(loading && !v.equip_id)) out.equip_id = v.equip_id || '';
  return out;
}
/**
 * 設定存檔的錯誤要標在哪一格：後端 engExtSettingSave 的 bad_request 一律說 field 是 'value'（不是畫面上輸入框的名字）。
 * 天數（repair_slow_days）：畫面上就是那一格；類別清單（skills）：一個清單對到好幾格，指不出是哪一格 → 回空字串，顯示成一般訊息。
 * 其他的 field（例 key）本來就沒有對應的格子，也一律當一般訊息。
 */
export function settingErrField(key, r) {
  const f = r && r.field;
  if (key === 'repair_slow_days' && (f === 'value' || (!f && r && r.code === 'bad_request'))) return 'repair_slow_days';
  return '';
}
/** 設定頁：有改的 key → 要存的值（skills 一次存整份；新類別不給 code，由後端產生） */
export function settingChanges(v, me) {
  const out = {};
  const cur = me.skills || [];
  const next = cur.map((s) => ({ code: s.code, name: String(v['sk_' + s.code] || '').trim(), off: v['off_' + s.code] === '1' }));
  const nw = String(v.sk_new || '').trim();
  if (nw) next.push({ name: nw, off: false });
  const changed = next.length !== cur.length || next.some((s, i) => cur[i] && (s.name !== cur[i].name || !!s.off !== !!cur[i].off));
  if (changed) out.skills = next;
  const was = String((me.settings && me.settings.repairSlowDays) || 7);
  if (String(Number(v.repair_slow_days)) !== was) out.repair_slow_days = String(Number(v.repair_slow_days));
  return out;
}

/* ───────────────────────── 整頁表單的外殼 ───────────────────────── */

const keyOf = (env) => {
  const u = (env.ctx && env.ctx.user && (env.ctx.user.id || env.ctx.user.name)) || '';
  const p = env.params;
  return ['rp', p.form, u, p.id || '', p.to || '', p.q || ''].join(':');
};
const upMessage = (up) => (up.busy ? '檔案上傳中，等一下…' : up.fail ? `第 ${up.failIdx.join('、')} 個沒傳上去：點「重傳這張」，或移除它` : '');
const flash = new Map();        // 重畫之後要補講的一句話（key → 文字）

/** 把後端回的錯誤標在對應欄位：找得到回 true（欄位紅框＋一行白話＋游標），找不到回 false（只在底部那句講） */
export function markField(box, name, message) {
  box.querySelectorAll('.eng-field.is-err').forEach((f) => f.classList.remove('is-err'));
  box.querySelectorAll('.eng-field-e').forEach((p) => p.remove());
  if (!name) return false;
  const el = box.querySelector(`[name="${name}"], .eng-chips[data-name="${name}"], .eng-up[data-name="${name}"]`);
  const fld = el && el.closest ? el.closest('.eng-field') : null;
  if (!fld) return false;
  fld.classList.add('is-err');
  const p = document.createElement('p');
  p.className = 'eng-field-e';
  p.setAttribute('role', 'alert');
  p.textContent = message;
  fld.appendChild(p);
  try { if (el.focus && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) el.focus(); (fld.scrollIntoView || (() => {})).call(fld, { block: 'center' }); } catch (_) { /* 沒有畫面環境 */ }
  return true;
}

/** 後端錯誤要標在哪一格：後端明講的 field 優先，沒有就用 ext-api 依錯誤碼猜的（r.guess） */
export const errorField = (r) => (r && (r.field || r.guess)) || '';
/**
 * 錯誤標在欄位上的唯一入口：前端自己的必填檢查（def.missingAt）與後端回的 field／猜的欄位（errorField）都走這裡。
 * 欄位名先查這張表單自己的別名（def.fieldMap，目前沒有表單需要），再交給 markField 找那一格；找不到（這張表單上沒有這一格）回 false，呼叫的人只講底部那一句。
 */
export function reportError(box, def, field, message) {
  const name = (def && def.fieldMap && def.fieldMap[field]) || field || '';
  return markField(box, name, message);
}

/**
 * 一次只送一個：busy 期間再按不會再送。回 { run(fn) }；測試直接用它驗「連點只送一次」。
 * fn 回的東西原樣回傳；送出中再呼叫 run 回 { ok:false, busy:true }
 */
export function guard() {
  let busy = false;
  return {
    get busy() { return busy; },
    async run(fn) {
      if (busy) return { ok: false, busy: true };
      busy = true;
      try { return await fn(); } catch (_) { return { ok: false, network: true, error: Api.EXT_ERR.network }; } finally { busy = false; }
    }
  };
}

/** 畫一頁表單。回 { html, after(host) }；找不到的回一頁說明 */
export async function page(env) {
  const def = FORMS[env.params.form];
  const back0 = (b) => U.backRow(b.text, C.goAttr(goParams(b)));   // backText 回來的字已經跳脫過
  if (!def) return { html: back0({ text: '回上一頁', params: {} }) + U.empty('找不到這張表單', ''), after: () => () => {} };
  const data = await def.load(env);
  if (data == null) {
    return { html: back0({ text: '回上一頁', params: {} }) + U.empty('找不到要改的東西', '可能已經被改掉、結案或作廢了，回上一頁看看'), after: () => () => {} };
  }
  const b = def.back(env, data);
  const html = back0({ text: def.backText(env, data), params: b.params, view: b.view })
    + U.pageTitle(E(def.title(env, data)))
    + `<div class="eng-stack eng-fbody" data-form="${E(env.params.form)}">`
    + `<p class="eng-note eng-draft" hidden>上次沒填完的字幫你留著，接著填就好。</p>`
    + def.html(env, data)
    + `<div class="eng-end">${U.link('放棄，不存了', 'form-discard')}</div>`
    + `</div>`
    + U.footerBar('', U.btn(E(def.okLabel(env, data)), 'form-ok', { kind: 'primary' }));

  const after = (host) => {
    const box = host.querySelector('.eng-fbody');
    const note = host.querySelector('.eng-foot-n');
    const okBtn = host.querySelector('[data-act="form-ok"]');
    const key = keyOf(env);
    const meta = Draft.meta(key);
    const h = {
      id: (prefix) => { meta.ids = meta.ids || {}; if (!meta.ids[prefix]) { meta.ids[prefix] = Api.newId(prefix); Draft.saveMeta(key, meta); } return meta.ids[prefix]; },
      get reqId() { if (!meta.reqId) { meta.reqId = Api.newReq(); Draft.saveMeta(key, meta); } return meta.reqId; }
    };
    const sendG = guard();
    let closed = false;
    const label = okBtn.textContent;
    const vals = () => U.read(box);
    const miss = () => { const up = Up.status(box); return upMessage(up) || def.missing(vals(), data, up, box, env) || ''; };
    const say = (text, bad) => { note.textContent = text; note.classList.toggle('is-bad', bad !== false); };
    const wds = () => box.querySelectorAll('[data-wd]').forEach((p) => { const i = box.querySelector(`[name="${p.getAttribute('data-wd')}"]`); p.textContent = i && i.value ? C.dw(i.value) : ''; });
    const refresh = () => {
      if (closed) return;
      const m = miss();
      note.classList.remove('is-bad');
      note.textContent = m || '';
      okBtn.classList.toggle('btn-primary', !m);
      okBtn.classList.toggle('btn-secondary', !!m);
      wds();
    };
    const onChange = () => {
      if (closed) return;
      box.querySelectorAll('.eng-field.is-err').forEach((f) => f.classList.remove('is-err'));
      box.querySelectorAll('.eng-field-e').forEach((p) => p.remove());
      Draft.save(key, { values: vals(), uploads: Up.snapshot(box) });
      refresh();
    };

    U.wireForm(box);
    Pick.wirePick(box);
    box.querySelectorAll('.eng-up[data-name]').forEach((w) => Up.mount(w, onChange, (name, why) => { refresh(); say(`「${name}」${why}`); }));
    const saved = Draft.load(key);
    if (saved && Draft.hasContent(saved)) {
      U.fill(box, saved.values);
      Up.restore(box, saved.uploads);
      box.querySelector('.eng-draft').hidden = false;
    } else {
      U.fill(box, def.initial(env, data));
    }
    Pick.applyPick(box);
    const baseline = JSON.stringify(vals());   // 剛畫好時的樣子：去別頁（例：新增廠商）前拿來比，沒改就不存草稿（同 eng-shared/forms.js draftChanged）
    // 表單自己的動態行為（目前只有「連到設備」）；要拿到還原草稿之前的值，才知道原本選了哪一台
    // restored＝這次有還原草稿才有值（草稿裡的欄位值），沒還原＝null；wireEquip 靠它把草稿選過的設備套回去
    const stopWire = def.wire ? def.wire(box, { env, data, change: onChange, refresh, restored: saved && Draft.hasContent(saved) ? saved.values : null, values: saved && Draft.hasContent(saved) ? saved.values : def.initial(env, data) }) : null;
    refresh();
    if (flash.has(key)) { say(flash.get(key)); flash.delete(key); }
    box.addEventListener('input', onChange);
    box.addEventListener('change', onChange);
    box.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.eng-chip, .eng-seg-b')) onChange(); });

    const leave = (to) => env.nav(to.params || {}, to.view);
    const attempt = async () => {
      if (sendG.busy) return;                       // 送出中：再按沒有用（也不動按鈕的樣子）
      const m = miss();
      if (m) {   // 前端自己的必填檢查：跟後端回錯同一條路——對得到欄位就紅框＋欄位下一行白話＋捲到那一格，對不到才只講底部那一句
        say(m);
        const at = !upMessage(Up.status(box)) && def.missingAt ? def.missingAt(vals(), data, Up.status(box), box, env) : '';
        if (at) reportError(box, def, at, m);
        return;
      }
      if (def.ask && !(await env.confirm(def.ask))) return;
      const sent = vals();
      okBtn.disabled = true; okBtn.textContent = '存檔中…';
      const res = await sendG.run(() => def.submit(sent, env, data, Up.status(box), h));
      okBtn.disabled = false; okBtn.textContent = label;
      if (res && res.ok) {
        closed = true;
        Draft.clear(key);
        const to = def.done(res, env, data, sent);
        env.toast(to.toast || '存好了', 'ok');
        leave(to.params || to.view ? to : b);
        return;
      }
      const r = res || { error: Api.EXT_ERR.network, network: true };
      if (r.dryrun) { env.toast('試跑模式：這次沒有真的存下去', 'info'); say('試跑模式：這次沒有真的存下去', false); return; }
      if (r.network) { say(r.error || Api.EXT_ERR.network); return; }   // 斷線：打的字都在，重按用同一個 req_id
      delete meta.reqId; Draft.saveMeta(key, meta);                       // 後端明確說不行：下一次是新的一次嘗試
      if (r.conflict || (def.reloadOn || []).includes(r.code)) {
        Draft.save(key, { values: vals(), uploads: Up.snapshot(box) });   // 手上打的字存起來，重畫成最新的
        flash.set(key, r.conflict ? `${r.error}（你打的字都還在，看一下再按一次）` : r.error);
        closed = true;
        env.rerender();
        return;
      }
      const field = errorField(r);
      const shown = reportError(box, def, field, r.error);
      say(shown ? `${r.error}（看上面紅框的那一格）` : r.error);
    };
    const onClick = async (e) => {
      const a = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!a || !host.contains(a)) return;
      const act = a.getAttribute('data-act');
      if (act === 'form-ok') { e.preventDefault(); await attempt(); }
      else if (act === 'form-nav') {   // 去別的頁（例：去新增廠商）：先把現在填的存進草稿，回來還在
        e.preventDefault();
        if (sendG.busy) return;
        if (JSON.stringify(vals()) !== baseline || Draft.hasContent({ values: {}, uploads: Up.snapshot(box) })) Draft.save(key, { values: vals(), uploads: Up.snapshot(box) });
        let prm = {};
        try { prm = JSON.parse(a.getAttribute('data-go') || '{}'); } catch (_) { prm = {}; }
        const view = prm._view; delete prm._view;
        env.nav(prm, view);
      } else if (act === 'form-discard') {
        e.preventDefault();
        if (sendG.busy) return;
        if (!(await env.confirm('不存了嗎？剛填的會全部清掉。'))) return;
        closed = true;
        Draft.clear(key);
        leave(b);
      }
    };
    host.addEventListener('click', onClick);
    return () => { closed = true; host.removeEventListener('click', onClick); if (typeof stopWire === 'function') stopWire(); };
  };
  return { html, after };
}
