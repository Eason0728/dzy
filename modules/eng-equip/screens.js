/**
 * modules/eng-equip/screens.js — 設備與保養的畫面：每個函式吃後端給的資料、回 HTML 字串（不碰畫面，測試直接驗字串）。
 * 外面來的字（店名、品項、廠牌型號、廠商名、備註、保養內容、人名）一律在這裡 esc()；日期一律帶星期（C.dw）。
 * 下次保養日、還剩幾天、逾期幾天、狀態都是後端算好的（left、dueLevel、nextDue、nextAfter），這裡只照著寫，不自己算日期。
 * 顏色：逾期＝紅、今天與快到期＝橘、正常＝灰（沿用平台變數）。手機 390 寬不橫向捲動。
 */
'use strict';

import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import { EXT_ERR } from '../eng-shared/ext-api.js';

const E = U.esc;
const GO = (o) => C.goAttr(o);
import { dwNear, dNear } from './fmt.js';
const dw = (d, today) => dwNear(d, today);

/* ───────────────────────── 啟動失敗與讀不到 ───────────────────────── */

/** boot 失敗時的整頁。b：{ state, error, admin } */
export function bootFail(b) {
  const retry = U.btn('再試一次', 'retry', { kind: 'primary' });
  if (b.state === 'not_open') return U.empty('這個功能還在試用', EXT_ERR.not_open);
  if (b.state === 'not_inited') return U.empty('設備與保養還沒初始化', b.admin ? '初始化沒有成功，請稍後再按一次重試' : '請系統管理者先打開一次，開放之後就能用', b.admin ? retry : '');
  if (b.state === 'forbidden') return U.empty('這個功能只有工程部可以用', EXT_ERR.forbidden);
  if (b.state === 'unsupported') return U.empty('暫時用不了', '請稍後再試；如果一直這樣，請通知系統管理者', retry);
  return U.empty('暫時讀不到資料', b.error || '網路不穩，請稍後再試', retry);
}
/** 讀取失敗（讀到一半後端說 not_open、forbidden 或網路不穩）：整頁換成白話 */
export function readFail(what, err) {
  if (err && err.code === 'not_open') return U.empty('這個功能還在試用', EXT_ERR.not_open);
  if (err && err.code === 'forbidden') return U.empty('這個功能只有工程部可以用', EXT_ERR.forbidden);
  return U.empty(`暫時讀不到${what}，請稍後再試`, '', U.btn('重新整理', 'retry', { kind: 'primary' }));
}

/* ───────────────────────── 到期標籤與說明 ───────────────────────── */

/**
 * 一台設備的到期標籤：逾期＝紅「逾期 3 天」、今天＝橘「今天到期」、快到期＝橘「10 天後」、正常＝灰「30 天後」；
 * 報廢＝灰「已報廢」；沒有週期＝灰「不定期」。天數用後端給的 left。
 */
export function dueTag(r) {
  if (r.state === 'retired') return U.tag('已報廢', 'mute');
  if (r.state === 'void') return U.tag('已作廢', 'mute');
  const left = Number(r.left);
  switch (r.dueLevel) {
    case 'overdue': return U.tag(`逾期 ${-left} 天`, 'bad');
    case 'today': return U.tag('今天到期', 'warn');
    case 'soon': return U.tag(`${left} 天後`, 'warn');
    case 'ok': return U.tag(`${left} 天後`, 'mute');
    default: return r.cycleMonths ? '' : U.tag('不定期', 'mute');
  }
}
/** 設備卡上「下次保養日」下面那句：逾期 3 天／就是今天；沒有週期＝不定期。「N 天後」已經是旁邊的徽章（dueTag），不再重複寫一次「還有 N 天」（開放前修正 F3） */
export function leftWords(r) {
  const left = Number(r.left);
  switch (r.dueLevel) {
    case 'overdue': return `已經逾期 ${-left} 天`;
    case 'today': return '就是今天，請安排保養';
    case 'soon': case 'ok': return '';
    default: return r.cycleMonths ? '' : '不定期：沒有下次保養日，系統不會提醒';
  }
}
const CYCLE_TEXT = (m) => (m ? `每 ${Number(m)} 個月` : '不定期');

