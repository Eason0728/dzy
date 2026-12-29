/**
 * modules/eng-shared/forms.js — 所有「要填的東西」都是整頁表單：開變更單、寫日誌、新增專案、改基本資料、改日期、改待辦、
 * 上傳簽回的報價單、登記請款、點交缺失、上傳圖面、範本。沒有彈出框、沒有點外面就關的東西。
 *
 * 一頁表單＝返回列＋標題＋欄位（卡片）＋固定在底部的「存檔」列（左邊一句還缺什麼）。網址是 ?form=名稱&…，
 * 所以瀏覽器／手機的上一頁就是返回。打過的字每次輸入都存進草稿（draft.js：sessionStorage），按返回、切到別頁、
 * 重新整理再回來都還在；只有「存檔成功」或按「放棄，不存了」才清掉。
 *
 * 送出（資料不遺失）：
 *  - 送出中按鈕停用、寫「存檔中…」，不能連點。
 *  - 新增類的編號、修改類的 req_id 跟著草稿存（draft.meta）：斷線重按、重新整理再按，用的是同一個，後端認得是同一筆。
 *  - 失敗一律顯示後端的白話 message，表單內容保留；網路斷線可原樣重送；
 *    conflict（剛被別人改過）：重讀最新的資料換掉手上那份，但使用者打的字不動，確認後再按一次存檔。
 *  - ops_text_leak／fin_text_leak：把可能出事的欄位標紅、寫出是哪幾格。
 * 前端的「還缺什麼」只是先提示；後端回錯一定處理，不當成已經擋過。
 * 上傳框（拍照或選檔）選好就上傳、一個檔一列，沒傳上去的那一個可以單獨重傳（uploader.js）。
 */
'use strict';

import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';
import * as Draft from './draft.js';
import * as Up from './uploader.js';
import * as Ext from './ext-api.js';
import { defaultPlans } from './sched.js';
import { STATIONS, BRANDS, KINDS, HV_LOCK_MSG, HV_LOCK_EDIT_MSG, HV_LOCK_DEFECT_MSG, HV_OPEN_DEFECT_MSG, HV_MAX, HV_FULL_MSG, OPENED_LOCK_MSG } from './consts.js';

const E = U.esc;
const money = (s) => Number(String(s == null ? '' : s).replace(/[^\d]/g, '')) || 0;
const num = (name, ph) => U.input(name, { inputmode: 'numeric', placeholder: ph });
const opt = (txt) => ` <span class="eng-muted">${txt}</span>`;
const goParams = (b) => Object.assign({}, b.params, b.view ? { _view: b.view } : {});
const dateIn = (name, o) => U.input(name, { type: 'date', attrs: o || {} });

/* ───────────────────────── 共用的欄位 ───────────────────────── */

/** 負責工程師：點選（膠囊），不用打字。名單來自 engMe.staff（工程部在職同仁，加上主管在「管理名單」自己加入、減掉移除的）；「先不選」也是一個選項；目前的人不在名單裡（離職、調部門、被移除）還是列出來，免得存檔時被清掉 */
const pmField = (extra) => {
  const list = Store.staffList().map((x) => ({ v: x.emp, text: E(x.name) }));
  if (extra && extra.emp && !list.some((x) => x.v === extra.emp)) list.push({ v: extra.emp, text: E(extra.name || extra.emp) });
  const manage = `<div class="eng-pm-link">${U.link('管理名單', 'pm-manage')}</div>`;
  if (!list.length) return U.field(`負責工程師${opt('可不選')}`, U.note('名單是空的。點下面的「管理名單」，把負責工程師加進來') + manage + '<input type="hidden" name="pm">', '先不選也可以，之後再補');
  return U.field(`負責工程師${opt('可不選')}`, U.chips([{ v: '', text: '先不選' }].concat(list), { name: 'pm' }) + manage, '點一下選人；選錯了點「先不選」。名單裡沒有要的人，或想拿掉某個人：點「管理名單」');
};

/* ───────────────────────── 管理負責工程師名單（整頁；主管自己加人、移除） ───────────────────────── */

const PM_SHOW = 40;   // 「加人」那一段最多先列幾位，太多請用搜尋縮小
/** 管理名單頁的兩段內容（純字串，測試直接驗）。info：{ candidates, extra, hidden }；staff：目前有效名單 [{emp,name}]；q：搜尋字 */
export function pmCurrentHtml(info, staff) {
  const dept = {};
  ((info && info.candidates) || []).forEach((c) => { dept[c.emp] = c; });
  if (!staff.length) return U.empty('名單是空的', '還沒有人可以選為負責工程師。從下面「加人」點一下就能加進來');
  return U.card(staff.map((x) => {
    const c = dept[x.emp];
    return U.row({ title: E(x.name), sub: E(`${c && c.dept ? c.dept + '・' : ''}員編 ${x.emp}`), right: U.link('移除', 'pm-remove', { 'data-emp': x.emp, 'aria-label': `把 ${x.name} 從名單移除` }) });
  }).join(''));
}
export function pmCandidatesHtml(info, staff, q) {
  const have = {};
  staff.forEach((x) => { have[x.emp] = true; });
  const key = String(q || '').trim().toLowerCase();
  const rest = ((info && info.candidates) || []).filter((c) => !have[c.emp] && (!key || c.name.toLowerCase().includes(key) || c.emp.toLowerCase().includes(key)));
  if (!rest.length) return U.card(U.none(key ? '沒有符合的同仁' : '所有在職同仁都已經在名單裡了'));
  const shown = rest.slice(0, PM_SHOW);
  return U.card(shown.map((c) => U.row({
    title: E(c.name), sub: E(`${c.dept ? c.dept + '・' : ''}員編 ${c.emp}${c.inEng ? '・工程部（之前被移除）' : ''}`),
    right: '<span class="eng-pm-add">加入</span>', act: 'pm-add', attrs: { 'data-emp': c.emp, 'aria-label': `把 ${c.name} 加進名單` }
  })).join('') + (rest.length > shown.length ? U.none(`還有 ${rest.length - shown.length} 位，打姓名或員工編號縮小範圍`) : ''));
}
const pmBack = (env) => (env.params.from === 'proj-edit' && env.params.id ? { id: env.params.id, form: 'proj-edit' } : { form: 'proj-new' });

async function pmPage(env) {
  const back = pmBack(env);
  const top = U.backRow('回到專案表單', C.goAttr(back));
  if (!env.v.edit) return { html: top + U.empty('只有工程部可以管理名單', ''), after: () => () => {} };
  const info = await Store.pmAdminLoad();
  if (!info) return { html: top + U.empty('讀不到名單', '稍後再試一次，或回上一頁'), after: () => () => {} };
  let staff = Store.staffList().slice();
  let q = '';
  const html = top + U.pageTitle('管理負責工程師名單')
    + `<div class="eng-stack eng-pmbox">`
    + U.note('這份名單決定「新增專案」「改基本資料」裡負責工程師可以選誰。拿掉一個人，不會改到已經建好的專案；之後想用他，在下面「加人」再加回來就好。')
    + U.label('目前的名單') + `<div class="eng-pm-cur">${pmCurrentHtml(info, staff)}</div>`
    + U.label('加人') + U.searchBox('打姓名或員工編號找同仁', 'pm-search', '')
    + `<div class="eng-pm-cand">${pmCandidatesHtml(info, staff, '')}</div>`
    + `</div>`
    + U.footerBar('', U.btn('完成，回到專案表單', 'pm-done', { kind: 'primary' }));
  const after = (host) => {
    const box = host.querySelector('.eng-pmbox');
    const cur = box.querySelector('.eng-pm-cur');
    const cand = box.querySelector('.eng-pm-cand');
    const note = host.querySelector('.eng-foot-n');
    let busy = false;
    const draw = () => { cur.innerHTML = pmCurrentHtml(info, staff); cand.innerHTML = pmCandidatesHtml(info, staff, q); };
    const lock = (on) => host.querySelectorAll('.eng-pmbox button, [data-act="pm-add"], [data-act="pm-done"]').forEach((b) => { b.disabled = on; });
    const stopIn = U.onInput(host, (act, el) => { if (act === 'pm-search') { q = el.value; cand.innerHTML = pmCandidatesHtml(info, staff, q); } });
    const onClick = async (e) => {
      const a = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!a || !host.contains(a)) return;
      const act = a.getAttribute('data-act');
      if (act === 'pm-done') { e.preventDefault(); if (!busy) env.nav(back); return; }
      if (act !== 'pm-add' && act !== 'pm-remove') return;
      e.preventDefault();
      if (busy) return;
      busy = true; lock(true); note.classList.remove('is-bad'); note.textContent = '處理中…';
      let res;
      try { res = await Store.pmSave(act === 'pm-add' ? 'add' : 'remove', a.getAttribute('data-emp')); } catch (_) { res = null; }
      busy = false; lock(false);
      if (res && res.ok) {
        staff = res.staff.slice();
        info.extra = res.extra; info.hidden = res.hidden;
        note.textContent = act === 'pm-add' ? '已加進名單' : '已從名單移除';
        draw();
      } else if (res && res.dryrun) {
        note.textContent = '試跑模式：這次沒有真的存下去';
      } else {
        note.classList.add('is-bad');
        note.textContent = (res && res.error) || '沒成功，你的操作沒有送出去，再按一次就好。';
      }
    };
    host.addEventListener('click', onClick);
    return () => { host.removeEventListener('click', onClick); stopIn(); };
  };
  return { html, after };
}

