/**
 * modules/pnl/views/month.js — 本月損益（2026-12-04）：一頁由上往下填完一個單位的一個月。
 *   格子裡打數字，離開格子就存；清空＝作廢那一筆、打 0＝這個月是 0。存失敗時數字留在格子裡，可以再試。
 *   點項目名稱打開明細：第二筆、備註、分幾個月算、附件、作廢；自己加的項目也在這裡改名、停用、移除。
 *   只能看的人：只有收入、支出、淨利與各大項合計。排版與「還缺」的規則在 month-lib.js（純函式）。
 */
'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import { call, errText, newClientId } from '../lib/api.js';
import { getSettings, storeOptions, settle, sel, canWrite, isAdmin } from '../state.js';
import { currentMonth } from '../bridge.js';
import { monthPickerHtml, bindMonthPickers, loadingHtml, noticeHtml, errorHtml, downloadEntriesCsv } from './common.js';
import { fmtInt, prefillEntry, prefillBlocked, payrollFedHint, addResultToast, validateAdd, splitHint, attachFileId, attachKind, base64ToObjectUrl, prepareUpload } from './entry-lib.js';
import { buildSheet, itemActions, netCard, prefillLabel, prefillSplitNote, finalizeLists, openingBlocks, staleCarries, estimateApplied, parseAmount, cellText, monthText, nextMonth, showName, sourceName, entryNote, supersededText } from './month-lib.js';

const STYLE = `
.pm{container-type:inline-size;font-size:calc(16px*var(--fz));line-height:1.55;--pm-hair:var(--hairline,var(--line))}
.pm *{box-sizing:border-box}
.pm-pick{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px}
.pm-pick select{font:inherit;font-weight:600;font-size:calc(17px*var(--fz));color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:10px;min-height:44px;padding:0 12px;width:auto;max-width:100%}
.pm-pick .st{color:var(--muted)}
.pm-sum{display:grid;grid-template-columns:1fr 1fr 1.3fr 1fr;background:var(--card);border-radius:14px;margin-bottom:18px}
.pm-sum.three{grid-template-columns:1fr 1fr 1.3fr}
.pm-sum>div{padding:16px 20px;border-left:1px solid var(--pm-hair);min-width:0}.pm-sum>div:first-child{border-left:0}
.pm-sum span{display:block;color:var(--muted);font-size:calc(15px*var(--fz))}.pm-sum b{display:block;font-size:calc(30px*var(--fz-tbl));line-height:1.2;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.pm-sum small{display:block;font-size:calc(14px*var(--fz));color:var(--muted)}.pm-sum .neg b{color:var(--danger)}.pm-sum .todo b{color:var(--warn)}
.pm-link{font:inherit;font-size:calc(15px*var(--fz));color:var(--brand);background:none;border:0;padding:0;min-height:44px;cursor:pointer;text-align:left}
.pm-cols{display:grid;grid-template-columns:minmax(0,1fr) 250px;gap:20px;align-items:start}
.pm-rail{position:sticky;top:16px;display:grid;gap:14px}
.pm-box{background:var(--card);border-radius:14px;padding:16px 18px}.pm-box h4{margin:0 0 6px;font-size:calc(16px*var(--fz))}
.pm-box .pm-link{display:flex;align-items:center;width:100%;font-size:calc(16px*var(--fz));border-top:1px solid var(--pm-hair)}.pm-box p{margin:8px 0 0;font-size:calc(14px*var(--fz));color:var(--muted)}
.pm-list{max-height:50vh;overflow:auto}
.pm-legend{display:flex;flex-wrap:wrap;gap:6px 20px;align-items:center;margin:0 0 12px;color:var(--muted);font-size:calc(15px*var(--fz))}
.pm-legend i{font-style:normal;display:inline-block;border:1px solid var(--line);background:var(--card);border-radius:7px;padding:1px 10px;margin-right:6px;color:var(--ink)}
.pm-auto{display:inline-block;font-size:calc(13px*var(--fz));font-weight:600;line-height:1.5;color:var(--ok);background:var(--ok-light);border-radius:6px;padding:1px 7px;margin-right:6px}
.pm-grp{background:var(--card);border-radius:14px;margin-bottom:16px;overflow:hidden}
.pm-gh{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:15px 20px 11px;border-bottom:1px solid var(--line)}
.pm-gh h3{margin:0;font-size:calc(19px*var(--fz))}.pm-gh b{font-size:calc(19px*var(--fz));font-variant-numeric:tabular-nums}.pm-gh small{font-weight:400;font-size:calc(14px*var(--fz));color:var(--muted);margin-right:10px}
.pm-grp.flat .pm-gh{border-bottom:0;padding-bottom:15px}
.pm-sh{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:44px;padding:6px 20px;background:var(--bg);border-top:1px solid var(--pm-hair);font-weight:600;font-size:calc(15px*var(--fz))}
.pm-gh+.pm-sh{border-top:0}.pm-sh span:last-child{font-variant-numeric:tabular-nums}
.pm-r{display:grid;grid-template-columns:minmax(0,1fr) auto 150px;gap:4px 12px;align-items:center;padding:7px 20px;min-height:58px;border-top:1px solid var(--pm-hair);scroll-margin-top:80px}
@media (max-width:860px){.pm-r{scroll-margin-top:8px}}
.pm-gh+.pm-r,.pm-sh+.pm-r{border-top:0}
.pm-r .nm{min-width:0;overflow-wrap:anywhere}.pm-r .nm small,.pm-r .msg{display:block;color:var(--muted);font-size:calc(14px*var(--fz));line-height:1.4}.pm-r .msg{grid-column:1/-1;text-align:right}.pm-r .msg.bad{color:var(--danger)}
.pm-nm{font:inherit;color:inherit;background:none;border:0;padding:0;min-height:44px;text-align:left;cursor:pointer;overflow-wrap:anywhere}.pm-nm:hover{color:var(--brand)}
.pm-r.au{min-height:46px;padding-top:1px;padding-bottom:1px}
.pm-r .v,.pm-r .in{grid-column:3}.pm-r .v{text-align:right;font-variant-numeric:tabular-nums;font-size:calc(17px*var(--fz));padding-right:13px}
.pm-r button.v{font:inherit;font-size:calc(17px*var(--fz));color:var(--ink);background:none;border:1px solid transparent;border-radius:10px;min-height:44px;cursor:pointer}.pm-r button.v:hover{border-color:var(--line)}.pm-r button.v small{display:block;font-size:calc(13px*var(--fz));color:var(--muted)}
.pm .in{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:10px;min-height:44px;padding:0 12px;width:100%;text-align:right;font-variant-numeric:tabular-nums;font-size:calc(17px*var(--fz))}
.pm .in::placeholder{color:#707075;opacity:1;font-size:calc(15px*var(--fz))}.pm-r.miss{background:#fffaf2}.pm-r.miss .in{border:1.5px solid #e0a24a}.pm-r.miss .in::placeholder{color:#8a5a12}
.pm-r .in.bad{border:1.5px solid var(--danger)}
.pm .in:focus-visible,.pm button:focus-visible,.pm select:focus-visible,.pm a:focus-visible{outline:3px solid #7ab4f0;outline-offset:1px}
.pm .btn{min-height:44px;white-space:nowrap;border-radius:10px}.pm .btn.wide{width:100%}.pm .btn.soft{background:var(--card);border:1px solid var(--line);color:var(--brand)}.pm .btn.soft:hover{background:var(--bg)}.pm .btn.red{color:var(--danger)}
.pm-split{display:block;font-size:calc(13px*var(--fz));font-weight:400;line-height:1.3}
.pm-prev{color:var(--muted);font-size:calc(15px*var(--fz));white-space:nowrap;font-variant-numeric:tabular-nums}
.pm-last{display:flex;align-items:center;gap:8px}.pm-last .in{width:110px;grid-column:auto}
.pm-more{display:flex;flex-wrap:wrap;gap:0 24px;align-items:center;padding:4px 20px;border-top:1px solid var(--pm-hair)}
.pm-res{display:flex;justify-content:space-between;gap:12px;padding:12px 20px;border-top:1px solid var(--pm-hair);font-variant-numeric:tabular-nums}.pm-res.t{font-weight:700;font-size:calc(20px*var(--fz))}.pm-res:first-child{border-top:0}
.pm-note{margin:0;padding:10px 20px;border-top:1px solid var(--pm-hair);color:var(--muted);font-size:calc(14px*var(--fz))}
.pm-panel{padding:16px 20px;background:var(--bg);border-top:1px solid var(--pm-hair)}
.pm-panel h4{margin:0 0 4px;font-size:calc(17px*var(--fz))}.pm-panel .e{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;align-items:center;border-top:1px solid var(--line);padding:10px 0}.pm-panel .e small{display:block;color:var(--muted);font-size:calc(14px*var(--fz))}.pm-panel .e .b{display:flex;gap:8px;flex-wrap:wrap}.pm-panel .e .pic{grid-column:1/-1}.pm-panel img{max-width:100%;max-height:360px}
.pm-panel label{display:block;margin-top:10px;font-size:calc(15px*var(--fz));color:var(--muted)}.pm-panel .in{color:var(--ink);text-align:left;margin-top:4px;font-size:calc(16px*var(--fz))}.pm-panel .in[type=file]{padding-top:9px;height:auto}
.pm-panel .two{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}.pm-acts{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}.pm-err{color:var(--danger);font-size:calc(15px*var(--fz));margin:8px 0 0}.pm-err:empty{display:none}
.pm-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
.pm-live{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@container (max-width:860px){.pm-cols{grid-template-columns:minmax(0,1fr)}.pm-rail{position:static}}
@container (max-width:620px){
.pm-pick select{flex:1 1 130px;min-width:0}.pm-pick .st{flex:1 0 100%;padding:0 4px}
.pm-sum,.pm-sum.three{grid-template-columns:1fr 1fr}.pm-sum>div{padding:12px 14px}.pm-sum b{font-size:calc(25px*var(--fz-tbl))}.pm-sum>div:nth-child(3){border-left:0}.pm-sum>div:nth-child(n+3){border-top:1px solid var(--pm-hair)}.pm-sum.three>div:nth-child(3){grid-column:1/-1}
.pm-gh,.pm-sh,.pm-r,.pm-more,.pm-res,.pm-note,.pm-panel{padding-left:14px;padding-right:14px}
.pm-r{grid-template-columns:minmax(0,1fr) 126px}.pm-r .v,.pm-r>.in{grid-column:2;grid-row:1}.pm-r .nm{grid-column:1;grid-row:1}
.pm-r>.btn,.pm-r>.pm-prev,.pm-r>.pm-last{grid-column:1/-1;grid-row:2;justify-self:end}.pm-r.au{gap:0 12px;padding-top:6px;padding-bottom:8px}.pm-r.au>.pm-prev{grid-column:1;justify-self:start;font-size:calc(14px*var(--fz));white-space:normal}.pm-r.au>.v{grid-row:1/3}
.pm-panel .two{grid-template-columns:1fr}.pm-legend{padding:0 4px}}
`;

