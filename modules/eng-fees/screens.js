/**
 * modules/eng-fees/screens.js — 加盟店費用、對帳單、單價表的畫面：每個函式吃後端給的資料、回 HTML 字串（不碰畫面，測試直接驗字串）。
 * 外面來的字（店名、標題、品項、備註、人名）一律在這裡 esc()；日期一律帶星期（C.dw）；金額千分位＋「元」（fmt.amt）。
 * 金額、狀態、逾期天數都是後端算好的，這裡只照著寫，沒有任何加總、算稅。手機 390 寬：明細用上下兩行排，不用橫向捲動的表格。
 */
'use strict';

import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import { EXT_ERR } from '../eng-shared/ext-api.js';
import { amt, monthLabel, monthShort, addMonth, prevMonthOf, taipeiDate, feeTag, stmtTag, feeStateName, stmtStateName, isDocFile, idsOf } from './fmt.js';
import { statementHtml } from './print.js';

const E = U.esc;
const GO = (o) => C.goAttr(o);
const dw = (d) => (d ? C.dw(d) : '');
const qtyText = (q) => String(Number(q));

/* ───────────────────────── 啟動失敗與讀不到 ───────────────────────── */

/** boot 失敗時的整頁。b：{ state, error, admin } */
export function bootFail(b) {
  const retry = U.btn('再試一次', 'retry', { kind: 'primary' });
  if (b.state === 'not_open') return U.empty('這個功能還在試用', EXT_ERR.not_open);
  if (b.state === 'not_inited') return U.empty('加盟店費用還沒初始化', b.admin ? '初始化沒有成功，請稍後再按一次重試' : '請系統管理者先打開一次，開放之後就能用', b.admin ? retry : '');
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

/* ───────────────────────── 共用小塊 ───────────────────────── */

/** 檔案（照片縮圖＋文件按鈕）。files：[{id,kind,type,bytes}] 或檔號字串；docLabel：文件按鈕的字 */
export function filesBlock(files, docLabel) {
  const list = Array.isArray(files) ? files : [];
  const photos = list.filter((f) => !isDocFile(f));
  const docs = list.filter((f) => isDocFile(f));
  const docBtns = docs.map((f, i) => `<button type="button" class="eng-link" data-act="fe-openfile" data-id="${E(f.id)}">${U.icon.file}<span>${E(docLabel)} ${i + 1}</span></button>`).join('');
  return U.thumbs(idsOf(photos)) + docBtns;
}

/** 直營店提示（M7：後端不擋，選到直營店時提醒一句）。site：engExtMe.sites 的一格 */
export const isDirectSite = (s) => !!s && s.kind === 'project' && /直營/.test(String(s.projKind || ''));
export const DIRECT_HINT = '這是直營店。加盟店費用是開給加盟主的，直營店通常不用開，確定要開再存。';

/* ───────────────────────── F1 費用清單 ───────────────────────── */

const matchFee = (r, q) => { const k = String(q || '').trim().toLowerCase(); return !k || String(r.store || '').toLowerCase().includes(k) || String(r.title || '').toLowerCase().includes(k); };

export function feeRow(f) {
  const stmtLine = f.stmt && f.stmt.month ? `已列入 ${monthShort(f.stmt.month)}對帳單${f.stmt.state === 'draft' ? '（草稿）' : f.stmt.state === 'void' ? '（已作廢）' : ''}` : '';
  return U.row({
    title: E(f.store), sub: [E(f.title), dw(f.feeOn)].filter(Boolean).join('・'), right: amt(f.total), tag: feeTag(f),
    below: stmtLine ? U.muted(E(stmtLine)) : '', chevron: true, act: 'go', attrs: GO({ id: f.id })
  });
}
/** 清單那一塊（打字搜尋時只重畫這一塊）。rows：後端這次給的；st：{ q, filter } */
export function feeList(rows, st) {
  const base = rows || [];
  const shown = base.filter((r) => matchFee(r, st.q));
  if (!base.length) {
    if (st.filter === 'draft') return U.empty('沒有等簽回的費用', '開了費用、等加盟主簽回報價單的，會放在這裡');
    if (st.filter === 'signed') return U.empty('沒有已簽回、還沒列入對帳單的費用', '簽回的費用會在每月 1 日（或按「產生上月對帳單」）列進對帳單');
    if (st.filter === 'billed') return U.empty('還沒有列入對帳單的費用', '對帳單確認之後，裡面的費用會變成「已列入」');
    if (st.filter === 'void') return U.empty('沒有作廢的費用', '');
    return U.empty('還沒有費用', '加盟店的工程費用先在這裡開一筆，等加盟主簽回報價單，才能列進每月對帳單', U.btn('新增費用', 'fe-new', { kind: 'primary' }));
  }
  if (!shown.length) return U.card(U.none(st.q ? `沒有符合「${E(st.q)}」的費用` : '沒有符合的費用'));
  return U.card(shown.map(feeRow).join(''));
}
const FILTERS = [['all', '全部'], ['draft', '等簽回'], ['signed', '已簽回'], ['billed', '已列入'], ['void', '作廢']];
const selectBox = (act, label, options, value) => `<select class="input eng-in eng-fil-s" data-act="${act}" aria-label="${E(label)}">${options.map(([v, t]) => `<option value="${E(v)}"${String(v) === String(value) ? ' selected' : ''}>${E(t)}</option>`).join('')}</select>`;
/** 最近 12 個月（含今天這個月）的月份選單 */
export function monthOptions(today) {
  const cur = String(today || '').slice(0, 7);
  const out = [['', '全部月份']];
  for (let i = 0; i < 12; i += 1) { const m = addMonth(cur, -i); out.push([m, monthLabel(m)]); }
  return out;
}
/** data：{ counts, rows }；st：{ filter, site, month, q } */
export function feesPage(v, data, st) {
  const c = data.counts || {};
  const dupName = (n) => (v.sites || []).filter((x) => x.name === n).length > 1;
  const sites = (v.sites || []).map((s) => [s.site, dupName(s.name) && s.brand ? `${s.name}（${s.brand}）` : s.name]);   // 不同品牌同店名時帶品牌
  const pills = FILTERS.map(([k, t]) => ({ v: k, text: t, n: k === 'draft' || k === 'signed' || k === 'billed' ? Number(c[k]) || 0 : undefined }));
  // 「還沒有費用」那塊自己有新增鈕：這時不再放底部那一顆
  const emptyAll = !(data.rows || []).length && (st.filter || 'all') === 'all';
  return [
    U.pageTitle('加盟店費用'),
    U.pills(pills, st.filter || 'all', 'fe-filter'),
    `<div class="eng-fil">${selectBox('fe-site', '只看哪一家店', [['', '全部店']].concat(sites), st.site || '')}${selectBox('fe-month', '只看哪個月', monthOptions(v.today), st.month || '')}</div>`,
    U.searchBox('找店名或項目', 'fe-q', st.q || ''),
    `<div class="eng-rl">${feeList(data.rows, st)}</div>`
  ].join('') + (emptyAll ? '' : U.footerBar('', U.btn(`${U.icon.plus}<span>新增費用</span>`, 'fe-new', { kind: 'primary' })));
}

/* ───────────────────────── F3 費用詳情 ───────────────────────── */

/**
 * 每個狀態看得到的按鈕（畫面與測試共用同一份）：
 *  primary＝大按鈕（確認簽回）；secondary＝次要按鈕（修改）；links＝收在下面的小連結（列印報價單、作廢）。
 * 已簽回的不能改（金額以簽回的報價單為準）；已列入確認過的對帳單的不能作廢（要先作廢那張對帳單）；作廢的什麼都不能做。
 */
export function actionsOfFee(state) {
  const out = { primary: [], secondary: [], links: [] };
  if (state === 'draft') {
    out.primary.push({ act: 'fe-sign', text: '確認簽回（上傳報價單）' });
    out.secondary.push({ act: 'fe-edit', text: '修改' });
    out.links.push({ act: 'fe-print-quote', text: '列印報價單（給加盟主簽）' }, { act: 'fe-void', text: '作廢這筆費用' });
  } else if (state === 'signed') {
    out.links.push({ act: 'fe-print-quote', text: '列印報價單' }, { act: 'fe-void', text: '作廢這筆費用' });
  }
  return out;
}

/** 明細列：品項、數量×單價、金額；單價跟單價表不同時標橘字（數字都是後端的） */
export function lineRow(l) {
  const diff = l.diff && l.tablePrice != null ? `<span class="eng-diff">與單價表不同（單價表 ${amt(l.tablePrice)}）</span>` : '';
  return U.row({ title: E(l.name), sub: `${E(qtyText(l.qty))} ${E(l.unit)} × ${amt(l.price)}`, right: amt(l.amount), below: diff });
}

/** d：engFeeGet 的 data（{ id, ver, fee, repair, stmt }） */
export function feeDetailPage(v, d) {
  const f = d.fee || {};
  const acts = actionsOfFee(f.state);
  const sub = [dw(f.feeOn), E(feeStateName(f))].filter(Boolean);
  const head = U.headline(E(f.title), [sub.join('・')], [], E(f.store));
  const lines = U.card(U.cardHead('明細', `${(f.lines || []).length} 項`) + (f.lines || []).map(lineRow).join('')
    + U.sums([{ k: '合計（金額均含稅）', v: amt(f.total), strong: true }]));
  const signed = f.state === 'draft'
    ? U.card(U.cardHead('加盟主簽回') + `<div class="eng-pad"><p class="eng-meta">還沒簽回。把報價單列印出來給加盟主簽名，拍照後按「確認簽回」上傳；簽回之後才能列進對帳單。</p></div>`)
    : f.state === 'void'
      ? ''
      : U.card(U.cardHead('加盟主簽回') + `<div class="eng-pad">${U.okMark(`${E(C.d(f.signedOn))} 簽回`)}${filesBlock(f.signedFiles, '看簽回報價單')}</div>`);
  const quote = (f.quoteFiles || []).length ? U.card(U.cardHead('廠商原始報價單') + `<div class="eng-pad">${filesBlock(f.quoteFiles, '看原始報價單')}</div>`) : '';
  const stmt = d.stmt && d.stmt.id
    ? U.card(U.row({ title: `已列入 ${E(monthShort(d.stmt.month))}對帳單・第 ${Number(d.stmt.rev)} 版`, sub: E(d.stmt.stateName || ''), chevron: true, act: 'go', attrs: GO({ id: d.stmt.id, _view: 'stmts' }) }))
    : '';
  const rep = d.repair && d.repair.id
    ? `<a class="eng-link eng-docs-link" href="#/eng-repair/tickets?id=${encodeURIComponent(d.repair.id)}">${U.icon.file}<span>連到報修單：${E(d.repair.title)}${d.repair.stateName ? `（${E(d.repair.stateName)}）` : ''}</span></a>`
    : '';
  const voidNote = f.state === 'void' ? U.card(`<div class="eng-pad">${U.tag('已作廢', 'mute')}<p class="eng-pre">作廢原因：${E(f.voidReason)}</p></div>`) : '';
  const billedNote = f.state === 'billed' ? U.note('這筆費用已列入確認過的對帳單，不能改、也不能單獨作廢；要先作廢那張對帳單。', '') : '';
  const primary = acts.primary.map((a) => U.btn(E(a.text), a.act, { kind: 'primary', block: true })).join('');
  const second = acts.secondary.map((a) => U.btn(E(a.text), a.act, { kind: 'secondary', block: true })).join('');
  const links = acts.links.map((a) => U.link(E(a.text), a.act)).join('');
  return [
    U.backRow('全部費用', GO({})),
    head, voidNote, lines, signed, quote, stmt, billedNote, rep,
    f.note ? U.card(U.cardHead('備註') + `<div class="eng-pad"><p class="eng-pre">${E(f.note)}</p></div>`) : '',
    primary || second ? `<div class="eng-stack">${primary}${second}</div>` : '',
    links ? `<div class="eng-acts eng-tail">${links}</div>` : ''
  ].join('');
}

/* ───────────────────────── F4 對帳單清單 ───────────────────────── */

export function stmtRow(s) {
  let when = '';
  if (s.state === 'confirmed') when = Number(s.overdueDays) > 0 ? U.bad(`逾期 ${Number(s.overdueDays)} 天`) : `付款期限 ${E(dw(s.dueOn))}`;
  else if (s.state === 'paid') when = `${E(dw(s.paidOn))} 付款`;
  return U.row({
    title: E(s.store), sub: [`第 ${Number(s.rev)} 版・${Number(s.feeN)} 筆費用`, when].filter(Boolean).join('・'), right: amt(s.total), tag: stmtTag(s),
    chevron: true, act: 'go', attrs: GO({ id: s.id })
  });
}
/** 產生對帳單後，把後端回的結果講白話：{ month, created[], refreshed[], skipped[] } */
export function generateResult(res) {
  const m = monthShort(res.month);
  const created = res.created || [], refreshed = res.refreshed || [], skipped = res.skipped || [], merged = res.merged || [];
  if (!created.length && !refreshed.length && !skipped.length && !merged.length) {
    return U.note(`${E(m)}沒有要對帳的費用。要先有「已簽回」的費用，才會列進對帳單。`, '');
  }
  const rows = [].concat(
    created.map((x) => U.row({ title: E(x.store), sub: `新開第 ${Number(x.rev)} 版，${Number(x.feeN)} 筆費用`, right: amt(x.total), chevron: true, act: 'go', attrs: GO({ id: x.id }) })),
    refreshed.map((x) => U.row({ title: E(x.store), sub: `草稿補進 ${Number(x.added)} 筆，共 ${Number(x.feeN)} 筆費用`, right: amt(x.total), chevron: true, act: 'go', attrs: GO({ id: x.id }) })),
    merged.map((x) => U.row({ title: E(x.store), sub: `同一家店有重複的草稿，已併成一張（搬進 ${Number(x.moved)} 筆費用）`, right: amt(x.total), chevron: true, act: 'go', attrs: GO({ id: x.into }) })),
    skipped.map((x) => U.row({ title: E(x.store), sub: x.reason === 'locked' ? '這個月的對帳單已經確認了，新簽回的費用會放到下個月' : '這次沒有收' }))
  ).join('');
  return U.card(U.cardHead(`${E(m)}對帳單已處理`, `新開 ${created.length}・補進 ${refreshed.length}${merged.length ? `・合併 ${merged.length}` : ''}${skipped.length ? `・沒收 ${skipped.length}` : ''}`) + rows);
}
/** data：engStmtList 的 data；st：{ month, filter, result }。v.today 用來決定下個月鈕能不能按 */
export function stmtsPage(v, data, st) {
  const sum = data.sum || {};
  const month = data.month;
  const last = prevMonthOf(v.today);
  const filter = st.filter || 'all';
  const cells = [
    { k: '草稿', v: String(Number(sum.draftN) || 0), unit: '張', act: 'st-kpi', attrs: { 'data-v': 'draft', 'aria-pressed': filter === 'draft' ? 'true' : 'false' }, s: Number(sum.draftN) ? '還沒確認' : '', warn: Number(sum.draftN) > 0 },
    { k: '已確認', v: String(Number(sum.confirmedN) || 0), unit: '張', act: 'st-kpi', attrs: { 'data-v': 'confirmed', 'aria-pressed': filter === 'confirmed' ? 'true' : 'false' }, s: Number(sum.confirmedN) ? '等加盟主付款' : '' },
    { k: '已付款', v: String(Number(sum.paidN) || 0), unit: '張', act: 'st-kpi', attrs: { 'data-v': 'paid', 'aria-pressed': filter === 'paid' ? 'true' : 'false' }, ok: Number(sum.paidN) > 0 },
    { k: '逾期', v: String(Number(sum.overdueN) || 0), unit: '張', act: 'st-kpi', attrs: { 'data-v': 'overdue', 'aria-pressed': filter === 'overdue' ? 'true' : 'false' }, s: Number(sum.overdueN) ? '超過付款期限' : '', bad: Number(sum.overdueN) > 0 }
  ];
  const foot = `${monthShort(month)}合計 ${amt(sum.total)}・還沒收到 ${amt(sum.unpaid)}`;
  const anyStmt = [sum.draftN, sum.confirmedN, sum.paidN].some((n) => Number(n) > 0);   // 這個月一張都沒有（不含作廢）就不催確認期限
  let rows;
  if (!(data.rows || []).length) {
    rows = filter === 'all'
      ? U.empty(`${E(monthShort(month))}還沒有對帳單`, `要先有「已簽回」的費用，按下面的「${genLabel(month, v.today)}」才會產生`, U.btn(genLabel(month, v.today), 'st-gen', { kind: 'primary' }))
      : U.card(U.none(filter === 'void' ? '這個月沒有作廢的對帳單' : '這一類目前沒有對帳單'));
  } else rows = U.card(data.rows.map(stmtRow).join(''));
  const voidLink = Number(sum.voidN) > 0 || filter === 'void'
    ? `<div class="eng-acts">${U.link(filter === 'void' ? '回到全部' : `看已作廢的（${Number(sum.voidN)} 張）`, 'st-kpi', { 'data-v': filter === 'void' ? 'all' : 'void' })}</div>` : '';
  return [
    U.pageTitle('對帳單'),
    `<div class="eng-mnav"><button type="button" class="eng-mnav-b" data-act="st-month" data-v="${E(addMonth(month, -1))}" aria-label="上一個月">${U.icon.back}</button>`
    + `<div class="eng-mnav-t"><b>${E(monthLabel(month))}</b><span>${data.deadline && anyStmt ? `請在 ${E(dw(data.deadline))} 前確認` : ''}</span></div>`
    + `<button type="button" class="eng-mnav-b" data-act="st-month" data-v="${E(addMonth(month, 1))}" aria-label="下一個月"${month >= last ? ' disabled' : ''}>${U.icon.chevron}</button></div>`,
    st.result ? generateResult(st.result) : '',
    U.kpis(cells, foot),
    rows,
    voidLink
  ].join('') + U.footerBar('', U.btn(genLabel(month, v.today), 'st-gen', { kind: 'primary' }));
}
/** 產生按鈕的字：看的是上個月就寫「產生上月對帳單」 */
export const genLabel = (month, today) => (month === prevMonthOf(today) ? '產生上月對帳單' : `產生${monthShort(month)}對帳單`);

/* ───────────────────────── F5 對帳單詳情 ───────────────────────── */

/**
 * 每個狀態看得到的按鈕（畫面與測試共用）：
 *  draft：確認（二次確認）、重新整理（再產生這一家這個月）、列印、作廢；confirmed：登錄付款、列印、下載 CSV、作廢；
 *  paid：列印、下載 CSV、撤回付款（沒有作廢——要先撤回付款）；void：只能列印（印出來有「已作廢」字樣）。
 */
export function actionsOfStmt(state) {
  const out = { primary: [], secondary: [], links: [], hint: '' };
  if (state === 'draft') {
    out.primary.push({ act: 'st-confirm', text: '確認這張對帳單' });
    out.secondary.push({ act: 'st-refresh', text: '重新整理（把新簽回的費用補進來）' }, { act: 'st-print', text: '列印／存 PDF' });
    out.links.push({ act: 'st-void', text: '作廢這張對帳單' });
  } else if (state === 'confirmed') {
    out.primary.push({ act: 'st-pay', text: '登錄付款' });
    out.secondary.push({ act: 'st-print', text: '列印／存 PDF' }, { act: 'st-csv', text: '下載 CSV' });
    out.links.push({ act: 'st-void', text: '作廢這張對帳單' });
  } else if (state === 'paid') {
    out.secondary.push({ act: 'st-print', text: '列印／存 PDF' }, { act: 'st-csv', text: '下載 CSV' });
    out.links.push({ act: 'st-unpay', text: '撤回付款' });
    out.hint = '已登錄付款。如果要作廢，請先撤回付款。';
  } else if (state === 'void') {
    out.secondary.push({ act: 'st-print', text: '列印／存 PDF' });
  }
  return out;
}

/** 對帳單的時間與狀態（產生、確認、付款） */
export function stmtSteps(v, s) {
  const made = taipeiDate(s.createdAt);
  const late = s.state === 'draft' && s.deadline && v.today > s.deadline;
  const list = [{ text: '產生', state: 'done', date: made ? dw(made) : '', sub: s.genBy === 'auto' ? '系統每月自動產生' : `工程部按「${genLabel(s.month, v.today)}」` }];
  if (s.state === 'draft') list.push({ text: '確認', state: 'now', date: s.deadline ? `請在 ${C.d(s.deadline)} 前` : '', sub: late ? '已經過了確認期限' : '確認後金額就鎖定，才能列印給加盟主', bad: !!late });
  else if (s.confirmedOn) list.push({ text: '確認', state: 'done', date: dw(s.confirmedOn), sub: s.confirmedBy ? E(s.confirmedBy) : '' });
  else list.push({ text: '確認', state: 'todo', date: '', sub: '' });
  if (s.state === 'paid') list.push({ text: '付款', state: 'done', date: dw(s.paidOn), sub: s.payNote ? E(s.payNote) : '' });
  else if (s.state === 'confirmed') {
    const od = Number(s.overdueDays) > 0;
    list.push({ text: '付款', state: 'now', date: s.dueOn ? `期限 ${C.d(s.dueOn)}` : '', sub: od ? `逾期 ${Number(s.overdueDays)} 天` : '等加盟主付款，付了再按「登錄付款」', bad: od });
  } else list.push({ text: '付款', state: 'todo', date: '', sub: '' });
  return list;
}

/** 確認失敗（not_signed）：列出是哪幾筆費用沒有簽回。hits：[{id,title}] */
export function notSignedBlock(hits) {
  const list = Array.isArray(hits) ? hits : [];
  return U.card(U.cardHead('這幾筆費用沒有簽回的報價單，不能確認') + list.map((h) => U.row({ title: E(h.title), chevron: !!h.id, act: h.id ? 'go' : '', attrs: h.id ? GO({ id: h.id, _view: 'fees' }) : '' })).join('')
    + `<div class="eng-pad"><p class="eng-meta">請先到費用頁補上簽回的報價單，或作廢那筆費用，再回來按「重新整理」與「確認」。</p></div>`);
}

/** 確認失敗（site_changed）：列出是哪幾筆費用現在歸到別家店（專案改了對應門市）。hits：[{id,title,store}] */
export function siteChangedBlock(hits) {
  const list = Array.isArray(hits) ? hits : [];
  return U.card(U.cardHead('這幾筆費用現在不屬於這家店，不能確認') + list.map((h) => U.row({ title: E(h.title), sub: h.store ? `現在歸到：${E(h.store)}` : '', chevron: !!h.id, act: h.id ? 'go' : '', attrs: h.id ? GO({ id: h.id, _view: 'fees' }) : '' })).join('')
    + `<div class="eng-pad"><p class="eng-meta">請先作廢這張對帳單，再回到對帳單清單按產生對帳單的那顆鈕，費用會重新列到正確的店。</p></div>`);
}

/** d：engStmtGet 的 data（{ id, ver, stmt }）；st：{ err }（上一個動作失敗的資訊：code＋hits，例如 not_signed、site_changed） */
export function stmtDetailPage(v, d, st) {
  const s = d.stmt || {};
  const acts = actionsOfStmt(s.state);
  const prev = s.replaces ? U.row({ title: '取代了上一版', sub: '上一版已經作廢', chevron: true, act: 'go', attrs: GO({ id: s.replaces }) }) : '';
  const next = s.replacedBy ? U.row({ title: '已經被新的一版取代', sub: '點開看新的一版', chevron: true, act: 'go', attrs: GO({ id: s.replacedBy }) }) : '';
  const btn = (a, kind) => U.btn(E(a.text), a.act, { kind, block: true });
  const primary = acts.primary.map((a) => btn(a, 'primary')).join('');
  const second = acts.secondary.map((a) => btn(a, 'secondary')).join('');
  const links = acts.links.map((a) => U.link(E(a.text), a.act)).join('');
  return [
    U.backRow('全部對帳單', GO({ month: s.month })),
    U.headline(`${E(monthLabel(s.month))}對帳單`, [`第 ${Number(s.rev)} 版・${Number(s.feeN)} 筆費用`], [stmtTag(s)], E(s.store)),
    s.state === 'void' ? U.card(`<div class="eng-pad"><p class="eng-pre">作廢原因：${E(s.voidReason)}</p></div>`) : '',
    st && st.err && st.err.hits ? (st.err.code === 'site_changed' ? siteChangedBlock : notSignedBlock)(st.err.hits) : '',
    U.card(U.cardHead('時間與狀態') + U.steps(stmtSteps(v, s)) + prev + next),
    primary || second ? `<div class="eng-stack">${primary}${second}</div>` : '',
    acts.hint ? U.hint(E(acts.hint)) : '',
    U.card(`<div class="eng-print-wrap">${statementHtml(s)}</div>`),
    links ? `<div class="eng-acts eng-tail">${links}</div>` : ''
  ].join('');
}

/* ───────────────────────── F6 單價表 ───────────────────────── */

export function priceRow(it) {
  const now = it.price == null ? U.muted('還沒生效') : amt(it.price);
  const next = it.next ? `${E(C.d(it.next.effFrom))} 起 ${amt(it.next.price)}` : '';
  const sub = [`單位：${E(it.unit)}`, it.cat ? E(it.cat) : ''].filter(Boolean).join('・');
  return U.row({
    title: E(it.name) + (it.active ? '' : ` ${U.tag('已全部作廢', 'mute')}`), sub, right: now, rightSub: it.price == null && it.effFrom ? '' : (it.effFrom ? `${E(C.d(it.effFrom))} 起` : ''),
    below: next ? `<span class="eng-diff">${next}</span>` : '', chevron: true, act: 'go', attrs: GO({ id: it.itemId })
  });
}
/** 單價表在本機依「找品項」與分類篩（整份單價表本來就一次讀回來） */
export function filterItems(items, st) {
  const k = String((st && st.q) || '').trim().toLowerCase();
  const cat = (st && st.cat) || '';
  return (items || []).filter((it) => (!cat || it.cat === cat) && (!k || String(it.name || '').toLowerCase().includes(k) || String(it.cat || '').toLowerCase().includes(k)));
}
export function priceList(items, st) {
  const k = String((st && st.q) || '').trim();
  if (!(items || []).length) {
    if (k || (st && st.cat)) return U.card(U.none(k ? `沒有符合「${E(k)}」的品項` : '這個分類裡沒有品項'));
    return U.empty('單價表還是空的', '先把常用項目（例如冷氣清洗、水電工資）加進來，開費用的時候就能直接挑', U.btn('新增品項', 'pr-new', { kind: 'primary' }));
  }
  return U.card(items.map(priceRow).join(''));
}
/** data：engPriceList 的 data；st：{ q, cat } */
export function pricesPage(v, data, st) {
  const cats = data.cats || [];
  // 整份單價表是空的：沒有東西可找可篩，只留空白說明（含新增鈕一顆）
  if (!(data.items || []).length) return U.pageTitle('單價表', U.link('付款期限設定', 'fee-settings')) + `<div class="eng-pl">${priceList([], {})}</div>`;
  return [
    U.pageTitle('單價表', U.link('付款期限設定', 'fee-settings')),
    U.searchBox('找品項或分類', 'pr-q', st.q || ''),
    cats.length ? U.pills([{ v: '', text: '全部' }].concat(cats.map((c) => ({ v: c, text: E(c) }))), st.cat || '', 'pr-cat') : '',
    `<div class="eng-pl">${priceList(filterItems(data.items, st), st)}</div>`
  ].join('') + U.footerBar('', U.btn(`${U.icon.plus}<span>新增品項</span>`, 'pr-new', { kind: 'primary' }));
}

/** 一個價格版本那一列。active 的有「作廢這個價格」；作廢的寫原因 */
export function versionRow(h) {
  const void_ = h.state === 'void';
  return U.row({
    title: `${E(dw(h.effFrom))} 起`, sub: [h.note ? E(h.note) : '', h.by ? E(h.by) : '', void_ ? `已作廢：${E(h.voidReason)}` : ''].filter(Boolean).join('・'),
    right: void_ ? `<s>${amt(h.price)}</s>` : amt(h.price), below: void_ ? '' : U.link('作廢這個價格', 'pr-void', { 'data-id': h.id, 'data-ver': h.ver })
  });
}
/** d：{ item, at }（getItem 的結果） */
export function priceItemPage(v, d) {
  const it = d.item;
  const now = it.price == null ? '目前還沒有生效的單價' : `目前單價 ${amt(it.price)} ／ ${E(it.unit)}（${E(dw(it.effFrom))} 起）`;
  const recent = (it.recent || []).length
    ? it.recent.map((r) => U.row({ title: E(dw(r.feeOn)), sub: '實際開立的單價', right: amt(r.price) })).join('')
    : U.none('還沒有成交紀錄。開費用、加盟主簽回後，會出現在這裡');
  return [
    U.backRow('單價表', GO({})),
    U.headline(E(it.name), [now, [`單位：${E(it.unit)}`, it.cat ? E(it.cat) : ''].filter(Boolean).join('・')], it.active ? [] : [U.tag('已全部作廢', 'mute')]),
    it.next ? U.note(`${E(dw(it.next.effFrom))} 起改成 ${amt(it.next.price)}`, '') : '',
    it.active ? U.acts(U.btn('調價', 'pr-set', { kind: 'primary' }), U.btn('改名稱或單位', 'pr-edit', { kind: 'secondary' })) : '',
    U.card(U.cardHead('歷次單價', `${(it.history || []).length} 筆`) + (it.history || []).map(versionRow).join('')),
    U.card(U.cardHead('最近 3 次實際成交價') + recent),
    U.hint('調價只影響之後開的費用，已經開立的費用不會跟著變。')
  ].join('');
}

export { stmtStateName };