const projFields = (withDates, pmExtra) => [
  U.card(
    U.field('店名', U.input('store', { placeholder: '例：示範竹北店' }), '新店還不在門市名單也沒關係，先照招牌寫；營運部與財務部也看得到店名') +
    U.field('品牌', U.chips(BRANDS, { name: 'brand' })) +
    U.field('類型', U.chips(KINDS, { name: 'kind' })) +
    pmField(pmExtra), 'eng-form'),
  U.card(
    U.field('原預算（元）', num('budget', '例：2800000'), withDates ? '簽約時的金額' : '改原預算，預估總額會跟著變') +
    (withDates ? '' : U.field('為什麼改原預算', U.textarea('budgetReason', { rows: 2, placeholder: '例：加盟主追加設備' }), '改了原預算一定要寫原因，會記在操作紀錄', { when: 'budgetChanged=1' }) + '<input type="hidden" name="budgetChanged">') +
    (withDates
      ? U.field('簽約日', dateIn('signDate'), '還沒簽就留今天') + U.field('預計開幕日', dateIn('openDate'), '八站的預計日會照這兩天自動排，之後可以一站一站改')
      : ''), 'eng-form'),
  `<div data-when="kind=加盟店" hidden>${U.card(
    U.field(`加盟主姓名${opt('可不填')}`, U.input('ownerName', { placeholder: '只有工程部看得到' })) +
    U.field(`加盟主電話${opt('可不填')}`, U.input('ownerPhone', { type: 'tel', inputmode: 'tel', placeholder: '例：0900-000-000' })), 'eng-form')}</div>`
].join('');

const projMissing = (v, withDates) => (!v.store ? '還沒寫店名' : !money(v.budget) && v.budget !== '0' ? '還沒填原預算' : withDates && !v.openDate ? '還沒選預計開幕日' : withDates && v.signDate && v.openDate <= v.signDate ? '開幕日要在簽約日之後' : '');

/* ───────── 變更單「從廠商名單挑」（第二批 D6／2E）：只改前端——vendor 仍是 ≤40 字的文字，挑一家就把名稱填進文字框（還能再改），不存 vendor_id ───────── */
const VENDOR_MAX = 40;                     // 後端變更單廠商欄的字數上限（Eng.gs）
const VPICK = new WeakMap();               // load 回的那個物件 → 可挑的廠商名稱。表單 html() 是同步畫的，名單在 load 時先讀好
/**
 * 讀可挑的廠商名稱。三個條件都成立才回名單，其餘一律回 []（表單跟以前完全一樣、不顯示錯誤）：
 *  1. 這個人有工程部權限（整頁表單本來就只有工程部進得來）；
 *  2. 報修派工已「正式使用」（engExtMe 的 features.repair.live＝true；試用期的廠商都是測試資料，不能讓正式變更單填到測試廠商名）；
 *  3. 廠商名單讀得到，而且至少一家「使用中」。
 * 只讀不寫：不會觸發初始化。engExtMe 若這次登入已經讀過而且說已正式使用（不會倒退），就不再讀第二次。
 */