const drafts = {};   // '單位|月份|科目' → {text, cid, err}：還沒存好的字（換單位、換分頁回來都還在）

export function mountMonth(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true, seq = 0, rendering = false;
  let settings = null, accounts = [], data = null, sheet = null;
  let writer = false, admin = false, editable = false;
  let slot = null;              // 目前打開的一塊（明細面板或新增表單）：{anchor, el, kind, id}
  let queue = Promise.resolve(), waiting = 0, reloadTimer = 0;
  let savedId = '', dataKey = '';
  let pressing = false, wantRender = false;   // 手指或滑鼠按著時先不重畫，不然按下去的按鈕會被換掉、點了沒反應
  const rowOf = {};             // 剛存過的格子現在是哪一筆（重讀前再改一次時用）
  const shown = {};             // 單位|月份 → 已經顯示過的列
  const blobUrls = [], attachOf = {};

  const key = (id, store, month) => (store || sel.store) + '|' + (month || sel.month) + '|' + id;
  const q = (s) => el.querySelector(s);
  const here = (store, month) => alive && store === sel.store && month === sel.month;
  const storeName = (id) => { const s = storeOptions(settings, false).filter((x) => x.store_id === id)[0]; return s ? s.name : id; };
  const accOf = (id) => (data.accounts || accounts).filter((a) => a.acc_id === id)[0] || null;
  // 當日損益（估）卡片：getDailyPnl 回 enabled:true 才出現。views/daily.js 延後載入（不進預載清單），載不到＝沒有這張卡，原頁不受影響
  let daily = null;
  import('./daily.js').then((m) => {
    if (!alive) return;
    daily = m.createDaily(ctx, { nameOf: (id) => { const a = data && accOf(id); return a ? showName(a.name) : id; }, thisMonth: () => currentMonth() });
    if (data && dataKey === sel.store + '|' + sel.month) { daily.attach(q('[data-role="pm-daily-slot"]')); daily.load(sel.store, sel.month, false); }
  }).catch(() => { /* 沒有這張卡 */ });
  const findRow = (id) => { let r = null; sheet.groups.forEach((g) => g.sections.forEach((s) => s.rows.forEach((x) => { if (x.id === id || (x.last && x.last.id === id)) r = x; }))); return r; };

  // ---------- 畫面 ----------
  function cellHtml(id, entry, amount, name, placeholder) {
    const d = drafts[key(id)];
    const saved = entry ? cellText(amount) : '';
    return `<input class="in${d && d.err ? ' bad' : ''}" inputmode="decimal" autocomplete="off" data-cell="${esc(id)}" data-row="${esc(entry ? entry.row_id : '')}" data-saved="${esc(saved)}" aria-label="${esc(name)}" value="${esc(d ? d.text : saved)}" placeholder="${esc(placeholder)}"${editable ? '' : ' disabled'}>`;
  }

  function msgHtml(ids) {
    const bad = ids.filter((id) => drafts[key(id)] && drafts[key(id)].err)[0];
    if (bad) return `<span class="msg bad" role="alert">沒存成功：${esc(drafts[key(bad)].err)} <button type="button" class="pm-link" data-act="retry" data-acc="${esc(bad)}">再試一次</button></span>`;
    if (ids.some((id) => drafts[key(id)] && drafts[key(id)].busy)) return '<span class="msg">存檔中…</span>';
    return ids.indexOf(savedId) !== -1 ? '<span class="msg" data-role="pm-saved">已存</span>' : '';
  }

  /** 庫存兩格的「估計值」小字與標記按鈕；格子裡有還沒存好的數字時先不給按 */
  function estHtml(r) {
    const marks = editable ? (r.marks || []).filter((m) => !drafts[key(m.id)]) : [];
    return (r.estNote ? `<small data-role="pm-est-note">${esc(r.estNote)}</small>` : '') +
      marks.map((m) => `<button type="button" class="pm-link" data-act="estimate" data-acc="${esc(m.id)}" data-to="${m.to ? '1' : '0'}">${esc(m.which + (m.to ? '標成估計值' : '改成實際盤點'))}</button>`).join('');
  }

  /** 標成估計值／改成實際盤點：金額不變，只改那一筆的註記 */
  async function markEstimate(btn) {
    const id = btn.dataset.acc, to = btn.dataset.to === '1', r = findRow(id);
    const e = r && (r.id === id ? r.entry : r.last && r.last.entry);
    if (!e || btn.disabled) return;
    btn.disabled = true;
    const before = data, store = sel.store, month = sel.month;
    const done = await run('replaceEntry', { store_id: store, month, acc_id: id, row_id: e.row_id, amount: Number(e.amount), estimate: to, client_id: newClientId() });
    if (!done) { btn.disabled = false; return; }
    if (!alive || !here(store, month) || data === before) return;   // 切走了，或重讀失敗（load 已經提示）：不說成功
    if (estimateApplied(data, id, to)) ctx.ui.toast(to ? '已標成估計值' : '已改成實際盤點', 'ok');
    else ctx.ui.toast(to ? '沒有標成估計值，請重新整理再試一次' : '沒有改成實際盤點，請重新整理再試一次', 'danger');
  }

  function rowHtml(r) {
    const open = r.kind !== 'calc' && (editable || r.count > 0);
    const name = open ? `<button type="button" class="pm-nm" data-act="open" data-acc="${esc(r.id)}" aria-expanded="${slot && slot.id === r.id && slot.kind === 'panel'}">${esc(r.name)}</button>` : esc(r.name);
    let note = r.note, mid = '', val = '', auto = false;
    if (r.kind === 'inv') {
      const l = r.last;
      return `<div class="pm-r au" id="pm-${esc(r.id)}" data-role="pm-row" data-acc="${esc(r.id)}" data-kind="inv">
        <span class="nm"><button type="button" class="pm-nm" data-act="inv">${esc(r.name)}</button><small>上個月 ${esc(l.count ? cellText(l.amount) : r.lastNote)}</small>${r.pairNote ? `<small data-role="pm-pair-note">${esc(r.pairNote)}</small>` : ''}${estHtml(r)}</span>
        <span class="pm-prev"><span class="pm-auto">自動</span>${esc(r.source)}</span>
        <span class="v">${r.nowAmount === null ? `<small>${esc(r.nowNote)}</small>` : esc(cellText(r.nowAmount))}</span></div>`;
    }
    if (r.kind === 'stock') {
      const l = r.last;
      mid = l.count && (!l.entry || !editable || l.amount) && !(drafts[key(l.id)])
        ? `<button type="button" class="pm-nm pm-prev" data-act="open" data-acc="${esc(r.id)}">上個月 ${esc(cellText(l.amount))}</button>`
        : `<span class="pm-last"><span class="pm-prev">上個月</span>${cellHtml(l.id, l.entry, l.amount, r.name + '，上個月', '')}</span>`;
      val = cellHtml(r.id, r.entry, r.amount, r.name + '，這個月', r.miss ? '還沒填' : '這個月');
    } else if (r.kind === 'input') {
      const s = r.suggest, p = r.prefill;
      if (s && editable) { mid = `<button type="button" class="btn soft" data-act="use" data-acc="${esc(r.id)}">使用 ${esc(cellText(s.amount))}</button>`; note = storeName(s.from) + '已經填了這筆'; }
      else if (p && editable) mid = `<button type="button" class="btn soft" data-act="use" data-acc="${esc(r.id)}"><span>${esc(prefillLabel(p, sel.month))}${prefillSplitNote(p) ? `<small class="pm-split">${esc(prefillSplitNote(p))}</small>` : ''}</span></button>`;
      if (r.estimated) note = (note ? note + '，' : '') + '先估 ' + fmtInt(r.value) + '，填了就換掉';
      val = cellHtml(r.id, r.entry, r.amount, r.name, r.miss ? '還沒填' : '沒有就不用填');
    } else if (r.kind === 'multi') {
      val = `<button type="button" class="v" data-act="open" data-acc="${esc(r.id)}">${esc(fmtInt(r.value))}<small>${r.count} 筆</small></button>`;
    } else {
      auto = true;
      const wait = r.kind === 'wait' && !r.value;
      mid = `<span class="pm-prev"><span class="pm-auto">自動</span>${esc(r.source)}${r.kind === 'wait' && r.value ? '（先估）' : ''}</span>`;
      val = `<span class="v">${wait ? '<small>還沒帶入</small>' : esc(fmtInt(r.value))}</span>`;
    }
    return `<div class="pm-r${r.miss && editable ? ' miss' : ''}${auto ? ' au' : ''}" id="pm-${esc(r.id)}" data-role="pm-row" data-acc="${esc(r.id)}" data-kind="${r.kind}">
      <span class="nm">${name}${note ? `<small>${esc(note)}</small>` : ''}${r.pairNote ? `<small data-role="pm-pair-note">${esc(r.pairNote)}</small>` : ''}${estHtml(r)}</span>${mid}${val}${msgHtml(r.ids)}</div>`;
  }

  const addBtn = (g, s) => `<button type="button" class="pm-link" data-act="add-item" data-group="${esc(g.key)}" data-sub="${esc(s.key)}">＋新增項目</button>`;

  function groupHtml(g) {
    const small = g.stock ? '這個月用掉（兩格都填才算）' : (g.pct === null ? '' : '占收入 ' + g.pct + '%') + (g.estimated ? (g.pct === null ? '' : '，') + '含估算' : '');
    const head = `<div class="pm-gh"><h3>${esc(g.title)}</h3><b>${small ? `<small>${esc(small)}</small>` : ''}${esc(fmtInt(g.sum))}</b></div>`;
    if (!writer) return `<section class="pm-grp flat" data-role="pm-group" data-group="${esc(g.key)}">${head}</section>`;
    const newSub = editable ? `<button type="button" class="pm-link" data-act="add-sub" data-group="${esc(g.key)}">＋新增分組</button>` : '';
    let h = '';
    g.sections.forEach((s, i) => {
      const last = i === g.sections.length - 1;
      if (s.key) h += `<div class="pm-sh" data-role="pm-sub" data-sub="${esc(s.key)}">${s.custom && editable ? `<button type="button" class="pm-nm" data-act="open-sub" data-acc="${esc(s.key)}">${esc(s.name)}</button>` : `<span>${esc(s.name)}</span>`}<span>${esc(fmtInt(s.sum))}</span></div>`;
      h += s.rows.map(rowHtml).join('');
      if (editable) h += `<div class="pm-more" data-add="${esc(g.key + '|' + s.key)}">${addBtn(g, s)}${last ? newSub : ''}</div>`;
      if (last) return;
    });
    if (g.key === '人事' && data.payroll_link && data.payroll_link.message) h += `<p class="pm-note" data-role="pnl-payroll-link">${esc(data.payroll_link.message)}</p>`;
    return `<section class="pm-grp" data-role="pm-group" data-group="${esc(g.key)}">${head}${h}</section>`;
  }

  function bodyHtml() {
    const miss = sheet.missing, locked = data.status === '定稿';
    const card = netCard(sheet, fmtInt);
    let h = `<div class="pm-sum${writer ? '' : ' three'}" data-role="pm-sum">
      <div data-k="income"><span>收入</span><b>${esc(fmtInt(sheet.income))}</b></div>
      <div data-k="expense"><span>支出</span><b>${esc(fmtInt(sheet.expense))}</b>${!sheet.own && sheet.income > 0 ? `<small>占收入 ${Math.round(sheet.expense / sheet.income * 100)}%</small>` : ''}</div>
      <div data-k="net"${card.neg ? ' class="neg"' : ''}><span>${esc(card.title)}</span><b>${esc(card.big)}</b><small>${esc(card.small)}</small></div>
      ${writer ? `<div data-k="missing"${miss.length ? ' class="todo"' : ''}><span>還缺</span><b>${miss.length} 項</b>${miss.length && editable ? `<button type="button" class="pm-link" data-act="jump" data-acc="${esc(miss[0].id)}">從第一項開始填</button>` : ''}</div>` : ''}</div><div data-role="pm-daily-slot"></div>`;
    const lines = `<div class="pm-grp" data-role="pm-result">${sheet.lines.map((l) => `<div class="pm-res${l[2] ? ' t' : ''}"><span>${esc(l[0])}</span><span>${esc(fmtInt(l[1]))}</span></div>`).join('')}</div>`;
    const groups = sheet.groups.filter((g) => writer || g.sum).map(groupHtml).join('');
    if (!writer) return h + groups + lines;
    h += `<div class="pm-cols"><div><p class="pm-legend"><span><i>1,000</i>有框的自己填</span><span><span class="pm-auto">自動</span>系統帶入，不用填</span></p>${groups}${lines}</div><aside class="pm-rail">`;
    if (miss.length && editable) h += `<div class="pm-box" data-role="pm-missing"><h4>還缺 ${miss.length} 項</h4><div class="pm-list">${miss.map((m) => `<button type="button" class="pm-link" data-act="jump" data-acc="${esc(m.id)}">${esc(m.name)}</button>`).join('')}</div></div>`;
    if (admin && data.status !== '無') {
      h += locked ? '<div class="pm-box"><button type="button" class="btn soft wide" data-act="unlock">解除定稿</button></div>'
        : '<div class="pm-box"><button type="button" class="btn btn-primary wide" data-act="finalize">定稿</button><p>填完再按。定稿後數字鎖住，管理者可以解開。</p></div>';
    }
    return h + `<div class="pm-box"><h4>其他</h4><button type="button" class="pm-link" data-act="import">匯入檔案</button><button type="button" class="pm-link" data-act="download">下載明細</button></div></aside></div>`;
  }

  /** 整頁重畫；正在打的字、游標、打開的面板都留著 */
  function render() {
    const b = q('[data-role="pm-body"]');
    if (!b || !data || dataKey !== sel.store + '|' + sel.month) return;
    if (pressing) { wantRender = true; return; }
    wantRender = false;
    const k = sel.store + '|' + sel.month;
    shown[k] = shown[k] || new Set();
    sheet = buildSheet({ data, accounts, month: sel.month, thisMonth: currentMonth(), shown: shown[k] });
    sheet.groups.forEach((g) => g.sections.forEach((s) => s.rows.forEach((r) => { shown[k].add(r.id); if (r.acc) shown[k].add(r.acc); })));
    editable = writer && data.status !== '定稿';
    q('[data-role="pnl-month-status"]').textContent = data.status === '定稿' ? '已定稿' : data.status === '無' ? '還沒開始填' : '填寫中，尚未定稿';

    const act = document.activeElement, inside = act && b.contains(act);
    const keep = inside && act.dataset.cell ? { cell: act.dataset.cell, value: act.value, from: act.selectionStart, to: act.selectionEnd } : null;
    const inSlot = slot && slot.el.contains(act) ? act : null;
    const sameAct = inside && !keep && !inSlot && act.dataset.act ? `[data-act="${act.dataset.act}"]${act.dataset.acc ? `[data-acc="${act.dataset.acc}"]` : ''}` : '';
    rendering = true;
    if (slot) slot.el.remove();
    b.innerHTML = bodyHtml();
    if (daily) daily.attach(b.querySelector('[data-role="pm-daily-slot"]'));
    if (slot) {
      if (!b.querySelector(slot.anchor)) moveRevPanel(b);
      const a = b.querySelector(slot.anchor);
      if (a && editable | slot.kind === 'panel') { a.after(slot.el); if (slot.fill) slot.fill(); } else slot = null;
    }
    if (keep) {
      const c = b.querySelector(`[data-cell="${keep.cell}"]`);
      if (c) { c.value = keep.value; c.focus({ preventScroll: true }); try { c.setSelectionRange(keep.from, keep.to); } catch (e) { /* ignore */ } }
    } else if (inSlot && slot) inSlot.focus({ preventScroll: true });
    else if (sameAct) { const x = b.querySelector(sameAct); if (x) x.focus({ preventScroll: true }); }
    rendering = false;
  }

  // 營業額面板打開時，畫面在「A001 一列」和「收款別八列」之間換了（例：作廢了系統帶入那筆）：面板移到還在的那一列，不要整個不見
  function moveRevPanel(b) {
    if (slot.kind !== 'panel' || !/^A001(-|$)/.test(slot.id)) return;
    const id = ['A001', 'A001-cash'].filter((x) => b.querySelector('#pm-' + x))[0];
    if (!id) return;
    Object.assign(slot, { id, anchor: '#pm-' + id, from: `#pm-${id} [data-act="open"]` });
    const h = slot.el.querySelector('h4'), r = findRow(id);
    if (h && r) h.textContent = panelTitle(r);
  }
  const panelTitle = (r) => (r.acc ? '系統帶入的營業額（合計）' : r.name);

  const renderSoon = () => setTimeout(() => { if (alive) render(); }, 0);   // 等游標移到下一格再重畫

  async function load(opts) {
    const mine = ++seq, store = sel.store, month = sel.month;
    if (!(opts && opts.keep)) { closeSlot(); savedId = ''; q('[data-role="pm-body"]').innerHTML = loadingHtml(); q('[data-role="pnl-month-status"]').textContent = ''; }
    const r = await call(ctx, 'getMonth', { store_id: store, month });
    if (!alive || mine !== seq) return;
    if (!r.ok || !r.data || !r.data.result) {
      if (opts && opts.keep && dataKey === store + '|' + month) { ctx.ui.toast('合計還沒更新：' + errText(r), 'warn'); render(); }
      else q('[data-role="pm-body"]').innerHTML = errorHtml(esc, errText(r));
      return;
    }
    data = r.data;
    dataKey = store + '|' + month;
    Object.keys(rowOf).forEach((k) => { delete rowOf[k]; });
    render();
    if (daily) daily.load(store, month, !!(opts && opts.keep));   // getMonth 先畫完，這張卡才另外讀
  }

  // ---------- 格子：離開就存 ----------
  function commit(input) {
    const id = input.dataset.cell, k = key(id), text = input.value.trim();
    const d = drafts[k];
    if (!d && text === input.dataset.saved) return;
    if (d && !d.err && d.text === text) return;                       // 同一個數字已經在存
    if (text === input.dataset.saved && d && d.err) { delete drafts[k]; renderSoon(); return; }   // 改回原本的數字
    drafts[k] = { text, cid: newClientId(), store: sel.store, month: sel.month, id, row: input.dataset.row };
    enqueue(k);
  }

  /** 有東西還沒存好或合計還沒更新 */
  function busy() {
    const root = q('[data-role="pm-root"]');
    if (root) root.setAttribute('aria-busy', String(waiting > 0 || reloadTimer !== 0));
  }

  function enqueue(k) {
    waiting++;
    clearTimeout(reloadTimer); reloadTimer = 0;
    seq++;                                                             // 還在路上的舊資料不要蓋回來
    const d = drafts[k];
    d.err = ''; d.busy = true;
    queue = queue.then(() => saveOne(k, d)).catch(() => { d.busy = false; d.err = '請再試一次'; }).then(() => {
      waiting--;
      if (!alive) return;
      render();
      if (!waiting) reloadTimer = setTimeout(async () => { reloadTimer = 0; await load({ keep: true }); busy(); }, 900);   // 停一下才重算合計，連著打不會一格重讀一次
    });
    busy();
    renderSoon();
  }

  async function saveOne(k, d) {
    if (drafts[k] !== d) return;                                       // 又改了，存新的那個就好
    const v = parseAmount(d.text), row = rowOf[k] !== undefined ? rowOf[k] : d.row;
    const base = { store_id: d.store, month: d.month, acc_id: d.id };
    let r;
    if (v.error) r = { ok: false, error: 'BAD_INPUT', message: v.error };
    else if (v.empty && !row) r = { ok: true, data: {} };
    else if (v.empty) r = await call(ctx, 'voidEntry', { row_id: row, reason: '清空格子', client_id: d.cid });
    else if (row) r = await call(ctx, 'replaceEntry', Object.assign({ row_id: row, amount: v.amount, client_id: d.cid }, base));
    else r = await call(ctx, 'addEntry', { entry: Object.assign({ amount: v.amount, split_months: 1, note: '', attach_url: '', only_if_empty: true }, base), client_id: d.cid });
    d.busy = false;
    if (!r.ok) {
      if (r.error !== 'BUSY') d.cid = newClientId();
      if (r.error === 'CONFLICT' || r.error === 'NOT_FOUND') { if (drafts[k] === d) delete drafts[k]; if (alive) ctx.ui.toast('這一格剛被別人改過，已換成最新的數字，請再看一次', 'warn'); return; }
      d.err = errText(r);
      return;
    }
    if (r.data && r.data.skipped) { if (drafts[k] === d) delete drafts[k]; if (alive) ctx.ui.toast('這一格剛有人填過，已換成最新的數字；要改請再輸入一次', 'warn'); return; }
    const newRow = v.empty ? '' : (r.data && r.data.row_id) || '';
    rowOf[k] = newRow;
    if (dataKey === d.store + '|' + d.month) {                          // 合計等重讀；格子先照剛存的顯示
      const old = data.entries.filter((e) => e.row_id === row)[0] || {};
      data.entries = data.entries.filter((e) => e.row_id !== row);
      if (newRow) data.entries.push(Object.assign({}, old, { row_id: newRow, acc_id: d.id, amount: v.amount, split_months: old.split_months || 1, source: '手動', void: false }));
    }
    if (drafts[k] !== d) return;
    delete drafts[k];
    savedId = d.id;
    const live = q('[data-role="pm-live"]');
    if (live) live.textContent = '已存';
  }

  async function useValue(btn) {
    const id = btn.dataset.acc, s = (data.suggest || {})[id], p = (data.prefill || {})[id];
    if (btn.disabled || (!s && !p)) return;
    btn.disabled = true;
    const store = sel.store, month = sel.month;
    const r = await call(ctx, 'addEntry', { entry: s
      ? { store_id: store, month, acc_id: id, amount: s.amount, split_months: 1, note: '照' + storeName(s.from) + '填的', attach_url: '', only_if_empty: true }
      : prefillEntry(store, month, id, p) });
    if (!alive) return;
    if (!r.ok) { btn.disabled = false; ctx.ui.toast(errText(r), 'danger'); return; }
    if (r.data && r.data.skipped) ctx.ui.toast(prefillBlocked(r.data), 'warn');
    else savedId = id;
    if (here(store, month)) await load({ keep: true });
  }

  // ---------- 打開的一塊 ----------
  function closeSlot(back) {
    if (!slot) return;
    const s = slot;
    slot = null; s.el.remove();
    if (back && s.from) { const x = q(s.from); if (x) x.focus(); }
  }

  function openSlot(o) {
    closeSlot();
    o.el = document.createElement('div');
    o.el.className = 'pm-panel';
    o.el.setAttribute('data-role', 'pm-' + o.kind);
    o.el.innerHTML = o.html;
    slot = o;
    const a = q(o.anchor);
    a.after(o.el);
    if (o.fill) o.fill();
    const f = o.el.querySelector(o.focus || 'input,button');
    if (f) f.focus();
    o.el.scrollIntoView({ block: 'nearest' });
  }

  function entryHtml(e) {
    if (e.attach_url) attachOf[e.row_id] = e.attach_url;
    const meta = [entryNote(e), e.created_by && e.created_by !== e.source ? e.created_by : '', String(e.created_at || '').slice(0, 10), sourceName(e.source), Number(e.split_months) > 1 ? '分 ' + e.split_months + ' 個月算' : ''].filter(Boolean).join('，');
    return `<div class="e" data-role="pm-entry" data-row="${esc(e.row_id)}"><span>${esc(cellText(Number(e.amount)))}<small>${esc(meta)}</small></span><span class="b">
      ${e.attach_url ? `<button type="button" class="btn soft" data-act="attach" data-row="${esc(e.row_id)}">看附件</button>` : ''}
      ${editable ? `<button type="button" class="btn soft red" data-act="void" data-row="${esc(e.row_id)}" data-amount="${esc(cellText(Number(e.amount)))}">作廢</button>` : ''}</span><div class="pic" data-slot="pic"></div></div>`;
  }

  function supersededHtml(e) {
    const t = supersededText(e);
    return t ? `<div class="e" data-role="pm-superseded" data-row="${esc(e.row_id)}"><span><s>${esc(t.head)}</s>${esc(t.tail)}</span></div>` : '';
  }

  // 不計入費用（代扣代繳等不是公司成本的錢）：只有自己加的、非庫存的項目可以設；從目前看的這個月起生效，之前的月份不變
  function inPnlHtml(r) {
    if (!r || r.last) return '';
    return `<div class="pm-acts"><button type="button" class="btn soft" data-act="inpnl" data-to="${r.notInPnl ? '1' : '0'}">${r.notInPnl ? '改回計入費用' : '不計入費用'}</button></div>
      <p class="pm-prev" style="white-space:normal">${r.notInPnl ? '目前不計入小計、總費用與營業淨利（金額照樣記著）。改回只動' + esc(monthText(sel.month)) + '起，之前的月份不變。' : '代扣代繳等不是公司成本的錢，按了就不進小計、總費用與營業淨利，金額照樣記著。只動' + esc(monthText(sel.month)) + '起，之前的月份不變。'}</p>`;
  }
  const ACT_BTN = { rename: '<button type="button" class="btn soft" data-act="rename">改名</button>', stop: '<button type="button" class="btn soft" data-act="stop">停用</button>', remove: '<button type="button" class="btn soft red" data-act="remove">移除</button>' };
  function customHtml(name, r) {
    return `<label>項目名稱<input class="in" data-role="pm-rename" maxlength="30" value="${esc(name)}"></label>
      <div class="pm-acts">${itemActions({ custom: true }).map((k) => ACT_BTN[k]).join('')}</div>${inPnlHtml(r)}`;
  }
  // 清單裡的項目（換成總部的項目帶進來的）：只有停用、移除，沒有改名、不計入費用
  function listItemHtml(r) {
    return `<div class="pm-acts">${itemActions(r).map((k) => ACT_BTN[k]).join('')}</div>`;
  }

  function openPanel(id) {
    if (slot && slot.kind === 'panel' && slot.id === id) { closeSlot(true); return; }
    const r = findRow(id);
    if (!r) return;
    const acc = r.acc || r.id;   // 收款別分列的列不是科目：點開看的是 A001
    const targets = r.last ? [[r.id, '這個月'], [r.last.id, '上個月']] : [[acc, '']];
    const a = accOf(acc), canAdd = editable && (a.mode !== '匯入') && a.mode !== '公式';
    const fed = targets.map((t) => payrollFedHint(t[0], data.payroll_fed)).filter(Boolean)[0] || '';
    const html = `<h4>${esc(panelTitle(r))}</h4><div data-role="pm-entries"></div>
      ${canAdd ? `<form data-role="pm-form" novalidate>${fed ? `<p class="pm-prev" style="white-space:normal">${esc(fed)}</p>` : ''}
      ${r.last ? `<label>填哪一格<select class="in" data-role="pm-which">${targets.map((t) => `<option value="${esc(t[0])}">${t[1]}</option>`).join('')}</select></label>` : ''}
      <div class="two"><label>再加一筆<input class="in" inputmode="decimal" autocomplete="off" placeholder="金額" data-role="pm-amount"></label>
      <label>分幾個月算<input class="in" inputmode="numeric" value="1" data-role="pm-split"></label></div><span class="pm-prev" data-role="pm-split-hint"></span>
      <label>備註<input class="in" maxlength="200" data-role="pm-note"></label>
      <label>附件（照片或 PDF）<input class="in" type="file" accept="image/*,application/pdf" data-role="pm-file"></label>
      <p class="pm-err" role="alert" data-role="pm-err"></p>
      <div class="pm-acts"><button type="submit" class="btn btn-primary">存檔</button><button type="button" class="btn soft" data-act="close">關閉</button></div></form>`
    : `<div class="pm-acts"><button type="button" class="btn soft" data-act="close">關閉</button></div>`}
      ${editable ? (r.custom ? customHtml(r.name, r) : itemActions(r).length ? listItemHtml(r) : '') : ''}`;
    openSlot({ kind: 'panel', id, acc, anchor: '#pm-' + id, from: `#pm-${id} [data-act="open"]`, html, focus: '[data-act="close"]', name: r.name,
      fill() {
        const box = this.el.querySelector('[data-role="pm-entries"]');
        box.innerHTML = targets.map((t) => {
          const es = (data.entries || []).filter((e) => e.acc_id === t[0] && e.void !== true);
          const sup = (data.superseded || []).filter((e) => e.acc_id === t[0]).map(supersededHtml).join('');   // 被匯款／自己填取代的，畫刪除線留著看
          return (es.length || sup) && t[1] ? `<b>${t[1]}</b>` + es.map(entryHtml).join('') + sup : es.map(entryHtml).join('') + sup;
        }).join('');
      } });
  }

  async function submitPanel(form) {
    if (form.dataset.busy === '1') return;
    const f = (r) => form.querySelector(`[data-role="${r}"]`), err = f('pm-err');
    err.textContent = '';
    const amt = parseAmount(f('pm-amount').value);
    if (amt.empty || amt.error) { err.textContent = amt.error || '請輸入金額'; f('pm-amount').focus(); return; }
    const v = validateAdd(amt.amount, f('pm-split').value.normalize('NFKC'));
    if (!v.ok) { err.textContent = v.error; return; }
    const store = sel.store, month = sel.month, id = f('pm-which') ? f('pm-which').value : slot.acc, file = f('pm-file').files[0];
    const btn = form.querySelector('[type=submit]');
    form.dataset.busy = '1'; btn.disabled = true;
    try {
      let url = '';
      if (file) {
        if (form._up && form._up.file === file) url = form._up.url;      // 上次已經傳好，重送不再傳
        else {
          const up = await prepareUpload(file);
          const ur = await call(ctx, 'uploadAttachment', { store_id: store, month, filename: file.name || 'attachment', mime: up.mime, base64: up.base64 });
          if (!ur.ok) throw Object.assign(new Error(errText(ur)), { friendly: true });
          url = (ur.data && ur.data.url) || '';
          form._up = { file, url };
        }
      }
      form._cid = form._cid || newClientId();
      const r = await call(ctx, 'addEntry', { client_id: form._cid, entry: { store_id: store, month, acc_id: id, amount: v.amount, split_months: v.split_months, note: f('pm-note').value || '', attach_url: url } });
      if (!r.ok) { if (r.error !== 'BUSY') form._cid = ''; throw Object.assign(new Error(errText(r)), { friendly: true }); }
      form._cid = ''; form._up = null;
      if (!alive) return;
      ctx.ui.toast(addResultToast(r.data), 'ok');
      form.reset();
      f('pm-split-hint').textContent = '';
      if (here(store, month)) await load({ keep: true });
    } catch (e) {
      if (alive) err.textContent = e && e.friendly ? e.message : '沒存成功，請再試一次';
    } finally { form.dataset.busy = '0'; btn.disabled = false; }
  }

  async function askReason(title, line) {
    const box = document.createElement('div');
    box.innerHTML = `<p>${esc(line)}</p><label class="field-label">原因<input class="input" type="text" maxlength="200" data-role="pnl-reason"></label>`;
    for (;;) {
      const v = await ctx.ui.dialog({ title, body: box, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '確認', value: 'ok', variant: 'danger' }] });
      if (v !== 'ok') return null;
      const text = box.querySelector('input').value.trim();
      if (text) return text;
      ctx.ui.toast('請填原因', 'warn');
    }
  }

  /** 按鈕動作共用：讀取遮罩 → 呼叫 → 失敗提示／成功重讀 */
  async function run(action, payload, okText) {
    const store = sel.store, month = sel.month;
    ctx.ui.loading(true);
    let r;
    try { r = await call(ctx, action, payload); } finally { ctx.ui.loading(false); }
    if (!alive) return null;
    if (!r.ok) { ctx.ui.toast(errText(r), 'danger'); return null; }
    if (okText) ctx.ui.toast(okText, 'ok');
    if (here(store, month)) await load({ keep: true });
    return r.data || {};
  }

  async function doVoid(btn) {
    const reason = await askReason('作廢這一筆？', '金額 ' + btn.dataset.amount + '，作廢後不能復原。');
    if (reason !== null && alive) await run('voidEntry', { row_id: btn.dataset.row, reason }, '已作廢');
  }

  async function viewAttach(btn) {
    const box = btn.closest('[data-role="pm-entry"]').querySelector('[data-slot="pic"]');
    if (box.firstChild) { box.innerHTML = ''; return; }
    const id = attachFileId(attachOf[btn.dataset.row]);
    if (!id) { box.textContent = '這個附件打不開'; return; }
    btn.disabled = true;
    const r = await call(ctx, 'getAttachment', { file_id: id });
    btn.disabled = false;
    if (!alive) return;
    if (!r.ok || !r.data) { ctx.ui.toast(errText(r), 'danger'); return; }
    const kind = attachKind(r.data.mime);
    if (kind === 'none') { box.textContent = '這個附件打不開'; return; }
    const u = base64ToObjectUrl(r.data.base64, r.data.mime);
    blobUrls.push(u);
    box.innerHTML = (kind === 'image' ? `<img alt="附件照片" src="${esc(u)}"><br>` : '') + `<a href="${esc(u)}" target="_blank" rel="noopener">在新分頁打開</a>`;
  }

  // ---------- 新增項目、分組 ----------
  function openAdd(btn) {
    const g = btn.dataset.group, sub = btn.dataset.sub || '', isSub = btn.dataset.act === 'add-sub';
    const group = sheet.groups.filter((x) => x.key === g)[0];
    const sec = group.sections.filter((s) => s.key === sub)[0];
    const hidden = isSub || !sec ? [] : sec.hidden;
    const stockSec = group.stock || (sec && (sec.key === '庫存' || sec.rows.some((r) => r.last)));   // 庫存兩格不能設成不計入
    const notIn = isSub || stockSec ? '' : `<label style="display:flex;gap:8px;align-items:center;min-height:44px"><input type="checkbox" data-role="pm-notin"> 不計入費用（代扣代繳等不是公司成本的錢）</label>`;
    const anchor = isSub ? `[data-add="${g}|${group.sections[group.sections.length - 1].key}"]` : `[data-add="${g}|${sub}"]`;
    openSlot({ kind: 'add', id: g + '|' + sub, anchor, from: `[data-act="${btn.dataset.act}"][data-group="${g}"]` + (isSub ? '' : `[data-sub="${sub}"]`), group: g, sub, isSub, cid: newClientId(), focus: 'input',
      html: `<form data-role="pm-add-form" novalidate><label>${isSub ? '分組名稱' : '項目名稱'}<input class="in" maxlength="30" autocomplete="off" data-role="pm-new-name"></label>${notIn}<p class="pm-err" role="alert" data-role="pm-err"></p>
        <div class="pm-acts"><button type="submit" class="btn btn-primary">新增</button><button type="button" class="btn soft" data-act="close">取消</button></div></form>
        ${hidden.length ? `<p class="pm-prev" style="margin:14px 0 0;white-space:normal">或用現成的</p><div class="pm-chips">${hidden.map((x) => `<button type="button" class="btn soft" data-act="show" data-acc="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>` : ''}` });
  }

  function focusRow(id) {
    const row = q('#pm-' + id);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    const x = row.querySelector(`[data-cell="${id}"]:not([disabled])`) || row.querySelector('[data-cell]:not([disabled])') || row.querySelector('button');
    if (x) x.focus({ preventScroll: true });
  }

  function showHidden(id) {
    shown[sel.store + '|' + sel.month].add(id);
    closeSlot();
    render();
    if (['wait', 'auto'].indexOf((findRow(id) || {}).kind) !== -1) openPanel(id); else focusRow(id);
  }

  async function submitAdd(form) {
    if (form.dataset.busy === '1') return;
    const s = slot, input = form.querySelector('input'), err = form.querySelector('[data-role="pm-err"]'), name = input.value.trim();
    err.textContent = '';
    if (!name) { err.textContent = '請輸入名稱'; input.focus(); return; }
    const store = sel.store, month = sel.month;
    form.dataset.busy = '1';
    form.querySelector('[type=submit]').disabled = true;
    const notIn = form.querySelector('[data-role="pm-notin"]');
    const r = await call(ctx, 'saveUnitItem', Object.assign({ store_id: store, month, op: 'add', kind: s.isSub ? 'sub' : 'item', group: s.group, sub: s.sub, name, client_id: s.cid }, notIn && notIn.checked ? { not_in_pnl: true } : {}));
    form.dataset.busy = '0';
    form.querySelector('[type=submit]').disabled = false;
    if (!alive) return;
    if (!r.ok) { if (r.error !== 'BUSY') s.cid = newClientId(); err.textContent = errText(r); input.focus(); return; }
    if (slot === s) closeSlot();
    if (!here(store, month)) return;
    await load({ keep: true });
    if (!alive || !r.data) return;
    if (s.isSub) { const b = q(`[data-act="add-item"][data-sub="${r.data.acc_id}"]`); if (b) { b.scrollIntoView({ block: 'center' }); b.focus({ preventScroll: true }); } } else focusRow(r.data.acc_id);
  }

  function openSub(id) {
    if (slot && slot.id === id) { closeSlot(true); return; }
    let name = '';
    sheet.groups.forEach((g) => g.sections.forEach((s) => { if (s.key === id) name = s.name; }));
    openSlot({ kind: 'panel', id, name, anchor: `[data-role="pm-sub"][data-sub="${id}"]`, from: `[data-act="open-sub"][data-acc="${id}"]`, focus: 'input',
      html: `${customHtml(name).replace('項目名稱', '分組名稱')}<div class="pm-acts"><button type="button" class="btn soft" data-act="close">關閉</button></div>` });
  }

  async function itemOp(op) {
    const s = slot, base = { store_id: sel.store, month: sel.month, acc_id: s.acc || s.id, op };
    if (op === 'rename') {
      const name = s.el.querySelector('[data-role="pm-rename"]').value.trim();
      if (!name || name === s.name) return;
      if (await run('saveUnitItem', Object.assign(base, { name }), '已改名')) { s.name = name; const h = s.el.querySelector('h4'); if (h) h.textContent = name; }
      return;
    }
    if (op === 'stop') {
      const next = nextMonth(sel.month);
      const v = await ctx.ui.dialog({ title: '停用「' + s.name + '」', body: '從哪個月起不再出現？之前的月份照常顯示。', actions: [
        { label: '取消', value: null, variant: 'secondary' }, { label: monthText(sel.month), value: sel.month, variant: 'secondary' }, { label: monthText(next), value: next, variant: 'primary' }] });
      if (!v || !alive) return;
      if (await run('saveUnitItem', Object.assign(base, { month: v }), '已停用')) closeSlot();
      return;
    }
    if (op === 'inpnl') {
      const count = s.el.querySelector('[data-act="inpnl"]').dataset.to === '1';   // 目前不計入 → 這次是改回計入
      const q = count ? '把「' + s.name + '」改回計入費用？從' + monthText(sel.month) + '起會進小計、總費用與營業淨利，之前的月份不變。'
        : '把「' + s.name + '」設成不計入費用？從' + monthText(sel.month) + '起不進小計、總費用與營業淨利（金額還在），之前的月份不變。';
      if (!(await ctx.ui.confirm(q)) || !alive) return;
      if (await run('saveUnitItem', Object.assign(base, { op: 'setInPnl', in_pnl: count }), count ? '已改回計入費用' : '已設成不計入費用')) closeSlot();
      return;
    }
    if (!(await ctx.ui.confirm('移除「' + s.name + '」？')) || !alive) return;
    if (await run('saveUnitItem', base, '已移除')) closeSlot();
  }

  // ---------- 定稿 ----------
  async function doFinalize() {
    const bad = Object.keys(drafts).some((k) => k.indexOf(sel.store + '|' + sel.month + '|') === 0);
    if (bad || waiting) { ctx.ui.toast('還有數字沒存好，先處理再定稿', 'warn'); return; }
    const gaps = openingBlocks(data);
    if (gaps.length) {   // 庫存兩格只有一邊有實際金額：不給勾 0，先講怎麼補
      const why = document.createElement('div');
      why.innerHTML = gaps.map((x) => `<p data-role="pnl-opening-block">${esc(x.message)}</p>`).join('');
      const toInv = gaps.some((x) => x.driven);
      const go = await ctx.ui.dialog({ title: '還不能定稿', body: why, actions: [{ label: '關閉', value: null, variant: 'secondary' }].concat(toInv ? [{ label: '到庫存盤點', value: 'inv', variant: 'primary' }] : []) });
      if (go === 'inv' && alive) ctx.nav('inventory', { store: sel.store, month: sel.month });
      return;
    }
    const fl = finalizeLists(data, accounts), box = document.createElement('div');
    const name = (id) => { const r = findRow(id); const a = accOf(id); return r ? r.name + (r.last ? (r.last.id === id ? '（上個月）' : '（這個月）') : '') : a ? showName(a.name) : id; };
    box.innerHTML = staleCarries(data).map((x) => `<p data-role="pnl-carry-stale">${esc(x.message)}</p>`).join('') + (fl.ask.length ? '<p>這些還沒有金額，這個月真的是 0 才勾：</p>'
      + '<label style="display:flex;gap:8px;align-items:center;min-height:44px;border-bottom:1px solid var(--line)"><input type="checkbox" data-role="pnl-zero-all"> <b>全選</b><span data-role="pnl-zero-count" aria-live="polite" style="margin-left:auto"></span></label>'
      + fl.ask.map((id) => `<label style="display:flex;gap:8px;align-items:center;min-height:44px"><input type="checkbox" data-role="pnl-zero-cb" value="${esc(id)}"> ${esc(name(id))}</label>`).join('') : '<p>都填好了，可以定稿。</p>')
      + (fl.rest.length ? `<p class="text-muted">另外 ${fl.rest.length} 項從來沒有用過，會當成 0。</p>` : '');
    const cbs = Array.from(box.querySelectorAll('[data-role="pnl-zero-cb"]')), all = box.querySelector('[data-role="pnl-zero-all"]');
    const count = () => {
      const n = cbs.filter((c) => c.checked).length;
      all.checked = n === cbs.length; all.indeterminate = n > 0 && n < cbs.length;
      box.querySelector('[data-role="pnl-zero-count"]').textContent = '已選 ' + n + '／' + cbs.length + ' 項';
    };
    if (all) {
      box.addEventListener('change', (e) => { if (e.target === all) cbs.forEach((c) => { c.checked = all.checked; }); count(); });
      count();
    }
    for (;;) {
      const v = await ctx.ui.dialog({ title: '定稿 ' + monthText(sel.month), body: box, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '確認定稿', value: 'ok', variant: 'danger' }] });
      if (v !== 'ok' || !alive) return;
      const zero = cbs.filter((c) => c.checked).map((c) => c.value);
      if (zero.length < fl.ask.length) { ctx.ui.toast('還有 ' + (fl.ask.length - zero.length) + ' 項沒勾', 'warn'); continue; }
      await run('finalize', { store_id: sel.store, month: sel.month, zero_confirm: zero.concat(fl.rest) }, '已定稿');
      return;
    }
  }

  async function doUnlock() {
    const reason = await askReason('解除定稿？', '解除後可以再改，改完要重新定稿。');
    if (reason !== null && alive) await run('unlock', { store_id: sel.store, month: sel.month, reason }, '已解除定稿');
  }

  // ---------- 事件 ----------
  function onClick(e) {
    const t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t || !el.contains(t)) return;
    const a = t.dataset.act;
    if (a === 'pnl-retry') { if (settings) load(); else init(); return; }
    if (a === 'inv') { ctx.nav('inventory', { store: sel.store, month: sel.month }); return; }
    if (!writer) return;
    if (a === 'open') openPanel(t.dataset.acc);
    else if (a === 'close') closeSlot(true);
    else if (a === 'attach') viewAttach(t);
    else if (a === 'import') ctx.nav('month', { tool: 'import', store: sel.store, month: sel.month });
    else if (a === 'download') downloadEntriesCsv(ctx, t, { store: sel.store, month: sel.month, label: storeName(sel.store), settings, isAlive: () => alive });
    else if (a === 'unlock' && admin) doUnlock();
    else if (!editable) return;
    else if (a === 'jump') focusRow(t.dataset.acc);
    else if (a === 'use') useValue(t);
    else if (a === 'estimate') markEstimate(t);
    else if (a === 'retry') { const k = key(t.dataset.acc); if (drafts[k] && !drafts[k].busy) enqueue(k); }
    else if (a === 'void') doVoid(t);
    else if (a === 'add-item' || a === 'add-sub') openAdd(t);
    else if (a === 'show') showHidden(t.dataset.acc);
    else if (a === 'open-sub') openSub(t.dataset.acc);
    else if (a === 'rename' || a === 'stop' || a === 'remove' || a === 'inpnl') itemOp(a);
    else if (a === 'finalize' && admin) doFinalize();
  }
  function onSubmit(e) {
    const role = e.target.getAttribute('data-role');
    if (role !== 'pm-form' && role !== 'pm-add-form') return;
    e.preventDefault();
    if (role === 'pm-form') submitPanel(e.target); else submitAdd(e.target);
  }
  function onFocusOut(e) { if (!rendering && e.target.dataset && e.target.dataset.cell) commit(e.target); }
  function onKeydown(e) {
    const t = e.target;
    if (e.isComposing) return;
    if (e.key === 'Escape' && slot && slot.el.contains(t)) { e.preventDefault(); closeSlot(true); return; }
    if (!t.dataset || !t.dataset.cell) return;
    if (e.key === 'Escape') { t.value = t.dataset.saved; return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const cells = Array.from(el.querySelectorAll('[data-cell]:not([disabled])')), next = cells[cells.indexOf(t) + (e.shiftKey ? -1 : 1)];
    if (next) { next.focus(); next.select(); } else t.blur();
  }
  function onInput(e) {
    const f = e.target.closest ? e.target.closest('[data-role="pm-form"]') : null;
    if (f) f.querySelector('[data-role="pm-split-hint"]').textContent = splitHint(parseAmount(f.querySelector('[data-role="pm-amount"]').value).amount, f.querySelector('[data-role="pm-split"]').value);
  }
  function onChange(e) {
    const role = e.target.getAttribute('data-role');
    if (role === 'pnl-store') sel.store = e.target.value;
    else if (role === 'pnl-month') sel.month = e.target.value;
    else return;
    load();
  }
  function onLeave(e) { if (waiting || Object.keys(drafts).length) { e.preventDefault(); e.returnValue = ''; } }

  async function init() {
    const mine = ++seq;
    el.innerHTML = loadingHtml();
    const s = await getSettings(ctx);
    if (!alive || mine !== seq) return;
    if (!s.ok || !s.data) { el.innerHTML = errorHtml(esc, errText(s)); return; }
    settings = s.data;
    accounts = Array.isArray(settings.accounts) ? settings.accounts : [];
    writer = canWrite(settings); admin = isAdmin(settings);
    const stores = storeOptions(settings, false).filter((x) => x.active !== false);
    if (!stores.length) { el.innerHTML = noticeHtml(esc, '目前沒有你可以看的單位', 'pnl-nostore'); return; }
    settle(stores, ctx.params);
    el.innerHTML = `<style data-pnl="month">${STYLE}</style><div class="pm" data-role="pm-root"><div class="pm-pick">
      <select aria-label="單位" data-role="pnl-store">${sortUnits(stores, (x) => x.store_id).map((x) => `<option value="${esc(x.store_id)}"${x.store_id === sel.store ? ' selected' : ''}>${esc(x.name || x.store_id)}</option>`).join('')}</select>
      ${monthPickerHtml(esc, { value: sel.month, max: currentMonth(), role: 'pnl-month', cls: '' })}
      <span class="st" data-role="pnl-month-status"></span></div><span class="pm-live" role="status" data-role="pm-live"></span><div data-role="pm-body"></div></div>`;
    await load();
  }

  const onDown = () => { pressing = true; };
  const onUp = () => { pressing = false; setTimeout(() => { if (alive && wantRender) render(); }, 0); };
  const on = [['pointerdown', onDown], ['click', onClick], ['submit', onSubmit], ['focusout', onFocusOut], ['keydown', onKeydown], ['input', onInput], ['change', onChange]];
  on.forEach((x) => el.addEventListener(x[0], x[1]));
  const offMp = bindMonthPickers(el);
  const onWin = [['beforeunload', onLeave], ['pointerup', onUp], ['pointercancel', onUp]];
  onWin.forEach((x) => window.addEventListener(x[0], x[1]));
  init();

  return function unmount() {
    const act = document.activeElement;
    if (act && el.contains(act) && act.dataset.cell) commit(act);      // 還停在格子裡就切走：照樣存
    alive = false;
    if (daily) daily.destroy();
    clearTimeout(reloadTimer);
    offMp();
    on.forEach((x) => el.removeEventListener(x[0], x[1]));
    onWin.forEach((x) => window.removeEventListener(x[0], x[1]));
    blobUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
  };
}