/* ───────────────────────── 設備一列 ───────────────────────── */

/** 一台設備一列：品項、廠牌型號（跨店頁多寫店名）、下次保養日（靠右）、到期標籤。點進設備卡 */
export function equipRow(r, o) {
  const showStore = !!(o && o.showStore);
  const sub = [r.brandModel ? E(r.brandModel) : '', showStore ? E(r.store) : '', r.state === 'active' && !r.nextDue ? (r.cycleMonths ? '' : '不定期') : ''].filter(Boolean).join('・');
  return U.row({
    title: E(r.name), sub, right: r.nextDue && r.state === 'active' ? `<span class="eng-eq-d">${E(dw(r.nextDue, o && o.today))}</span>` : '', tag: dueTag(r),
    chevron: true, act: 'go', attrs: GO({ id: r.id, _view: 'stores' })
  });
}

/* ───────────────────────── Q1 設備清冊：各店 ───────────────────────── */

/**
 * 把後端的 stores（只有有設備的店）與 engExtMe.sites 合起來：沒設備的店補 0 台排在後面。
 * 新店專案若店名跟已有設備的店同名，視為同一家（專案已對應門市時歸戶後是同一家），不重複列。
 */
export function storeEntries(stores, sites) {
  const have = (stores || []).map((s) => ({ siteKey: s.siteKey, store: s.store, n: Number(s.n) || 0, overdueN: Number(s.overdueN) || 0, soonN: Number(s.soonN) || 0 }));
  const keys = new Set(have.map((s) => s.siteKey));
  const names = new Set(have.map((s) => s.store));
  const zero = (sites || []).filter((s) => !keys.has(s.site) && !(s.kind === 'project' && names.has(s.name)))
    .map((s) => ({ siteKey: s.site, store: s.name, n: 0, overdueN: 0, soonN: 0 }));
  const all = have.concat(zero);
  // 不同品牌有同名的店（例如兩個品牌都有「新竹光復」）→ 只有同名衝突的才在店名旁標品牌（品牌來源＝engExtMe.sites，跟新增設備選店那頁的品牌分組同一份）；其他店不變
  const brandOf = {};
  (sites || []).forEach((s) => { brandOf[s.site] = s.brand || ''; });
  const cnt = {};
  all.forEach((s) => { cnt[s.store] = (cnt[s.store] || 0) + 1; });
  all.forEach((s) => { s.brand = brandOf[s.siteKey] || ''; if (cnt[s.store] > 1 && s.brand) s.label = `${s.store}（${s.brand}）`; });
  return all;
}
export function storeRow(s) {
  const sub = s.n ? `${s.n} 台設備` : '還沒登記設備';
  return U.row({
    title: E(s.label || s.store), sub, right: s.overdueN ? U.bad(`逾期 ${s.overdueN} 台`) : '', tag: s.soonN ? U.tag(`快到期 ${s.soonN} 台`, 'warn') : '',
    chevron: true, act: 'go', attrs: GO({ site: s.siteKey, _view: 'stores' })
  });
}
const matchStore = (s, q) => { const k = String(q || '').trim().toLowerCase(); return !k || String(s.store || '').toLowerCase().includes(k); };
/** 清單那一塊（打字搜尋時只重畫這一塊）。entries＝storeEntries 的結果 */
export function storeList(entries, st) {
  const all = entries || [];
  if (!all.length) return U.empty('還沒有可以選的門市', '門市資料讀不到，請稍後再試');
  const shown = all.filter((s) => matchStore(s, st && st.q));
  if (!shown.length) return U.card(U.none(`沒有符合「${E(st.q)}」的店`));
  return U.card(shown.map(storeRow).join(''));
}
/** data：engEquipList（沒給 site）的 data；v.sites＝engExtMe 的門市 */
export function storesPage(v, data, st) {
  const entries = storeEntries(data.stores, v.sites);
  const total = (data.stores || []).reduce((a, s) => a + (Number(s.n) || 0), 0);
  return [
    U.pageTitle('設備清冊', U.link('類別與提醒', 'eq-settings')),
    total ? '' : U.note('還沒有任何設備資料。點一家店，就能開始登記那家店的消防、濾水設備。', ''),
    U.searchBox('找店名', 'eq-q', (st && st.q) || ''),
    `<div class="eng-rl">${storeList(entries, st || {})}</div>`
  ].join('');
}