export async function loadVendorNames(env) {
  try {
    if (!env || !env.v || !env.v.edit || !env.ctx) return [];
    Ext.attach(env.ctx);
    const live = (m) => !!(m && m.features && m.features.repair && m.features.repair.inited && m.features.repair.live);
    if (!live(Ext.me())) {
      const me = await Ext.call('engExtMe');
      if (!me.ok || !live(me.data)) return [];
    }
    const r = await Ext.call('engVendorList', {});
    if (!r.ok || !r.data || !Array.isArray(r.data.rows)) return [];
    const seen = new Set();
    const out = [];
    r.data.rows.filter((x) => x && x.state === 'active' && String(x.name || '').trim()).forEach((x) => {
      const n = String(x.name).trim().slice(0, VENDOR_MAX);
      if (!seen.has(n)) { seen.add(n); out.push(n); }
    });
    return out;
  } catch (_) { return []; }
}
/** 挑選區：一顆「從廠商名單挑」鈕＋（點了才展開的）廠商名稱格子。沒有名單回空字串＝表單與以前一字不差 */
export function vendorPickHtml(names) {
  const list = (names || []).filter(Boolean);
  if (!list.length) return '';
  return `<div class="eng-vpick">${U.btn('從廠商名單挑', 'chg-vpick-toggle', { attrs: { 'aria-expanded': 'false' } })}`
    + `<div class="eng-chips eng-vpick-list" role="group" aria-label="廠商名單" hidden>${list.map((n) => `<button type="button" class="eng-chip" data-act="chg-vpick" data-v="${E(n)}" aria-pressed="false">${E(n)}</button>`).join('')}</div></div>`;
}
/** 展開／收起名單 */
export function toggleVendorPick(box) {
  const list = box && box.querySelector ? box.querySelector('.eng-vpick-list') : null;
  const btn = box && box.querySelector ? box.querySelector('[data-act="chg-vpick-toggle"]') : null;
  if (!list) return false;
  list.hidden = !list.hidden;
  if (btn) btn.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
  return !list.hidden;
}
/** 挑了一家：把名稱（截到 40 字）填進「廠商」文字框、標出挑的那一格、把名單收起來。文字框還是可以再手改。回 true＝有填 */
export function pickVendor(box, name) {
  const input = box && box.querySelector ? box.querySelector('input[name="vendor"]') : null;
  const n = String(name == null ? '' : name).trim().slice(0, VENDOR_MAX);
  if (!input || !n) return false;
  input.value = n;
  box.querySelectorAll('[data-act="chg-vpick"]').forEach((b) => { const on = b.getAttribute('data-v') === n; if (b.classList) b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  const list = box.querySelector('.eng-vpick-list');
  if (list) { list.hidden = true; const btn = box.querySelector('[data-act="chg-vpick-toggle"]'); if (btn) btn.setAttribute('aria-expanded', 'false'); }
  return true;
}
/** 變更單表單的 load：照原本讀完之後，順便把可挑的廠商名單掛在回傳的物件上（讀不到＝空，不影響表單） */
const withVendors = (load) => async (env) => {
  const d = await load(env);
  if (d && typeof d === 'object') VPICK.set(d, await loadVendorNames(env));
  return d;
};

/** 新開的單才有「廠商報價單」（選填）與存檔後怎麼走的說明；改單時報價單已經存了，不重傳 */
const CHG_AFTER = '存檔後會是「等加盟主簽回」。上傳簽回的報價單之後，才能通知廠商，金額也才會算進預估總額。';
const chgFields = (isNew, vendors) => U.card(
  U.field('改什麼', U.input('title', { placeholder: '例：加一組插座' })) +
  U.field('加錢還是減錢', U.seg([{ v: 'plus', text: '加錢' }, { v: 'minus', text: '減錢' }], 'plus', 'dir'), '減錢請選「減錢」，金額只填數字，不用打負號') +
  U.field('金額（元）', num('amt', '例：38000')) +
  U.field('哪個廠商', U.input('vendor', { placeholder: '例：示範水電行' }) + vendorPickHtml(vendors), '財務部看得到廠商，不要寫加盟主姓名或電話') +
  U.field('影響工期', U.chips([{ v: '0', text: '不影響' }, { v: '1', text: '1 天' }, { v: '2', text: '2 天' }, { v: '3', text: '3 天' }, { v: '5', text: '5 天' }, { v: '7', text: '7 天' }], { name: 'days' }), '只記天數；要不要推後開幕，到進度頁改預計日')
  + (isNew ? U.field(`廠商報價單${opt('可不傳')}`, U.uploadBox('拍照或選檔案', '廠商給的報價單；照片或 PDF 都可以（PDF 最大 20 MB），一次可以多張', 'quote', { kind: 'doc' })) : ''), 'eng-form')
  + (isNew ? U.note(CHG_AFTER, 'warn') : '');
const chgMissing = (v) => (!v.title ? '還沒寫改什麼' : !money(v.amt) ? '還沒填金額' : !v.vendor ? '還沒寫廠商' : '');
const CHG_LEAK = { fin_text_leak: [['title', '改什麼'], ['vendor', '廠商']], ops_text_leak: [['vendor', '廠商']] };

/** 往下層找到網址上的專案 */
const projectOf = (env) => Store.getProject(env.params.id);
const projBack = (env, tab) => ({ params: Object.assign({ id: env.params.id }, tab ? { tab } : {}) });
const todoBack = (env) => (env.params.from === 'all' ? { params: {}, view: 'todo' } : projBack(env, 'todo'));
const docBase = (env) => (x) => Object.assign({ id: env.params.id }, env.params.tab ? { tab: 'docs' } : {}, x);
const folderOf = (env) => (env.params.tab ? `P:${env.params.id}` : env.params.id);
const changeOf = async (env, wantState) => {
  const p = await projectOf(env);
  const c = p && p.changes && p.changes.find((x) => x.no === env.params.no);
  return c && (!wantState || c.state === wantState) ? { p, c } : null;
};
const stationOpts = (p) => p.c.stations.list.map((s) => ({ v: String(s.idx), text: `${s.name}（${s.done ? '已完成 ' + C.d(s.done) : '預計 ' + C.d(s.plan)}）` }));
const dateOf = (s) => (s.done || s.plan);
const stationBy = (p, idx) => p.c.stations.list.find((s) => String(s.idx) === String(idx));
/** 開幕（第 8 站）已完成：後端不准取消第 1～7 站的完成（opened_locked）；以後端回的站狀態為準，畫面把前面站的「取消完成」收起來、改顯示一句 */
const openedLock = (p, idx) => { const s8 = stationBy(p, 8); return !!(s8 && s8.done && Number(idx) < 8); };
const todoFields = () => U.card(
  U.field('待辦名稱', U.input('text', { placeholder: '例：消防安檢申請' }), '營運部看得到，不要寫金額、電話、加盟主或廠商名') +
  U.field('負責部門', U.chips(Store.deptList(), { name: 'dept' })) +
  U.field('期限', dateIn('due')), 'eng-form');
const todoMissing = (v) => (!v.text ? '還沒寫待辦名稱' : !v.dept ? '還沒選負責部門' : !v.due ? '還沒選期限' : '');
const TODO_LEAK = { ops_text_leak: [['text', '待辦名稱']] };
/** 後端防漏回的 field → 這張表單上的輸入框名稱（有對到就只標那一格、把游標放進去；沒對到才退回上面各表單 leak 清單的「可能的幾格」） */
const LEAK_INPUT = { store_name: 'store', 'owner.name': 'ownerName', 'todo.text': 'text', why: 'reason', 'change.title': 'title', vendor: 'vendor', 'defect.vendor': 'vendor', 'bill.note': 'note' };

/* ───────────────────────── 各張表單 ───────────────────────── */

export const FORMS = {
  'proj-new': {
    title: () => '新增專案', okLabel: '建立專案',
    load: async () => ({}),
    back: () => ({ params: {} }), backText: () => '全部專案',
    html: () => projFields(true),
    initial: (env) => ({ brand: BRANDS[0].v, kind: KINDS[0], signDate: env.v.today, pm: '' }),
    missing: (v) => projMissing(v, true),
    leak: { ops_text_leak: [['store', '店名'], ['ownerName', '加盟主姓名']], fin_text_leak: [['store', '店名'], ['ownerName', '加盟主姓名']] },
    submit: (v, env, d, up, h) => {
      const plans = defaultPlans(v.signDate || env.v.today, v.openDate);
      if (!plans) return { ok: false, error: '日期不對：開幕日要在簽約日之後' };
      return Store.createProject({ id: h.id('EP'), store: v.store, brand: v.brand, kind: v.kind, pm: v.pm, budget: money(v.budget), ownerName: v.ownerName, ownerPhone: v.ownerPhone, plans });
    },
    done: (res) => ({ toast: '專案建好了，檢核表已經帶進來', params: { id: res.id } })
  },
  'proj-edit': {
    title: () => '改基本資料', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env), backText: (env, p) => p.store,
    html: (env, p) => projFields(false, p && p.pmEmp ? { emp: p.pmEmp, name: p.pm } : null),
    initial: (env, p) => ({ store: p.store, brand: p.brandCode, kind: p.kind, pm: p.pmEmp || '', budget: String(p.budget), ownerName: p.owner ? p.owner.name : '', ownerPhone: p.owner ? p.owner.phone : '' }),
    change: (box, env, p) => { const h = box.querySelector('[name=budgetChanged]'); const b = box.querySelector('[name=budget]'); if (h && b) { h.value = String(money(b.value)) !== String(p.budget) ? '1' : ''; U.syncWhen(box); } },
    missing: (v, p) => (projMissing(v, false) || (String(money(v.budget)) !== String(p.budget) && !v.budgetReason ? '改了原預算，要寫原因' : '')),
    leak: { ops_text_leak: [['store', '店名'], ['ownerName', '加盟主姓名']], fin_text_leak: [['store', '店名'], ['ownerName', '加盟主姓名']] },
    submit: (v, env, p, up, h) => Store.updateProject(p.id, { ver: p.ver, reqId: h.reqId, store: v.store, brand: v.brand, kind: v.kind, pm: v.pm, budget: money(v.budget), budgetReason: String(money(v.budget)) !== String(p.budget) ? v.budgetReason : '', ownerName: v.ownerName, ownerPhone: v.ownerPhone }),
    done: (res, env) => ({ toast: '改好了', params: { id: env.params.id } })
  },
  'chg-new': {
    title: () => '開變更單', okLabel: '存檔，開單',
    load: withVendors(projectOf),
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, d) => chgFields(true, d && VPICK.get(d)),
    initial: () => ({ dir: 'plus', days: '0' }),
    missing: chgMissing, leak: CHG_LEAK,
    submit: (v, env, p, up, h) => Store.createChange(env.params.id, { id: h.id('EC'), title: v.title, dir: v.dir, amt: money(v.amt), vendor: v.vendor, days: Number(v.days) || 0, quoteFiles: up.ids }),
    done: (res, env, p) => ({ toast: '變更單開好了，等加盟主簽回' })
  },
  'chg-edit': {
    title: (env) => `改變更單 ${env.params.no}`, okLabel: '存檔',
    load: withVendors((env) => changeOf(env, 'wait')),
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, d) => chgFields(false, d && VPICK.get(d)),
    initial: (env, d) => ({ title: d.c.title, dir: d.c.amt < 0 ? 'minus' : 'plus', amt: String(Math.abs(d.c.amt)), vendor: d.c.vendor, days: String(d.c.days || 0) }),
    missing: chgMissing, leak: CHG_LEAK,
    hint: '只有還沒簽回的單改得動',
    submit: (v, env, d, up, h) => Store.saveChange(d.c, { ver: d.c.ver, reqId: h.reqId, title: v.title, dir: v.dir, amt: money(v.amt), vendor: v.vendor, days: Number(v.days) || 0 }),
    done: () => ({ toast: '改好了' })
  },
  'chg-void': {
    title: (env) => `作廢變更單 ${env.params.no}`, okLabel: '作廢這張單',
    load: (env) => changeOf(env, 'wait'),
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, d) => U.lead(`變更單 ${E(d.c.no)}　${E(d.c.title)}`, `${U.signed(d.c.amt)} 元`)
      + U.card(U.field('為什麼作廢', U.textarea('reason', { rows: 3, placeholder: '例：加盟主決定不加了' }), '作廢之後不能復原；已簽回的單不能作廢，要另開一張減項'), 'eng-form'),
    initial: () => ({}),
    missing: (v) => (!v.reason ? '還沒寫為什麼作廢' : ''),
    submit: (v, env, d, up, h) => Store.voidChange(d.c, { ver: d.c.ver, reason: v.reason, reqId: h.reqId }),
    done: (res, env) => ({ toast: `變更單 ${env.params.no} 已作廢` })
  },
  'chg-signed': {
    title: () => '上傳簽回的報價單', okLabel: '存檔，已簽回',
    load: (env) => changeOf(env, 'wait'),
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, d) => U.lead(`變更單 ${E(d.c.no)}　${E(d.c.title)}`, `${U.signed(d.c.amt)} 元${d.c.vendor ? ' · ' + E(d.c.vendor) : ''}`)
      + U.card(U.field('簽好的報價單', U.uploadBox('拍簽好的報價單，或選檔案', '照片或 PDF 都可以（PDF 最大 20 MB），一次可以多張', 'files', { kind: 'doc' })) + U.field('簽回日期', dateIn('date', { max: env.v.today, min: d.c.opened }), '不能晚於今天'), 'eng-form'),
    initial: (env) => ({ date: env.v.today }),
    missing: (v, d, up) => (up.ok < 1 ? '還沒上傳簽回的報價單' : !v.date ? '還沒選簽回日期' : ''),
    hint: '傳好之後，這張單才能通知廠商',
    submit: (v, env, d, up, h) => Store.signChange(d.c, { ver: d.c.ver, date: v.date, fileIds: up.ids, reqId: h.reqId }),
    done: () => ({ toast: '簽回記下了，可以通知廠商' })
  },
  'chg-bill': {
    title: () => '登記請款', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, p) => U.lead(`已請款 ${U.money(p.billed)}`, `預估總額 ${U.money(p.sum.est)}`)
      + U.card(U.field('這次請款金額（元）', num('amt', '例：500000'), '填這一次請的，不是累計') + U.field('請款日期', dateIn('date', { max: env.v.today })) + U.field(`備註${opt('可不寫')}`, U.input('note', { placeholder: '例：第一期' }), '財務部看得到，不要寫加盟主姓名或電話'), 'eng-form'),
    initial: (env) => ({ date: env.v.today }),
    missing: (v) => (!money(v.amt) ? '還沒填這次請款的金額' : !v.date ? '還沒選請款日期' : ''),
    leak: { fin_text_leak: [['note', '備註']] },
    submit: (v, env, p, up, h) => Store.addBill(env.params.id, { id: h.id('EB'), date: v.date, amt: money(v.amt), note: v.note }),
    done: (res) => ({ toast: res.project && res.project.billed != null ? `記下了，已請款合計 ${U.money(res.project.billed)}` : '記下了' })
  },
  'bill-void': {
    title: () => '作廢一筆請款', okLabel: '作廢這筆',
    load: async (env) => { const p = await projectOf(env); const b = p && (p.bills || []).find((x) => x.id === env.params.bid && x.state !== 'void'); return b ? { p, b } : null; },
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, d) => U.lead(`${C.d(d.b.on)} 請款 ${U.money(d.b.amt)}`, E(d.b.note)) + U.card(U.field('為什麼作廢', U.textarea('reason', { rows: 3, placeholder: '例：金額登錯了' }), '作廢後可以再重新登一筆正確的'), 'eng-form'),
    initial: () => ({}),
    missing: (v) => (!v.reason ? '還沒寫為什麼作廢' : ''),
    submit: (v, env, d, up, h) => Store.voidBill(d.b, { ver: d.b.ver, reason: v.reason, reqId: h.reqId }),
    done: () => ({ toast: '這筆請款作廢了' })
  },
  'diary-new': {
    title: () => '寫今天的日誌', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'diary'), backText: () => '施工日誌',
    html: (env, p) => U.lead(E(p.store), `今天 ${C.dw(env.v.today)}`)
      + U.card(
        U.field('今天做了哪些工種', U.chips(Store.tradeList(), { name: 'trades', multi: true })) +
        U.field(`現場照片${opt('可不拍')}`, U.uploadBox('拍照或選照片', '一次可以多張（最多 12 張），沒傳上去的可以重傳', 'photos', { accept: 'image/*', kind: 'photo' })) +
        U.field(`補充一句${opt('可不寫')}`, U.textarea('text', { rows: 3, placeholder: '例：天花板骨架完成約七成' })) +
        U.field('有沒有狀況', U.seg([{ v: 'no', text: '沒有' }, { v: 'yes', text: '有狀況' }], 'no', 'issue')) +
        U.field('什麼狀況', U.textarea('issueText', { rows: 3, placeholder: '例：原管線跟樑衝突' }), '會顯示在日誌上，也提醒大家注意', { when: 'issue=yes' }), 'eng-form'),
    initial: () => ({ issue: 'no' }),
    /** 同一天、同一個專案只能一篇（規格 A、M）：後端把「另一個編號寫同一天」當成要改那一篇、回 conflict。畫面不說「被別人改過」，改成打開那一篇，並把剛打的字合進去讓他確認 */
    dupTo: (p, env, v, up, h) => {
      const e = (p.diary || []).find((x) => x.date === env.v.today && x.id !== h.id('ED'));
      if (!e) return null;
      const uniq = (a) => a.filter((x, i) => a.indexOf(x) === i);
      const issue = [e.issue, v.issue === 'yes' ? v.issueText : ''].filter(Boolean).join('；');
      return {
        did: e.id,
        say: `今天的日誌已經寫過了，已打開讓你接著改${up.ok > 0 ? `（這次拍的 ${up.ok} 張照片已經放在照片區，確認後按存檔才會加進去）` : ''}`,
        keepPhotos: up.ok > 0,   // 這次已上傳的照片一起帶去改字表單（forms 的 attempt 把上傳列存進那張表單的草稿）
        carry: { trades: uniq((e.trades || []).concat(v.trades || [])), text: [e.text, v.text].filter(Boolean).join('\n'), issue: issue ? 'yes' : 'no', issueText: issue }
      };
    },
    missing: (v, d, up) => ((v.trades || []).length < 1 ? '還沒點今天做了哪些工種' : up.ok > 12 ? '照片最多 12 張' : v.issue === 'yes' && !v.issueText ? '選了「有狀況」，請寫一句是什麼狀況' : ''),
    submit: (v, env, p, up, h) => Store.saveDiary(env.params.id, { id: h.id('ED'), date: env.v.today, trades: v.trades, text: v.text, issue: v.issue === 'yes' ? v.issueText : '', photos: up.ids, reqId: h.reqId }),
    done: () => ({ toast: '日誌存好了' })
  },
  'diary-edit': {
    title: () => '改這篇日誌', okLabel: '存檔',
    load: async (env) => { const p = await projectOf(env); const e = p && p.diary && p.diary.find((x) => x.id === env.params.did); return e ? { p, e } : null; },
    back: (env) => projBack(env, 'diary'), backText: () => '施工日誌',
    html: (env, d) => U.lead(C.dw(d.e.date), `${E(d.e.by)} · 原本有照片 ${(d.e.photos || []).length} 張（原本的照片會留著，不會被換掉）`)
      + U.card(
        U.field('做了哪些工種', U.chips(Store.tradeList(), { name: 'trades', multi: true })) +
        U.field(`要加的新照片${opt('可不加')}`, U.uploadBox('拍照或選照片', `原本的 ${(d.e.photos || []).length} 張不動；這裡加的會接在後面，合計最多 12 張`, 'photos', { accept: 'image/*', kind: 'photo' })) +
        U.field(`補充一句${opt('可不寫')}`, U.textarea('text', { rows: 3 })) +
        U.field('有沒有狀況', U.seg([{ v: 'no', text: '沒有' }, { v: 'yes', text: '有狀況' }], 'no', 'issue')) +
        U.field('什麼狀況', U.textarea('issueText', { rows: 3 }), '', { when: 'issue=yes' }), 'eng-form'),
    initial: (env, d) => ({ trades: d.e.trades, text: d.e.text, issue: d.e.issue ? 'yes' : 'no', issueText: d.e.issue }),
    missing: (v, d, up) => {
      const have = (d.e.photos || []).length;
      return (v.trades || []).length < 1 ? '還沒點工種'
        : have + up.ok > 12 ? `照片最多 12 張：這篇原本已有 ${have} 張，這次最多再加 ${Math.max(0, 12 - have)} 張，多的請按「移除」`
          : v.issue === 'yes' && !v.issueText ? '請寫一句是什麼狀況' : '';
    },
    submit: (v, env, d, up, h) => Store.saveDiary(env.params.id, { id: d.e.id, date: d.e.date, ver: d.e.ver, trades: v.trades, text: v.text, issue: v.issue === 'yes' ? v.issueText : '', photos: (d.e.photos || []).concat((up.ids || []).filter((x) => (d.e.photos || []).indexOf(x) < 0)), reqId: h.reqId }),
    done: () => ({ toast: '改好了' })
  },
  'prog-edit': {
    title: () => '改日期', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'progress'), backText: () => '進度',
    html: (env, p) => U.lead(E(p.store), '改的是還沒完成的那一站的「預計日」')
      + U.card(
        U.field('哪一站', U.select('station', stationOpts(p), '')) +
        U.field('日期', dateIn('date'), '') +
        `<p class="eng-note eng-prog-pre" hidden></p>` +
        U.field('為什麼改', U.textarea('reason', { rows: 3, placeholder: '例：材料沒到、加盟主要求改設計' }), '往後延一定要寫原因，會顯示在那一站下面；營運部看得到，不要寫金額、電話、加盟主或廠商名'), 'eng-form'),
    initial: (env, p) => {
      const s = p.c.stations;
      const idx = env.params.i !== undefined && env.params.i !== '' ? Number(env.params.i) + 1 : (s.next ? s.next.idx : 1);
      return { station: String(idx), date: dateOf(stationBy(p, idx)) };
    },
    change: (box, env, p, first) => {
      const sel = box.querySelector('[name=station]');
      const st = stationBy(p, sel.value);
      const dateEl = box.querySelector('[name=date]');
      if (box._lastStation !== sel.value) {
        if (!first || !dateEl.value) dateEl.value = dateOf(st);
        box._lastStation = sel.value;
      }
      const pre = box.querySelector('.eng-prog-pre');
      let text = '';
      if (st.done && openedLock(p, st.idx)) text = `這一站已經完成了，不能直接改日期。${OPENED_LOCK_MSG}（選「開幕」那一站，按下面的取消完成）。`;
      else if (st.done) text = '這一站已經完成了，不能直接改日期。要改請先取消完成（下面的連結），再重新標完成。';
      else if (dateEl.value && dateEl.value > st.plan) text = '往後延：要寫原因；後面還沒完成的站與待辦，系統會跟著往後推。';
      else if (dateEl.value && dateEl.value < st.plan) text = '提早：後面還沒完成的站與待辦，系統會跟著往前提。';
      pre.hidden = !text; pre.textContent = text;
    },
    missing: (v, p) => {
      const st = stationBy(p, v.station);
      if (!v.date) return '還沒選日期';
      if (st.done) return '這一站已經完成了，要改請先取消完成';
      if (v.date === st.plan) return '日期還是原來的，沒有要改';
      if (v.date > st.plan && !v.reason) return '往後延要寫原因（一句就好）';
      return '';
    },
    leak: { ops_text_leak: [['reason', '為什麼改']] },
    remove: {
      label: '取消這一站的完成', ask: '要取消這一站的完成嗎？日期不會往回推，只是變回「還沒完成」。', toast: '取消完成了',
      when: (v, p) => { const st = stationBy(p, v.station); return !!(st && st.done) && !openedLock(p, st.idx); },
      run: (env, p, v, h) => Store.doneStation(p.id, Number(v.station), { date: '', ver: p.ver, reqId: h.reqId })
    },
    submit: (v, env, p, up, h) => Store.planStation(p.id, Number(v.station), { date: v.date, reason: v.reason, ver: p.ver, reqId: h.reqId }),
    done: () => ({ toast: '改好了，後面的日期系統已經跟著調整' })
  },
  'prog-done': {
    title: (env) => `${STATIONS[Number(env.params.i)] || ''}完成了`, okLabel: '存檔，這一站完成了',
    load: async (env) => { const p = await projectOf(env); const st = p && stationBy(p, Number(env.params.i) + 1); return st && !st.done ? { p, st } : null; },
    back: (env) => projBack(env, 'progress'), backText: () => '進度',
    html: (env, d) => U.lead(E(d.p.store), `「${E(d.st.name)}」原本預計 ${C.d(d.st.plan)}`)
      + U.card(U.field('哪天完成的', dateIn('date', { max: env.v.today }), '不能晚於今天') + U.field(`為什麼比預計晚${opt('晚了才要寫')}`, U.textarea('reason', { rows: 3, placeholder: '例：材料延遲到貨' }), '營運部看得到，不要寫金額、電話、加盟主或廠商名'), 'eng-form'),
    initial: (env) => ({ date: env.v.today }),
    missing: (v, d) => (!v.date ? '還沒選完成日期' : v.date > d.st.plan && !v.reason ? '比預計日晚完成，要寫原因（一句就好）' : ''),
    leak: { ops_text_leak: [['reason', '為什麼比預計晚']] },
    submit: (v, env, d, up, h) => Store.doneStation(d.p.id, d.st.idx, { date: v.date, reason: v.reason, ver: d.p.ver, reqId: h.reqId }),
    done: (res, env, d) => ({ toast: `「${d.st.name}」完成了` })
  },
  'todo-add': {
    title: () => '加一項待辦', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'todo'), backText: () => '待辦',
    html: (env, p) => U.lead(E(p.store)) + todoFields(),
    initial: () => ({ dept: Store.deptList()[0] || '' }),
    missing: todoMissing, leak: TODO_LEAK,
    submit: (v, env, p, up, h) => Store.saveTodo(env.params.id, { id: h.id('ET'), text: v.text, dept: v.dept, due: v.due, reqId: h.reqId }),
    done: () => ({ toast: '加好了' })
  },
  'todo-edit': {
    title: () => '改待辦', okLabel: '存檔',
    load: async (env) => { const p = await projectOf(env); const t = p && p.todos && p.todos.find((x) => x.id === env.params.t); return t ? { p, t } : null; },
    back: todoBack, backText: (env, d) => (env.params.from === 'all' ? '全部待辦' : d.p.store),
    html: (env, d) => U.lead(E(d.p.store)) + todoFields(),
    initial: (env, d) => ({ text: d.t.text, dept: d.t.dept, due: d.t.due }),
    missing: todoMissing, leak: TODO_LEAK,
    remove: { label: '刪掉這項待辦', ask: '刪掉這項待辦嗎？不能復原。', toast: '刪掉了', run: (env, d, v, h) => Store.removeTodo(d.t.id, d.t.ver, h.reqId) },
    submit: (v, env, d, up, h) => Store.saveTodo(env.params.id, { id: d.t.id, ver: d.t.ver, text: v.text, dept: v.dept, due: v.due, reqId: h.reqId }),
    done: () => ({ toast: '改好了' })
  },
  'ho-defect': {
    title: () => '記一個點交缺失', okLabel: '存檔，記缺失',
    load: async (env) => { const p = await projectOf(env); return p && p.handover ? p : null; },
    back: (env) => projBack(env, 'handover'), backText: () => '點交',
    html: (env, p) => U.lead(E(p.store))
      + U.card(
        U.field('哪一項', U.select('item', [{ v: '', text: '（選一項）' }].concat(p.handover.items.filter((x) => !x.ok && !x.bad).map((x) => ({ v: x.id, text: x.name }))), '')) +
        U.field('哪裡有問題', U.textarea('text', { rows: 3, placeholder: '例：右側有刮痕' })) +
        U.field(`哪個廠商要修${opt('可不填')}`, U.input('vendor', { placeholder: '例：示範水電行' })) +
        U.field(`哪天以前修好${opt('可不選')}`, dateIn('due')) +
        U.field('拍下來', U.uploadBox('拍照或選照片', '至少一張', 'photos', { accept: 'image/*', kind: 'photo' })), 'eng-form'),
    initial: (env) => ({ item: env.params.item || '' }),
    missing: (v, p, up) => (p.c.stations && p.c.stations.list[4] && p.c.stations.list[4].done ? HV_LOCK_DEFECT_MSG : !v.item ? '還沒選是哪一項' : !v.text ? '還沒寫哪裡有問題' : up.ok < 1 ? '還沒拍照' : ''),
    submit: (v, env, p, up, h) => { const it = p.handover.items.find((x) => x.id === v.item); return it ? Store.reportDefect(it, { ver: it.ver, photos: up.ids, text: v.text, vendor: v.vendor, due: v.due, reqId: h.reqId }) : { ok: false, error: '找不到這一項' }; },
    done: () => ({ toast: '缺失記下了，修好之後再來複查' })
  },
  'ho-nopass': {
    title: () => '複查沒過', okLabel: '存檔，退回去修',
    load: async (env) => { const p = await projectOf(env); const d = p && p.handover && p.handover.defects.find((x) => x.id === env.params.fid && x.state === 'fixed'); return d ? { p, d } : null; },
    back: (env) => projBack(env, 'handover'), backText: () => '點交',
    html: (env, d) => U.lead(E(d.d.text), '廠商說修好了，但你複查發現還沒好') + U.card(U.field('還差什麼', U.textarea('note', { rows: 3, placeholder: '例：刮痕還在，要再補漆' })), 'eng-form'),
    initial: () => ({}),
    missing: (v) => (!v.note ? '還沒寫還差什麼' : ''),
    submit: (v, env, d, up, h) => Store.defectRecheck(d.d, { ver: d.d.ver, pass: false, note: v.note, reqId: h.reqId }),
    done: () => ({ toast: '退回去了，等廠商再修' })
  },
  'doc-upload': {
    title: (env) => (env.params.group ? '上傳新版' : '上傳圖面'), okLabel: '存檔，上傳',
    load: async (env) => Store.getDocStore(folderOf(env)),
    back: (env) => ({ params: docBase(env)(env.params.group ? { doc: env.params.group } : {}) }), backText: (env, ds) => { const f = env.params.group && ds.files.find((x) => x.group === env.params.group); return f ? f.name : '圖面'; },
    html: (env, ds) => {
      const cur = env.params.group ? ds.files.find((f) => f.group === env.params.group) : null;
      return U.lead(E(ds.store), cur ? `「${E(cur.name)}」現在是第 ${cur.ver} 版，這次會變成第 ${cur.ver + 1} 版，舊版會保留` : '新的一份圖面；同分類同名稱再傳一次，就是新版，舊版會保留')
        + U.card(
          (cur ? '' : U.field('分類', U.chips(Store.docCatList().map((x) => x.name), { name: 'cat' })) + U.field('圖面名稱', U.input('title', { placeholder: '例：平面配置圖' }))) +
          U.field('檔案', U.uploadBox('選圖面檔案或拍照', 'PDF 或照片，PDF 最大 20 MB', 'files', { multi: false, kind: 'doc' })) +
          U.field(cur ? '這一版改了什麼' : `這份圖面的說明${opt('可不寫')}`, U.textarea('why', { rows: 2, placeholder: '例：吧台改到入口右側' })), 'eng-form');
    },
    initial: (env, ds) => ({ cat: Store.docCatList()[0] ? Store.docCatList()[0].name : '' }),
    missing: (v, ds, up, box, env) => {
      const cur = env.params.group ? ds.files.find((f) => f.group === env.params.group) : null;
      if (!cur && !v.title) return '還沒寫圖面的名稱';
      if (up.ok < 1) return '還沒選檔案';
      const same = cur || ds.files.find((f) => f.name === v.title && f.cat === v.cat);
      if (same && !v.why) return '上傳新版請寫一句改了什麼';
      return '';
    },
    submit: (v, env, ds, up, h) => {
      const cur = env.params.group ? ds.files.find((f) => f.group === env.params.group) : ds.files.find((f) => f.name === v.title && f.cat === v.cat);
      return Store.addDoc(folderOf(env), { id: h.id('EV'), cat: cur ? cur.catCode : v.cat, title: cur ? cur.name : v.title, fileId: up.ids[0], note: v.why, groupId: cur ? cur.group : '' });
    },
    done: (res, env, ds) => ({ toast: '上傳好了，舊版還在' })
  },
  'doc-rename': {
    title: () => '改檔名', okLabel: '存檔',
    load: async (env) => { const ds = await Store.getDocStore(folderOf(env)); const f = ds && ds.files.find((x) => x.group === env.params.group); return f ? { ds, f } : null; },
    back: (env) => ({ params: docBase(env)({ doc: env.params.group }) }), backText: (env, d) => d.f.name,
    html: () => U.card(U.field('新的名稱', U.input('title')), 'eng-form'),
    initial: (env, d) => ({ title: d.f.name }),
    missing: (v, d) => (!v.title ? '名稱不能空白' : v.title === d.f.name ? '名稱沒有變' : ''),
    submit: (v, env, d, up, h) => Store.renameDoc({ id: d.f.id }, { ver: d.f.dver, title: v.title, reqId: h.reqId }),
    done: (res, env) => ({ toast: '改好了', params: docBase(env)({ doc: env.params.group }) })
  },
  'ho-item': hvItemForm(),
  'hvt-item': hvTplForm(),
  'tpl-add': tplForm(false),
  'tpl-edit': tplForm(true),
  'tpl-import': {
    title: () => '貼上匯入範本', okLabel: '匯入',
    load: async () => { const cur = await Store.getTemplate(); return cur ? { cur } : null; },
    back: () => ({ params: {}, view: 'tpl' }), backText: () => '檢核表範本',
    html: () => U.card(U.field('貼上內容', U.textarea('text', { rows: 10, placeholder: '招牌安裝,工程部,點交,前,7\n發票機申請,財務部,試營運,前,30' }), '一行一項，用逗號分開：項目、部門、哪一站、前或後、幾天。可以從試算表整欄貼過來，會接在現有項目後面'), 'eng-form'),
    initial: () => ({}),
    missing: (v) => (!v.text ? '還沒貼任何內容' : ''),
    leak: { ops_text_leak: [['text', '貼上內容']] },
    submit: (v, env, d) => Store.tplImport(d.cur, v.text),
    done: (res) => ({ toast: `匯入了 ${res.n} 項`, params: {}, view: 'tpl' })
  }
};

