/**
 * modules/eng-repair/screens.js — 報修派工與廠商的畫面：每個函式吃後端給的資料、回 HTML 字串（不碰畫面，測試直接驗字串）。
 * 外面來的字（店名、狀況、人名、廠商名、電話、處理紀錄）一律在這裡 esc()；日期一律帶星期（C.dw）；金額千分位（U.money）。
 * 狀態、第幾天、派工次數、平均完工天數都是後端算好的，這裡只照著寫。
 */
'use strict';

import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as Pick from '../eng-shared/ext-pick.js';
import { EXT_ERR } from '../eng-shared/ext-api.js';
import { STATES, STATE_NAME } from './data.js';

const E = U.esc;
const GO = (o) => C.goAttr(o);
const digits = (s) => String(s == null ? '' : s).replace(/[^\d+]/g, '');
const idsOf = (list) => (Array.isArray(list) ? list : []).map((f) => (f && typeof f === 'object' ? f.id : f)).filter(Boolean);
const isPhotoFile = (f) => { if (!f || typeof f !== 'object') return true; const k = String(f.kind || f.type || '').toLowerCase(); return !k || k === 'photo' || k === 'image' || k.indexOf('image/') === 0; };
const isVideoFile = (f) => !!f && typeof f === 'object' && /video/i.test(String(f.kind || f.type || ''));
/** 「看影片」：data-video 讓 index.js 走頁內播放器（player.js），不是開新分頁。data-act 維持 rp-openfile（文件／圖面照舊開新分頁） */
const vidBtn = (f) => `<button type="button" class="eng-link" data-act="rp-openfile" data-video="1" data-id="${E(f.id)}">${U.icon.video}<span>看影片</span></button>`;
const nameOf = (x) => (x && typeof x === 'object' ? x.name || '' : String(x || ''));
/** '2027-01-11T02:10:00Z' → '10:10'（台北時間）；不是時間字串回空 */
export function hm(at) {
  if (!/^\d{4}-\d\d-\d\dT/.test(String(at || ''))) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }).format(d); } catch (_) { return ''; }
}
export const stateName = (s) => STATE_NAME[s] || '';

/** 可以按的電話：點了直接撥號（沒有電話回空字串） */
export const telLink = (phone) => (String(phone || '').trim()
  ? `<a class="eng-tel" data-act="tel" href="tel:${E(digits(phone))}" aria-label="打電話 ${E(phone)}">${U.icon.phone}<span>${E(phone)}</span></a>` : '');

/* ───────────────────────── 啟動失敗與讀不到 ───────────────────────── */