/* ───────────────────────── Q1 一家店的設備 ───────────────────────── */

/** 依類別分組（後端已依類別順序排好，這裡照出現順序分組）。回 [{ cat, catName, rows[] }] */
export function groupByCat(rows) {
  const groups = [];
  (rows || []).forEach((r) => {
    let g = groups.find((x) => x.cat === r.cat);
    if (!g) { g = { cat: r.cat, catName: r.catName || r.cat, rows: [] }; groups.push(g); }
    g.rows.push(r);
  });
  return groups;
}
/** data：engEquipList（site、include_retired）的 data；o：{ name, site, showRetired } */
export function storePage(v, data, o) {
  const rows = data.rows || [];
  const active = rows.filter((r) => r.state === 'active');
  const retired = rows.filter((r) => r.state === 'retired');
  const addBtn = U.footerBar('', U.btn(`${U.icon.plus}<span>新增設備</span>`, 'eq-new', { kind: 'primary' }));
  const overdue = active.filter((r) => r.dueLevel === 'overdue').length;
  const soon = active.filter((r) => r.dueLevel === 'today' || r.dueLevel === 'soon').length;
  const head = U.headline(E(o.name), [rows.length ? `${active.length} 台使用中${retired.length ? `・${retired.length} 台已報廢` : ''}` : ''], [overdue ? U.bad(`${overdue} 台保養逾期`) : '', soon ? U.tag(`${soon} 台快到期`, 'warn') : ''].filter(Boolean));
  if (!rows.length) {
    // 空白狀態只留中間這一顆新增鈕（不再放底部那一列）
    return U.backRow('全部店', GO({ _view: 'stores' })) + head
      + U.empty('還沒登記設備', '把這家店的消防、濾水設備登記進來，快到保養日時首頁會提醒你', U.btn('新增設備', 'eq-new', { kind: 'primary' }));
  }
  const groups = groupByCat(active).map((g) => U.card(U.cardHead(E(g.catName), `${g.rows.length} 台`) + g.rows.map((r) => equipRow(r, { today: v.today })).join(''))).join('');
  const retiredBlock = retired.length
    ? `<div class="eng-acts">${U.link(`已報廢 ${retired.length} 台${o.showRetired ? '（收起來）' : '（點開看）'}`, 'eq-retired-toggle')}</div>` + (o.showRetired ? U.card(retired.map((r) => equipRow(r, { today: v.today })).join('')) : '')
    : '';
  return [
    U.backRow('全部店', GO({ _view: 'stores' })), head,
    active.length ? groups : U.card(U.none('目前沒有使用中的設備')),
    retiredBlock, addBtn
  ].join('');
}

/* ───────────────────────── Q2 保養到期（跨店） ───────────────────────── */

/** data：engEquipList（due=due）的 data：逾期在上、再來今天與 N 天內到期，後端已依下次保養日排好。o.noEquip＝一台設備都沒登記 */
export function duePage(v, data, o) {
  const rows = data.rows || [];
  const days = Number(v.settings && v.settings.equipRemindDays) || 14;
  const late = rows.filter((r) => r.dueLevel === 'overdue');
  const soon = rows.filter((r) => r.dueLevel !== 'overdue');
  if (!rows.length) {
    if (o && o.noEquip) {
      return U.pageTitle('保養到期') + U.empty('還沒登記設備', '先到設備清冊把各店的設備登記進來，逾期或快到保養日的才會列在這裡',
        U.btn('到設備清冊', 'go', { kind: 'primary', attrs: GO({ _view: 'stores' }) }));
    }
    return U.pageTitle('保養到期') + U.empty(`最近 ${days} 天沒有要保養的設備`, '逾期或快到保養日的設備，會列在這裡，首頁也會提醒');
  }
  const block = (title, list) => (list.length ? U.label(E(title), `${list.length} 台`) + U.card(list.map((r) => equipRow(r, { showStore: true, today: v.today })).join('')) : '');
  return [
    U.pageTitle('保養到期'),
    block('逾期', late),
    block(`今天與 ${days} 天內到期`, soon)
  ].join('');
}