/* ── 點交項目（單店）與預設點交清單：同一套欄位 ── */

const OWN = '\u200bown';   // 「自己打」那顆膠囊的內部值：開頭是零寬空白，區域名稱存檔時頭尾的看不見字一律去掉（Eng.gs engHvText_），撞不到
const hvAreas = (list) => Array.from(new Set(list.map((x) => x.area)));
const hvLen = (s) => Array.from(String(s || '')).length;
const hvFields = (areas) => U.card(
  U.field('區域', U.chips(areas.map((a) => ({ v: a, text: E(a) })).concat([{ v: OWN, text: '自己打' }]), { name: 'area' })
    + `<div class="eng-own" data-when="area=${OWN}" hidden>${U.input('own', { placeholder: '20 字內', attrs: { 'aria-label': '自己打區域名稱' } })}</div>`) +
  U.field('名稱', U.input('name', { placeholder: '40 字內' })), 'eng-form');
const hvInitial = (areas, it) => (it
  ? { area: areas.indexOf(it.area) >= 0 ? it.area : OWN, own: areas.indexOf(it.area) >= 0 ? '' : it.area, name: it.name }
  : { area: areas.length ? '' : OWN });
const hvArea = (v) => String(v.area === OWN ? v.own || '' : v.area || '').trim();
const hvMissing = (v) => (!v.area ? '還沒選區域' : !hvArea(v) ? '還沒寫區域' : hvLen(hvArea(v)) > 20 ? '區域最多 20 字' : !v.name ? '還沒寫名稱' : hvLen(v.name) > 40 ? '名稱最多 40 字' : '');