/** boot 失敗時的整頁。b：{ state, error, admin } */
export function bootFail(b) {
  const retry = U.btn('再試一次', 'retry', { kind: 'primary' });
  if (b.state === 'not_open') return U.empty('這個功能還在試用', EXT_ERR.not_open);
  if (b.state === 'not_inited') return U.empty('報修派工還沒初始化', b.admin ? '初始化沒有成功，請稍後再按一次重試' : '請系統管理者先打開一次，開放之後就能用', b.admin ? retry : '');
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

/* ───────────────────────── 報修單一列 ───────────────────────── */

/** 狀態標籤：待處理＝紅（影響營業）或橘；已派／處理中＝藍；等確認＝橘；結案＝綠勾；作廢＝灰 */
export function stateTag(r) {
  const s = r.state;
  if (s === 'wait') return r.urgent === '1' || r.urgent === true ? U.tag('待處理・影響營業', 'bad') : U.tag('待處理', 'warn');
  if (s === 'sent' || s === 'doing') return U.tag(E(stateName(s)), 'info');
  if (s === 'check') return U.tag('完工待確認', 'warn');
  if (s === 'closed') return U.okMark('結案');
  if (s === 'void') return U.tag('已作廢', 'mute');
  return U.tag(E(r.stateName || ''), 'mute');
}
/** 「第 N 天」：從門市報修那天算起（後端給 ageDays；同一天也寫第 1 天） */
export const dayText = (r) => `第 ${Math.max(1, Number(r.ageDays) || 0)} 天`;

export function ticketRow(r) {
  const open = r.state !== 'closed' && r.state !== 'void';
  const vend = r.vendor && r.vendor.name ? E(r.vendor.name) : '';
  const since = (r.state === 'sent' || r.state === 'doing') && r.stepDays != null ? `派出 ${Number(r.stepDays)} 天` : '';
  const sub = [E(r.title), vend, since].filter(Boolean).join('・');
  return U.row({
    title: E(r.store), sub, right: stateTag(r),
    rightSub: open ? dayText(r) : (r.stepOn ? `${C.dw(r.stepOn)}${r.state === 'closed' ? ' 結案' : ''}` : ''),
    chevron: true, act: 'go', attrs: GO({ id: r.id })
  });
}
const matchRow = (r, q) => { const k = String(q || '').trim().toLowerCase(); return !k || String(r.store || '').toLowerCase().includes(k) || String(r.title || '').toLowerCase().includes(k); };

/** 清單那一塊（打字搜尋時只重畫這一塊）。rows：後端這次給的；st：{ sub, q } */
export function ticketList(rows, st, filter) {
  const base = (rows || []);
  const bySub = filter === 'open' && st.sub ? base.filter((r) => r.state === st.sub) : base;
  const shown = bySub.filter((r) => matchRow(r, st.q));
  if (!base.length) {
    if (filter === 'closed') return U.empty('還沒有已結案的報修', '結案的報修單會收在這裡，可以回頭查');
    if (filter === 'void') return U.empty('沒有作廢的報修單', '');
    // 底部固定列（listPage）已經有「新增報修」，這裡不再放第二顆
    return U.empty('目前沒有進行中的報修', '門市用 LINE 報修時，按下面的「新增報修」幫他們建單');
  }
  if (!shown.length) return U.card(U.none(st.q ? `沒有符合「${E(st.q)}」的報修單` : '這一類目前沒有報修單'));
  return U.card(shown.map(ticketRow).join(''));
}

/* ───────────────────────── R1 報修單清單 ───────────────────────── */

const KPI = [['wait', '待處理', '還沒派廠商'], ['sent', '已派', '等廠商接手'], ['doing', '處理中', '廠商正在修'], ['check', '等確認', '等你確認結案']];
/** data：{ counts, rows }；st：{ filter, sub, q } */
export function listPage(v, data, st) {
  const filter = st.filter || 'open';
  const counts = data.counts || {};
  const cells = KPI.map(([k, text, say]) => ({
    k: text, v: String(Number(counts[k]) || 0), unit: '張', act: 'rp-kpi', attrs: { 'data-v': k, 'aria-pressed': st.sub === k ? 'true' : 'false' },
    s: st.sub === k ? '只看這一類（再點一下取消）' : (Number(counts[k]) ? say : ''), warn: st.sub === k || (k === 'check' && Number(counts[k]) > 0), bad: k === 'wait' && Number(counts[k]) > 0 && st.sub !== k
  }));
  return [
    U.pageTitle('報修單'),
    filter === 'open' ? U.kpis(cells) : '',
    U.seg([{ v: 'open', text: '進行中' }, { v: 'closed', text: '已結案' }, { v: 'void', text: '作廢' }], filter, 'rp-filter'),
    U.searchBox('找店名或狀況', 'rp-q', st.q || ''),
    `<div class="eng-rl">${ticketList(data.rows, st, filter)}</div>`
  ].join('') + U.footerBar('', U.btn(`${U.icon.plus}<span>新增報修</span>`, 'rp-new', { kind: 'primary' }));
}

/* ───────────────────────── R3 報修單詳情 ───────────────────────── */

/** 退回上一站會回到哪一站 */
export const BACK_TO = { sent: 'wait', doing: 'sent', check: 'doing' };
const NEXT = { sent: ['doing', '廠商開始處理'], doing: ['check', '廠商說修好了'], check: ['closed', '確認結案'] };

/**
 * 每一站看得到的按鈕（畫面與測試共用同一份）：
 *  primary＝這一站的「下一步」（大按鈕）；note＝補處理紀錄（結案後叫「加備註」，也是結案後唯一的按鈕）；links＝收在下面的小連結（改、退回、作廢）
 * 結案、作廢之後：不能改、不能退回、不能作廢（後端也擋）。作廢之後什麼都不能做。
 */
export function actionsOf(state) {
  const out = { primary: [], note: null, links: [] };
  if (state === 'void') return out;
  if (state === 'wait') out.primary.push({ act: 'rp-dispatch', text: '派廠商' });
  else if (NEXT[state]) out.primary.push({ act: 'rp-step', to: NEXT[state][0], text: NEXT[state][1] });
  out.note = { act: 'rp-note', text: state === 'closed' ? '加備註' : '補一筆處理紀錄' };
  if (state === 'closed') return out;
  out.links.push({ act: 'rp-edit', text: '修改報修內容' });
  if (BACK_TO[state]) out.links.push({ act: 'rp-back', text: `退回上一站（回到「${STATE_NAME[BACK_TO[state]]}」）` });
  out.links.push({ act: 'rp-void', text: '作廢這張報修單' });
  return out;
}

const stageIndex = (state) => STATES.indexOf(state);
/** 五站進度條＋每一站的日期與誰；stations：後端 [{key,name,on,at,by}] */
export function stationsHtml(repair, stations) {
  const cur = stageIndex(repair.state);
  const isVoid = repair.state === 'void';
  const list = (stations && stations.length ? stations : STATES.map((k) => ({ key: k, name: STATE_NAME[k], on: '', at: '', by: '' })));
  const mark = (s, i) => (isVoid ? (s.on ? 'done' : 'todo') : i < cur ? 'done' : i === cur ? (s.key === 'closed' ? 'done' : 'now') : 'todo');
  const bar = list.map((s, i) => `<i class="is-${mark(s, i) === 'todo' ? 'todo' : mark(s, i)}"></i>`).join('');
  const head = isVoid
    ? `<div class="eng-st-now"><b>已作廢</b><span>${repair.voidReason ? '原因：' + E(repair.voidReason) : ''}</span></div>`
    : `<div class="eng-st-now"><b>${E(stateName(repair.state) || repair.stateName || '')}</b><span>${repair.state === 'closed' ? '' : dayText(repair)}</span></div>`;
  const steps = U.steps(list.map((s, i) => ({
    text: E(s.name || STATE_NAME[s.key] || ''), state: mark(s, i), date: s.on ? C.dw(s.on) : '',
    sub: s.on ? [s.by ? E(s.by) : '', hm(s.at)].filter(Boolean).join('・') : ''
  })));
  return U.card(`<div class="eng-pad">${head}<div class="eng-stbar${isVoid ? ' is-void' : ''}" role="img" aria-label="五站進度">${bar}</div></div>${steps}`);
}

/** 時間線（新的在上）。每筆：站別變動／退回／作廢（repair_step）、處理紀錄（repair_note） */
export function timelineHtml(list) {
  if (!list || !list.length) return U.none('還沒有處理紀錄。有新的狀況，按上面的「補一筆處理紀錄」');
  return list.map((t) => {
    const by = [t.by ? E(t.by) : '', hm(t.at)].filter(Boolean).join('・');
    const files = (t.files || []);
    const photos = U.thumbs(idsOf(files.filter(isPhotoFile)));
    const vids = files.filter(isVideoFile).map(vidBtn).join('');
    if (t.type === 'repair_note') {
      return U.row({ title: '處理紀錄', sub: by, right: t.on ? C.dw(t.on) : '', below: (t.text ? `<span class="eng-pre">${E(t.text)}</span>` : '') + photos + vids });
    }
    const from = stageIndex(t.from);
    const to = stageIndex(t.to);
    let title;
    if (t.to === 'void') title = '作廢';
    else if (from >= 0 && to >= 0 && to < from) title = `退回：${E(stateName(t.from))} → ${E(stateName(t.to))}`;
    else title = `${E(stateName(t.to) || t.to || '')}${t.to === 'sent' && nameOf(t.vendor) ? ` 派給 ${E(nameOf(t.vendor))}` : ''}${t.skip && t.to !== 'sent' ? '（同一天一併標記）' : ''}`;   // 待處理直接跳站時，「已派廠商」那一筆就是派工本身，不寫「一併標記」
    const why = t.text ? `<span class="eng-pre">${(t.to === 'void' || (from >= 0 && to >= 0 && to < from)) ? '原因：' : ''}${E(t.text)}</span>` : '';
    return U.row({ title, sub: by, right: t.on ? C.dw(t.on) : '', below: why + photos + vids });
  }).join('');
}

/**
 * 廠商卡：名稱、聯絡人、電話（可撥）；廠商後來被停用，單上照樣顯示。
 * 後端說這家廠商被清掉了（vendor.state 是 'gone'、名字是「（找不到這家廠商）」）：只顯示名字，不給連結、不給電話（點進去只會找不到）。
 * 已經派出去的單（sent／doing／check）加一行小字：要換廠商，要先退回「待處理」（後端也擋：派了廠商再帶別家會回 bad_state）。
 */
export function vendorCard(vendor, state) {
  if (!vendor) return '';
  const hint = state === 'sent' || state === 'doing' || state === 'check' ? `<div class="eng-pad">${U.hint('要換廠商，請先退回到「待處理」，再重新派工')}</div>` : '';
  if (vendor.state === 'gone') {
    return U.card(U.row({ title: E(vendor.name || '（找不到這家廠商）'), sub: '這家廠商的資料已經被清除了' }) + hint);
  }
  return U.card(
    U.row({ title: E(vendor.name) + (vendor.state === 'off' ? ` ${U.tag('已停用', 'mute')}` : ''), sub: vendor.contact ? `聯絡人 ${E(vendor.contact)}` : '', chevron: true, act: 'go', attrs: GO({ id: vendor.id, _view: 'vendors' }) })
    + (vendor.phone ? `<div class="eng-pad">${telLink(vendor.phone)}</div>` : '') + hint);
}

/**
 * 連到的設備（第四批）：寫出設備名；設備還在用、而且這個人進得去設備頁（info.state 是 active）才做成可以點到設備頁的連結；
 * 設備已報廢、作廢、被清掉（名字是空的）、讀不到（info 是 null）只顯示文字，不給連結，頁面不會壞。
 * info：index.js 讀 engEquipGet 回來的 { id, name, state }；沒傳或讀不到就是 null。
 */
export function equipCard(v, r, info) {
  const eq = r && r.equip;
  if (!eq || !eq.id) return '';
  const name = (info && info.name) || eq.name || '';
  if (!name) return U.card(U.row({ title: '連到設備', sub: '這台設備的資料已經被清除了' }));
  if (info && info.state === 'active') {
    return U.card(`<a class="eng-row is-act eng-rlink" href="#/eng-equip/stores?id=${encodeURIComponent(eq.id)}"><span class="eng-row-t">連到設備：${E(name)}</span>`
      + `<span class="eng-row-s">點開看這台設備的保養與報修紀錄</span><span class="eng-row-chev">${U.icon.chevron}</span></a>`);
  }
  const why = info && info.state === 'retired' ? '這台設備已報廢' : info && info.state === 'void' ? '這台設備已作廢' : '';
  return U.card(U.row({ title: `連到設備：${E(name)}`, sub: why }));
}

/** d：engRepairGet 的 data（index.js 會另外附 equipInfo）；v：viewer；回整頁 HTML */
export function detailPage(v, d) {
  const r = d.repair || {};
  const acts = actionsOf(r.state);
  const skill = r.skill ? (v.skills || []).find((s) => s.code === r.skill) : null;
  const subs = [
    `${C.dw(r.reportedOn)} 門市報修`,
    r.reporter ? `${E(r.reporter)} 報的` : '',
    skill ? E(skill.name) : (r.skillName ? E(r.skillName) : '')
  ].filter(Boolean);
  const urgent = r.urgent === '1' || r.urgent === true;
  const photos = (r.photos || []).filter(isPhotoFile);
  const vids = (r.photos || []).filter(isVideoFile);
  const primary = acts.primary.map((a) => U.btn(E(a.text), a.act, { kind: 'primary', block: true, attrs: a.to ? { 'data-to': a.to } : null })).join('');
  const backL = acts.links.find((a) => a.act === 'rp-back');
  const tailL = acts.links.filter((a) => a.act !== 'rp-back').map((a) => U.link(E(a.text), a.act)).join('');
  const next = (primary || backL)
    ? U.card(`<div class="eng-next"><p class="eng-next-t">${r.state === 'wait' ? '下一步：挑一家廠商派工' : '下一步'}</p>${primary}${backL ? `<div class="eng-acts">${U.link(E(backL.text), backL.act)}</div>` : ''}</div>`)
    : '';
  const noteBtn = acts.note ? U.btn(E(acts.note.text), acts.note.act, { kind: acts.primary.length ? 'secondary' : 'primary', block: true }) : '';
  const equip = equipCard(v, r, d.equipInfo);
  const docs = d.docsLink && d.docsLink.params ? `<a class="eng-link eng-docs-link" href="#/eng-docs/stores?id=${encodeURIComponent(d.docsLink.params.id || r.site || '')}">${U.icon.file}<span>看這家店的圖面</span></a>` : '';
  return [
    U.backRow('全部報修單', GO({})),
    U.headline(E(r.title), [subs.join('・')], urgent ? [U.bad('影響營業')] : [], E(r.store)),
    r.detail ? U.card(`<div class="eng-pad"><p class="eng-pre">${E(r.detail)}</p></div>`) : '',
    stationsHtml(r, d.stations),
    next,
    vendorCard(d.vendor, r.state),
    photos.length || vids.length ? U.card(U.cardHead('報修照片', `${photos.length + vids.length} 個`) + `<div class="eng-pad">${U.thumbs(idsOf(photos))}${vids.map(vidBtn).join('')}</div>`) : '',
    U.card(U.cardHead('處理紀錄', (d.timeline || []).length ? `${d.timeline.length} 筆` : '') + `<div class="eng-tlr">${timelineHtml(d.timeline)}</div>`),
    noteBtn,
    equip,
    docs,
    tailL ? `<div class="eng-acts eng-tail">${tailL}</div>` : ''
  ].join('');
}

/* ───────────────────────── V1 廠商清單 ───────────────────────── */

const vMatch = (x, q, skill) => {
  const k = String(q || '').trim().toLowerCase();
  const okQ = !k || String(x.name || '').toLowerCase().includes(k) || String(x.contact || '').toLowerCase().includes(k);
  const okS = !skill || (x.skills || []).some((s) => s.code === skill);
  return okQ && okS;
};
export function vendorRow(x) {
  const sk = (x.skills || []).map((s) => E(s.name)).join('、');
  const open = x.stats && Number(x.stats.openN) ? `處理中 ${Number(x.stats.openN)} 件` : '';
  return U.row({
    title: E(x.name) + (x.state === 'off' ? ` ${U.tag('已停用', 'mute')}` : ''),
    sub: [sk, Pick.statsText(x.stats)].filter(Boolean).join('・'), right: open ? U.tag(open, 'info') : '', chevron: true, act: 'go', attrs: GO({ id: x.id })
  });
}
/** 清單那一塊（打字搜尋時只重畫這一塊）。rows：全部廠商（含停用）；st：{ q, skill, showOff } */
export function vendorList(rows, st) {
  const all = rows || [];
  if (!all.length) return U.empty('還沒有廠商', '先新增一家常合作的，派工的時候才有得挑', U.btn('新增廠商', 'vd-new', { kind: 'primary' }));
  const act = all.filter((x) => x.state !== 'off' && vMatch(x, st.q, st.skill));
  const off = all.filter((x) => x.state === 'off' && vMatch(x, st.q, st.skill));
  const main = act.length ? U.card(act.map(vendorRow).join('')) : U.card(U.none(st.q || st.skill ? '沒有符合的廠商' : '目前沒有使用中的廠商'));
  const tail = off.length
    ? U.link(`已停用 ${off.length} 家${st.showOff ? '（收起來）' : '（點開看）'}`, 'vd-offtoggle') + (st.showOff ? U.card(off.map(vendorRow).join('')) : '')
    : '';
  return main + tail;
}
export function vendorsPage(v, data, st) {
  const skills = (v.skills || []).filter((s) => !s.off);
  return [
    U.pageTitle('廠商', U.link('類別與提醒', 'vd-settings')),
    U.searchBox('找廠商名稱或聯絡人', 'vd-q', st.q || ''),
    skills.length ? U.pills([{ v: '', text: '全部' }].concat(skills.map((s) => ({ v: s.code, text: E(s.name) }))), st.skill || '', 'vd-skill') : '',
    `<div class="eng-vl">${vendorList(data.rows, st)}</div>`
  ].join('') + U.footerBar('', U.btn(`${U.icon.plus}<span>新增廠商</span>`, 'vd-new', { kind: 'primary' }));
}

/* ───────────────────────── V2 廠商資料卡 ───────────────────────── */

export function quoteRows(quotes) {
  if (!quotes || !quotes.length) return U.none('還沒有報價紀錄');
  return quotes.map((q) => {
    const files = q.files || [];
    const photos = U.thumbs(idsOf(files.filter((f) => isPhotoFile(f) && !/pdf|doc/i.test(String(f.type || f.kind || '')))));
    const docs = files.filter((f) => f && typeof f === 'object' && /pdf|doc/i.test(String(f.type || f.kind || ''))).map((f, i) => `<button type="button" class="eng-link" data-act="rp-openfile" data-id="${E(f.id)}">${U.icon.file}<span>看報價單 ${i + 1}</span></button>`).join('');
    return U.row({
      title: E(q.title), sub: `${q.on ? C.dw(q.on) : ''}${q.repairId ? '・連到一張報修單' : ''}`,
      right: q.amount == null || q.amount === '' ? U.muted('沒填金額') : U.money(q.amount),
      below: photos + docs + U.link('作廢這筆報價', 'vd-qvoid', { 'data-id': q.id, 'data-ver': q.ver })
    });
  }).join('');
}
export function vendorRepairRows(list) {
  if (!list || !list.length) return U.none('這家廠商還沒有派工紀錄');
  return list.map((x) => U.row({
    title: E(x.store), sub: E(x.title), right: stateTag({ state: x.state, stateName: x.stateName }),
    rightSub: x.days != null && x.days !== '' ? `${Number(x.days)} 天` : (x.sentOn ? `${C.dw(x.sentOn)} 派` : ''),
    chevron: true, act: 'go', attrs: GO({ id: x.id, _view: 'tickets' })
  })).join('');
}
export function vendorPage(v, d) {
  const x = d.vendor || {};
  const s = x.stats || {};
  const skills = (x.skills || []).map((k) => E(k.name)).join('、');
  const off = x.state === 'off';
  const avg = s.avgDays == null ? '—' : Number(s.avgDays).toFixed(1);
  return [
    U.backRow('全部廠商', GO({ _view: 'vendors' })),
    U.headline(E(x.name) + (off ? ` ${U.tag('已停用', 'mute')}` : ''), [skills ? `專長：${skills}` : '還沒填專長']),
    U.card(`<div class="eng-pad eng-vend-b">${x.contact ? `<p class="eng-meta">聯絡人　${E(x.contact)}</p>` : ''}${telLink(x.phone)}${x.note ? `<p class="eng-pre">${E(x.note)}</p>` : ''}${off && x.offReason ? `<p class="eng-meta">停用原因：${E(x.offReason)}</p>` : ''}</div>`),
    U.kpis([
      { k: '派工次數', v: String(Number(s.dispatchN) || 0), unit: '次' },
      { k: '已完工', v: String(Number(s.doneN) || 0), unit: '張' },
      { k: '平均完工', v: avg, unit: avg === '—' ? '' : '天', s: s.avgDays == null ? '還沒有結案的單' : '' },
      { k: '處理中', v: String(Number(s.openN) || 0), unit: '張' }
    ]),
    U.acts(U.btn('修改資料', 'vd-edit', { kind: 'secondary' }), U.btn('新增報價', 'vd-quote', { kind: 'primary' }), off ? U.btn('恢復使用', 'vd-on', { kind: 'secondary' }) : U.btn('停用這家', 'vd-off', { kind: 'secondary' })),
    U.card(U.cardHead('歷次報價') + quoteRows(d.quotes)),
    U.card(U.cardHead('最近派工') + vendorRepairRows(d.repairs))
  ].join('');
}