/* ───────────────────────── Q4 設備卡 ───────────────────────── */

/**
 * 每個狀態看得到的按鈕（畫面與測試共用同一份）：
 *  primary＝登錄保養；secondary＝修改、恢復使用；links＝收在下面的小連結（報廢）。
 * 已報廢的不能加保養、不能修改（要先恢復使用）；已作廢的什麼都不能做。
 */
export function actionsOfEquip(state) {
  const out = { primary: [], secondary: [], links: [] };
  if (state === 'active') {
    out.primary.push({ act: 'mt-add', text: '登錄保養' });
    out.secondary.push({ act: 'eq-edit', text: '修改設備資料' });
    out.links.push({ act: 'eq-retire', text: '報廢這台設備' });
  } else if (state === 'retired') {
    out.secondary.push({ act: 'eq-restore', text: '恢復使用' });
  }
  return out;
}

const stateTagOf = (e) => (e.state === 'retired' ? U.tag('已報廢', 'mute') : e.state === 'void' ? U.tag('已作廢', 'mute') : '');
const kv = (k, v) => (v ? U.row({ title: E(k), right: v }) : '');

/** 下次保養日那一大塊（只有使用中的設備）：日期大字＋標籤＋還剩幾天 */
export function nextDueBlock(e, today) {
  if (e.state !== 'active') return '';
  const cls = e.dueLevel === 'overdue' ? ' is-late' : e.dueLevel === 'today' || e.dueLevel === 'soon' ? ' is-soon' : '';
  if (!e.nextDue) {
    return U.card(`<div class="eng-eq-due"><span class="eng-eq-due-k">下次保養日</span><span class="eng-eq-due-d">${e.cycleMonths ? '還沒有日期' : '不定期'}</span><span class="eng-eq-due-s">${E(leftWords(e) || '請按「修改設備資料」補上下次保養日')}</span></div>`);
  }
  return U.card(`<div class="eng-eq-due${cls}"><span class="eng-eq-due-k">下次保養日</span><span class="eng-eq-due-d">${E(dw(e.nextDue, today))}</span><span class="eng-eq-due-s">${dueTag(e)}${leftWords(e) ? ` <span>${E(leftWords(e))}</span>` : ''}</span></div>`);
}

const repairTag = (r) => (r.state === 'closed' ? U.okMark(E(r.stateName || '結案')) : r.state === 'wait' || r.state === 'check' ? U.tag(E(r.stateName || ''), 'warn') : U.tag(E(r.stateName || ''), 'info'));
/** 報修紀錄一列：能打開報修頁就做成連結（報修功能對這個人開著才行），不然只顯示文字 */
export function repairRow(r, linkOk, today) {
  const sub = [r.reportedOn ? `${dw(r.reportedOn, today)} 報修` : '', r.closedOn ? `${dw(r.closedOn, today)} 結案` : ''].filter(Boolean).join('・');
  if (!linkOk) return U.row({ title: E(r.title), sub, right: repairTag(r) });
  return `<a class="eng-row is-act eng-rlink" href="#/eng-repair/tickets?id=${encodeURIComponent(r.id)}"><span class="eng-row-t">${E(r.title)}</span><span class="eng-row-r">${repairTag(r)}</span>`
    + `<span class="eng-row-s">${sub}</span><span class="eng-row-chev">${U.icon.chevron}</span></a>`;
}