/** 單店：加一項（?form=ho-item）、改一項（再帶 item＝項目編號） */
function hvItemForm() {
  const cur = (env, d) => (env.params.item ? d.items.find((x) => x.id === env.params.item) : null);
  return {
    title: (env) => (env.params.item ? '修改一項' : '加一項'), okLabel: '存檔',
    load: async (env) => {
      const p = await projectOf(env);
      if (!p || !p.handover || p.handover.state === 'todo') return null;
      const items = p.handover.items || [];
      if (env.params.item && !items.some((x) => x.id === env.params.item)) return null;
      return { p, items };
    },
    back: (env) => projBack(env, 'handover'), backText: () => '點交',
    html: (env, d) => U.lead(E(d.p.store)) + hvFields(hvAreas(d.items)),
    initial: (env, d) => hvInitial(hvAreas(d.items), cur(env, d)),
    missing: (v, d, up, box, env) => {
      if (d.p.c.stations && d.p.c.stations.list[4] && d.p.c.stations.list[4].done) return env.params.item ? HV_LOCK_EDIT_MSG : HV_LOCK_MSG;
      if (!env.params.item && d.items.length >= HV_MAX && !(env.hvMade && d.items.some((x) => x.id === env.hvMade))) return HV_FULL_MSG;
      return hvMissing(v);
    },
    // 改一項的草稿是對「那個版本」打的：這一項後來被改過，舊草稿整份丟掉（否則沒改到的欄位會把別處存好的蓋回去）
    base: (env, d) => (env.params.item ? String(cur(env, d).ver) : null),
    staleDraft: '這一項剛被改過，已顯示最新內容',
    submit: async (v, env, d, up, h) => {
      const it = cur(env, d);
      if (env.params.item && !it) return { ok: false, error: '找不到這一項，可能已經被刪掉了' };
      const id = it ? it.id : h.id('EH');
      // 新增的回應遺失後又改了字：後端回 conflict（那一項其實加進去了）。看過提示再按一次＝改那一項，不會多一項
      const made = !it && env.hvMade ? d.items.find((x) => x.id === env.hvMade) : null;
      const res = await Store.saveHvItem(d.p.id, { id, ver: it ? it.ver : made ? made.ver : null, area: hvArea(v), name: v.name, reqId: h.reqId });
      const saved = !env.params.item && res.conflict && res.project && res.project.handover && res.project.handover.items.find((x) => x.id === id);
      if (saved) {
        env.hvMade = id;
        res.error = `剛才那一次其實已經加進清單了（${saved.area}｜${saved.name}），存檔會把那一項改成現在填的，不會多一項`;
      }
      return res;
    },
    /** 改／刪一項時別人剛改過：表單上的字是舊版本打的，留著再按一次會蓋掉別人的，所以回點交頁看最新的。加一項回 null＝照預設留在表單 */
    onConflict: (env) => { if (!env.params.item) return null; env.st.sec.handover.hvStale = true; return projBack(env, 'handover'); },
    remove: {
      label: '刪掉這一項', apart: true, toast: '刪掉了',
      shown: (env) => !!env.params.item,
      blocked: (env, d) => ((d.p.handover.defects || []).some((x) => x.itemId === env.params.item && (x.state === 'open' || x.state === 'fixed')) ? HV_OPEN_DEFECT_MSG : ''),
      ask: (env, d) => { const it = cur(env, d); return it && (it.ok || it.bad) ? '這一項已經拍照確認過。刪掉後，這一項和它的照片紀錄都會從清單消失。確定刪掉嗎？' : `確定刪掉「${it ? `${it.area}｜${it.name}` : '這一項'}」嗎？`; },
      // 刪除用自己的 req_id（不跟存檔共用，後端才分得出重送的是哪一件事）
      run: (env, d, v, h) => { const it = cur(env, d); return it ? Store.removeHvItem(it, { ver: it.ver, reqId: h.id('RD') }) : { ok: false, error: '找不到這一項，可能已經被刪掉了' }; }
    },
    done: (res, env) => ({ toast: env.params.item ? '改好了' : '加好了' })
  };
}