/** 保養紀錄一列：日期、廠商、內容、照片；作廢的標灰；只有 latest（最新一筆有效的）那筆有「作廢這筆保養」 */
export function maintRow(m, equip, today) {
  const void_ = m.state === 'void';
  const vend = m.vendor && m.vendor.name ? E(m.vendor.name) : '';
  const by = m.by ? E(m.by) : '';
  const next = !void_ && m.nextAfter && m.nextAfter !== m.nextBefore ? `下次保養 ${E(dNear(m.nextAfter, today))}` : '';
  const photos = U.thumbs((m.files || []).map((f) => (f && typeof f === 'object' ? f.id : f)).filter(Boolean));
  const canVoid = !void_ && m.latest && equip && equip.state !== 'void';
  const below = (m.text ? `<span class="eng-pre">${E(m.text)}</span>` : '') + photos
    + (void_ ? `<span class="eng-pre">作廢原因：${E(m.voidReason)}</span>` : '')
    + (canVoid ? `<div class="eng-acts">${U.link('作廢這筆保養', 'mt-void', { 'data-id': m.id })}</div>` : '');
  return U.row({
    title: void_ ? `<s>${E(dw(m.on, today))}</s>` : E(dw(m.on, today)), sub: [vend, by].filter(Boolean).join('・'), right: void_ ? U.tag('已作廢', 'mute') : next, below
  });
}

/**
 * d：engEquipGet 的 data；o：{ repairLink（報修功能開著才給連結） }
 * 設備卡：下次保養日大字、資料、照片、保養紀錄、報修紀錄（近一年報修 N 次）
 */
export function equipPage(v, d, o) {
  const e = d.equip || {};
  const acts = actionsOfEquip(e.state);
  const btn = (a, kind) => U.btn(E(a.text), a.act, { kind, block: true });
  const primary = acts.primary.map((a) => btn(a, 'primary')).join('');
  const second = acts.secondary.map((a) => btn(a, 'secondary')).join('');
  const links = acts.links.map((a) => U.link(E(a.text), a.act)).join('');
  const head = U.headline(E(e.name), [[E(e.catName), e.brandModel ? E(e.brandModel) : ''].filter(Boolean).join('・')], stateTagOf(e) ? [stateTagOf(e)] : [], E(e.store));
  const retiredNote = e.state === 'retired'
    ? U.note(`這台設備已報廢，不再提醒保養，也不能再加保養紀錄。${e.retireReason ? `原因：${E(e.retireReason)}。` : ''}如果還要用，按「恢復使用」。`, '') : '';
  const voidNote = e.state === 'void' ? U.note(`這台設備已作廢（建錯了）。${e.voidReason ? `原因：${E(e.voidReason)}` : ''}`, '') : '';
  const info = U.card(U.cardHead('設備資料')
    + kv('類別', E(e.catName)) + kv('廠牌型號', E(e.brandModel)) + kv('裝設日', E(dw(e.installedOn, v.today))) + kv('保養週期', E(CYCLE_TEXT(e.cycleMonths)))
    + kv('負責廠商', e.vendor && e.vendor.name ? E(e.vendor.name) : '') + kv('最近一次保養', E(dw(e.lastMaintOn, v.today)))
    + (e.note ? `<div class="eng-pad"><p class="eng-meta">備註</p><p class="eng-pre">${E(e.note)}</p></div>` : ''), 'eng-kv');
  const photoIds = (e.photos || []).map((f) => (f && typeof f === 'object' ? f.id : f)).filter(Boolean);
  const photos = photoIds.length ? U.card(U.cardHead('照片', `${photoIds.length} 張`) + `<div class="eng-pad">${U.thumbs(photoIds)}</div>`) : '';
  const maints = d.maints || [];
  const maintCard = U.card(U.cardHead('保養紀錄', maints.length ? `${maints.length} 筆` : '')
    + (maints.length ? maints.map((m) => maintRow(m, e, v.today)).join('') : U.none('還沒有保養紀錄。保養完，按上面的「登錄保養」記下來')));
  const repairs = d.repairs || [];
  const linkOk = !!(o && o.repairLink);
  const repairCard = U.card(U.cardHead('報修紀錄', `近一年報修 ${Number(d.repairN365) || 0} 次`)
    + (repairs.length ? repairs.map((r) => repairRow(r, linkOk, v.today)).join('') : U.none('還沒有連到這台設備的報修單。建報修單時可以選這台設備')));
  return [
    U.backRow(E(e.store), GO({ site: e.siteKey || e.site, _view: 'stores' })),
    head, retiredNote, voidNote, nextDueBlock(e, v.today),
    primary || second ? `<div class="eng-stack">${primary}${second}</div>` : '',
    info, photos, maintCard, repairCard,
    links ? `<div class="eng-acts eng-tail">${links}</div>` : ''
  ].join('');
}