/** 預設點交清單：加一項（?form=hvt-item）、改一項（再帶 n＝第幾項、tv＝點下去時的版本） */
function hvTplForm() {
  const back = () => ({ params: {}, view: 'hvtpl' });
  const idx = (env) => (env.params.n != null && env.params.n !== '' ? Number(env.params.n) : -1);
  const replaced = (d, i, row) => (i < 0 ? d.cur.items.concat([row]) : d.cur.items.map((x, k) => (k === i ? row : x)));
  return {
    title: (env) => (idx(env) < 0 ? '加一項' : '修改一項'), okLabel: '存檔',
    load: async (env) => {
      const cur = await Store.getHvTemplate();
      if (!cur) return null;
      // 用「第幾項」指認：版本跟點下去那時不一樣就不能拿舊的序號來改
      if (idx(env) >= 0 && (env.params.tv !== cur.ver || !cur.items[idx(env)])) return null;
      return { cur };
    },
    back, backText: () => '預設點交清單',
    html: (env, d) => hvFields(hvAreas(d.cur.items)),
    initial: (env, d) => hvInitial(hvAreas(d.cur.items), idx(env) < 0 ? null : d.cur.items[idx(env)]),
    missing: (v, d, up, box, env) => (idx(env) < 0 && d.cur.items.length >= HV_MAX ? `已經 ${HV_MAX} 項，要先刪掉一項才能再加` : hvMissing(v)),
    submit: (v, env, d, up, h) => Store.saveHvTemplate(replaced(d, idx(env), { area: hvArea(v), name: v.name }), d.cur.ver, h.reqId),
    remove: {
      label: '刪掉這一項', apart: true, toast: '刪掉了',
      shown: (env) => idx(env) >= 0,
      blocked: (env, d) => (d.cur.items.length <= 1 ? '清單至少要留一項，這是最後一項，不能刪掉。' : ''),
      ask: (env, d) => { const it = d.cur.items[idx(env)]; return `確定刪掉「${it.area}｜${it.name}」嗎？之後開始點交的店不會再帶這一項（已經開始點交的店不變）。`; },
      run: (env, d, v, h) => Store.saveHvTemplate(d.cur.items.filter((x, k) => k !== idx(env)), d.cur.ver, h.id('RD'))
    },
    /** 別人剛改過：序號已經對不上，回清單看最新的、重新改 */
    onConflict: (env) => { env.st.sec.todo.hvStale = true; return back(); },
    done: () => ({ toast: '存好了', params: {}, view: 'hvtpl' })
  };
}

function tplForm(edit) {
  return {
    title: () => (edit ? '改範本項目' : '加一項範本'), okLabel: '存檔',
    load: async (env) => { const cur = await Store.getTemplate(); if (!cur) return null; if (!edit) return { cur }; const t = cur.items.find((x) => x.id === env.params.tpl); return t ? { cur, t } : null; },
    back: () => ({ params: {}, view: 'tpl' }), backText: () => '檢核表範本',
    html: () => U.card(
      U.field('項目名稱', U.input('text', { placeholder: '例：招牌安裝' }), '營運部看得到，不要寫金額、電話、加盟主或廠商名') +
      U.field('負責部門', U.chips(Store.deptList(), { name: 'dept' })) +
      U.field('哪一站', U.chips(STATIONS, { name: 'st' })) +
      U.field('前還是後', U.seg([{ v: '前', text: '那一站之前' }, { v: '後', text: '那一站之後' }], '前', 'dir')) +
      U.field('幾天', num('days', '例：7'), '期限＝那一站的預計日往前（或往後）推這麼多天，新專案建立時自動算'), 'eng-form'),
    initial: (env, d) => (edit
      ? { text: d.t.text, dept: d.t.dept, st: STATIONS[d.t.anchorIdx - 1], dir: d.t.offset < 0 ? '前' : '後', days: String(Math.abs(d.t.offset)) }
      : { dept: Store.deptList()[0] || '', st: STATIONS[1], dir: '前' }),
    missing: (v) => (!v.text ? '還沒寫項目名稱' : !v.dept ? '還沒選負責部門' : !v.st ? '還沒選哪一站' : v.days === '' || v.days == null ? '還沒填幾天' : ''),
    leak: { ops_text_leak: [['text', '項目名稱']] },
    remove: edit ? { label: '刪掉這個範本項目', ask: '刪掉這個範本項目嗎？之後新建的專案不會再帶這一項（已建好的專案不受影響）。', toast: '刪掉了', run: (env, d) => Store.tplRemove(d.cur, d.t.id) } : null,
    submit: (v, env, d) => Store.tplUpsert(d.cur, edit ? d.t.id : '', Store.tplItem(v, edit ? d.t.id : '')),
    done: () => ({ toast: '存好了', params: {}, view: 'tpl' })
  };
}

/* ───────────────────────── 整頁表單的外殼 ───────────────────────── */

const keyOf = (env) => {
  const u = (env.ctx && env.ctx.user && (env.ctx.user.id || env.ctx.user.name)) || '';
  const p = env.params;
  const base = [p.form, u, p.id || '', p.i != null ? p.i : '', p.no || '', p.t || '', p.did || '', p.fid || '', p.bid || '', p.item || '', p.group || '', p.tpl || ''].join(':');
  return p.n != null || p.tv ? `${base}:${p.n != null ? p.n : ''}:${p.tv || ''}` : base;   // 預設點交清單：第幾項、哪個版本
};
/** 同日第二篇日誌：把這次已上傳好的照片（state ok）接在那張改字表單原有的草稿照片後面（同檔號不重複），其餘沒傳完的不帶 */
const carryUploads = (old, snap) => {
  const ok = (list) => (list || []).filter((x) => x && x.state === 'ok' && x.id);
  const merged = ok(old && old.uploads && old.uploads.photos).slice();
  ok(snap && snap.photos).forEach((x) => { if (!merged.some((y) => y.id === x.id)) merged.push(x); });
  return { photos: merged };
};
const upMessage = (up) => (up.busy ? '檔案上傳中，等一下…' : up.fail ? `第 ${up.failIdx.join('、')} 個沒傳上去：點「重傳這張」，或移除它` : '');

/**
 * 去「管理名單」之前，要不要把現在的內容存成草稿：只有真的改過（欄位的值跟剛畫好時不一樣，或有上傳的檔案）才存。
 * baseline＝剛畫好時 JSON.stringify(欄位值)；values＝現在的欄位值；uploads＝Up.snapshot()。
 */
export function draftChanged(baseline, values, uploads) {
  if (JSON.stringify(values) !== baseline) return true;
  return Draft.hasContent({ values: {}, uploads: uploads || {} });
}

/**
 * 畫一頁表單。回 { html, after(host, env) }；找不到的、沒權限的回一頁說明。
 * after 會把上傳框、草稿、底部存檔列接起來，回傳拆掉用的函式。
 */
export async function page(env) {
  if (env.params.form === 'pm-manage') return pmPage(env);
  const def = FORMS[env.params.form];
  const back = (b) => U.backRow(E(b.text), C.goAttr(goParams(b)));
  if (!def || !env.v.edit) {
    return { html: back({ text: '回上一頁', params: {} }) + U.empty(def ? '只有工程部可以填這張表' : '找不到這張表單', ''), after: () => () => {} };
  }
  let data = await def.load(env);
  if (data == null) {
    return { html: back({ text: '回上一頁', params: {} }) + U.empty('找不到要改的東西', '可能已經被改掉或作廢了，回上一頁看看'), after: () => () => {} };
  }
  const b = def.back(env, data);
  // 刪除那一顆：shown 決定有沒有；apart＝紅字、跟「放棄」拉開；blocked 回原因就變灰並寫出來
  const rm = def.remove && (!def.remove.shown || def.remove.shown(env, data)) ? def.remove : null;
  const why = rm && rm.blocked ? rm.blocked(env, data) : '';
  const rmHtml = !rm ? '' : rm.apart
    ? `<div class="eng-end eng-rm is-apart"><button type="button" class="eng-link is-danger" data-act="form-remove"${why ? ' disabled' : ''}>${rm.label}</button></div>${why ? `<p class="eng-why">${why}</p>` : ''}`
    : `<div class="eng-end eng-rm">${U.link(rm.label, 'form-remove')}</div>`;
  const html = back({ text: def.backText(env, data), params: b.params, view: b.view })
    + U.pageTitle(E(def.title(env)))
    + `<div class="eng-stack eng-fbody" data-form="${E(env.params.form)}">`
    + `<p class="eng-note eng-draft" hidden>上次沒填完的字幫你留著，接著填就好。</p>`
    + def.html(env, data)
    + rmHtml
    + `<div class="eng-end">${U.link('放棄，不存了', 'form-discard')}</div>`
    + `</div>`
    + U.footerBar('', U.btn(E(def.okLabel), 'form-ok', { kind: 'primary' }));

  const after = (host) => {
    const box = host.querySelector('.eng-fbody');
    const note = host.querySelector('.eng-foot-n');
    const okBtn = host.querySelector('[data-act="form-ok"]');
    const rmWrap = host.querySelector('.eng-rm');
    const key = keyOf(env);
    const base = def.base ? def.base(env, data) : null;   // 打開表單當下的版本（之後 conflict 重讀也不換）
    let saved = Draft.load(key);
    const stale = base !== null && !!saved && Draft.hasContent(saved) && saved.base !== base;
    if (stale) { Draft.clear(key); saved = null; }
    const meta = Draft.meta(key);
    const h = {
      id: (prefix) => { meta.ids = meta.ids || {}; if (!meta.ids[prefix]) { meta.ids[prefix] = Store.newId(prefix); Draft.saveMeta(key, meta); } return meta.ids[prefix]; },
      get reqId() { if (!meta.reqId) { meta.reqId = Store.newReq(); Draft.saveMeta(key, meta); } return meta.reqId; }
    };
    let busy = false;
    let closed = false;
    let notice = '';
    const label = okBtn.textContent;
    const vals = () => U.read(box);
    const miss = () => { const up = Up.status(box); return upMessage(up) || def.missing(vals(), data, up, box, env) || ''; };
    const refresh = () => {
      if (closed) return;
      const m = miss();
      note.classList.remove('is-bad');
      note.textContent = m || notice || def.hint || '';
      if (m) notice = '';
      okBtn.classList.toggle('btn-primary', !m);
      okBtn.classList.toggle('btn-secondary', !!m);
      if (rmWrap && def.remove && def.remove.when) rmWrap.hidden = !def.remove.when(vals(), data);
    };
    const markLeak = (code, field) => {
      box.querySelectorAll('.eng-field.is-err').forEach((f) => f.classList.remove('is-err'));
      const hit = field && LEAK_INPUT[field] ? box.querySelector(`[name="${LEAK_INPUT[field]}"]`) : null;
      if (hit && hit.closest('.eng-field')) {
        hit.closest('.eng-field').classList.add('is-err');
        try { hit.focus(); if (hit.scrollIntoView) hit.scrollIntoView({ block: 'center' }); } catch (_) { /* 沒有畫面環境 */ }
        return '';   // 後端的 message 已經講了是哪一格
      }
      const list = (def.leak && def.leak[code]) || [];
      list.forEach(([name]) => { const el = box.querySelector(`[name="${name}"]`); if (el && el.closest('.eng-field')) el.closest('.eng-field').classList.add('is-err'); });
      return list.map(([, lab]) => `「${lab}」`).join('、');
    };
    const onChange = () => {
      if (closed) return;
      if (def.change) def.change(box, env, data, false);
      box.querySelectorAll('.eng-field.is-err').forEach((f) => f.classList.remove('is-err'));
      Draft.save(key, Object.assign({ values: vals(), uploads: Up.snapshot(box) }, base === null ? {} : { base }));
      refresh();
    };
    const say = (text) => { note.textContent = text; note.classList.add('is-bad'); notice = ''; };

    U.wireForm(box);
    box.querySelectorAll('.eng-up[data-name]').forEach((w) => Up.mount(w, onChange, (name, why) => { notice = `「${name}」${why}`; refresh(); note.textContent = notice; note.classList.add('is-bad'); }));
    if (saved && Draft.hasContent(saved)) {
      U.fill(box, saved.values);
      Up.restore(box, saved.uploads);
      box.querySelector('.eng-draft').hidden = false;
    } else {
      U.fill(box, def.initial(env, data));
      if (stale) { const p = box.querySelector('.eng-draft'); p.textContent = def.staleDraft; p.hidden = false; }
    }
    if (def.change) def.change(box, env, data, true);
    const baseline = JSON.stringify(vals());   // 剛畫好時的樣子：去「管理名單」前拿來比，沒改就不存草稿
    refresh();
    box.addEventListener('input', onChange);
    box.addEventListener('change', onChange);
    box.addEventListener('click', (e) => { if (e.target.closest('.eng-chip, .eng-seg-b')) onChange(); });

    const leave = (to) => env.nav(to.params || {}, to.view);
    /** 送出一個動作（存檔或刪除）：處理忙碌、conflict、網路、leak、試跑 */
    const attempt = async (fn, okToast, nextTo) => {
      busy = true; okBtn.disabled = true; okBtn.textContent = '存檔中…';
      let res;
      try { res = await fn(); } catch (_) { res = { ok: false, network: true, error: '網路不穩，這次沒送出去。你打的字都還在，網路好了再按一次就好。' }; }
      busy = false; okBtn.disabled = false; okBtn.textContent = label;
      if (res && res.ok) {
        closed = true;
        Draft.clear(key);
        env.toast(okToast(res), 'ok');
        leave(nextTo(res));
        return;
      }
      const r = res || { error: '存不進去，再試一次' };
      const away = r.conflict && def.onConflict ? def.onConflict(env, data) : null;   // 回 null＝照預設：重讀、留在表單
      if (away) {
        closed = true;
        Draft.clear(key);
        env.toast(r.error, 'warn');
        leave(away);
        return;
      }
      if (r.conflict) {
        const fresh = await def.load(env);
        const dup = fresh != null && def.dupTo ? def.dupTo(fresh, env, vals(), Up.status(box), h) : null;
        if (dup) {
          closed = true;
          const to = { id: env.params.id, tab: 'diary', form: 'diary-edit', did: dup.did };
          const toKey = keyOf({ ctx: env.ctx, params: to });
          Draft.save(toKey, { values: dup.carry, uploads: dup.keepPhotos ? carryUploads(Draft.load(toKey), Up.snapshot(box)) : {} });
          Draft.clear(key);
          env.toast(dup.say, 'warn');
          leave({ params: to });
          return;
        }
        if (fresh != null) { data = fresh; if (def.change) def.change(box, env, data, false); if (rmWrap && def.remove && def.remove.when) rmWrap.hidden = !def.remove.when(vals(), data); }
        say(`${r.error}（你打的字都還在，看一下再按一次「${label}」）`);
        return;
      }
      let msg = r.error || '存不進去，再試一次';
      if (r.code === 'ops_text_leak' || r.code === 'fin_text_leak') {
        const labs = markLeak(r.code, r.field);
        if (labs) msg = `${msg}　請看 ${labs}`;
      }
      say(msg);
    };
    const onClick = async (e) => {
      const a = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!a || !host.contains(a)) return;
      const act = a.getAttribute('data-act');
      if (act === 'form-ok') {
        e.preventDefault();
        if (busy) return;
        const m = miss();
        if (m) { say(m); return; }
        await attempt(() => def.submit(vals(), env, data, Up.status(box), h), (res) => (def.done(res, env, data).toast || '存好了'), (res) => { const to = def.done(res, env, data); return to.params || to.view ? to : b; });
      } else if (act === 'pm-manage') {   // 去「管理名單」：先把現在填的存進草稿，回來還在
        e.preventDefault();
        if (busy) return;
        if (draftChanged(baseline, vals(), Up.snapshot(box))) Draft.save(key, { values: vals(), uploads: Up.snapshot(box) });   // 沒改任何欄位就不存（預填內容存成草稿，下次開會先帶出舊的、存檔時蓋掉別人的改動）
        env.nav({ form: 'pm-manage', from: env.params.form, id: env.params.id || '' });
      } else if (act === 'chg-vpick-toggle') {   // 變更單：展開／收起「從廠商名單挑」
        e.preventDefault();
        toggleVendorPick(box);
      } else if (act === 'chg-vpick') {          // 挑了一家：名稱填進文字框（可再手改），同打字一樣存草稿、更新底部那句話
        e.preventDefault();
        if (pickVendor(box, a.getAttribute('data-v'))) onChange();
      } else if (act === 'form-discard') {
        e.preventDefault();
        if (busy) return;
        if (!(await env.confirm('不存了嗎？剛填的會全部清掉。'))) return;
        closed = true;
        Draft.clear(key);
        leave(b);
      } else if (act === 'form-remove') {
        e.preventDefault();
        if (busy) return;
        if (!(await env.confirm(typeof def.remove.ask === 'function' ? def.remove.ask(env, data) : def.remove.ask))) return;
        await attempt(() => def.remove.run(env, data, vals(), h), () => def.remove.toast, () => b);
      }
    };
    host.addEventListener('click', onClick);
    return () => { closed = true; host.removeEventListener('click', onClick); };
  };
  return { html, after };
}
