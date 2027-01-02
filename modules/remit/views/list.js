/**
 * 匯款清單分頁：待出帳／已匯款／全部，依月份（已匯款看匯款日的月份）；「只看我負責的單位」。
 * 每列：標記已匯款（選匯款日、備註）、單位請款沒帳戶 → 設定帳戶、已匯款 → 取消（要寫原因）、明細（收據照片＋簽核紀錄）。
 * 2026-12-08（主管）：頂端「單位」下拉選單，一次只看一個單位——清單、筆數、合計、匯出都只算選的那個單位，沒有「全部」混在一起；
 *   選項只來自後端回的列（不多露出沒看到的單位），預設第一個有待出帳的單位，記住上次選的（localStorage）。
 * 2026-12-08：例行款（每月自動排入）與手動新增的單次匯款也列在這裡（標「例行」「手動」）；能設定該單位的人多「修改／填金額／本月跳過／刪除」，
 *   右上「＋ 新增匯款」只給 admin、財務部主管、單位會計（後端每個動作也擋）。
 * 2026-12-23 改外觀（只改畫面，每個動作送的請求、確認步驟、權限判斷都跟以前一樣）：
 *   工具列（搜尋、單位、只看我負責的單位、待出帳／已匯款／全部、匯出、新增）＋摘要四格＋表格依付款日分段（已過付款日、本週、之後、沒有付款日、已匯款）；
 *   每列只留一顆主按鈕（標記已匯款／填金額／設定帳戶），其餘動作收進「⋯」；手機一筆一列，點進去（平台對話框當底部面板）才有動作。
 * 2027-01-01：待出帳列可勾選（含全選）→「一鍵標記已匯款」＝逐筆送同一個 apvRemitMark（只記錄，不轉錢）；畫面上的列一換就清掉勾選。
 * 2027-01-02：防重複付款——確定標記成功的列不等重讀就移出待出帳（清單、筆數、合計、匯出都走 rowsAll() 這一份）；
 *   結果不明的列不能再標、有任何一筆結果不明就不能匯出；之後才發出且讀成功的那次重讀，才以後端資料為準。單筆標記送出中也不能匯出。
 * 2027-01-02 同仁下拉：只看某位同仁的代墊、差旅（比員編），清單、全選、匯出、各單位小計都跟著篩；摘要四格仍是整個單位。不記進 localStorage。
 *   換月份、重讀都保留選的人（沒款項就顯示 0 筆），免得把所有人的總額看成他的；只有換到沒有他的單位才回「全部同仁」。
 * 2027-01-02 重新設計版面（只改畫面）：單位名稱當標題 → 待出帳大字＋三個小數字 → 分頁籤與篩選 → 每段一塊白底的表格。
 *   新樣式都掛在 .rml 底下（style.js），例行款等其他分頁共用的 .rmx-* 外觀不動。手機的全選與一鍵標記是固定在底部分頁列上方的同一列表頭。
 */
'use strict';

import { money, taipeiToday, monthLabel, bankText, visibleRows, totalOf, unitsOf, pickUnit, rowsOfUnit, UNIT_KEY, checkRemitPaidDate, maxPaidDate, remitMonths, paidMonthHint, toCsv, errText, LOG_ZH, pnlLineHtml, remitKpis, matchRow, overdueDays, isOverdue, needAmountN, needAmountNote, senderUnitText, brandRow, brandSender, expenseDate, payDate } from '../lib.js';
import { sortUnits } from '../../staff-shared/unit-order.js';
import { menuHtml, trackMenus, isMobile, searchHtml, restoreSearch, stickyTop, bottomInset } from '../style.js';
import { openVendorForm } from './vendors.js';
import { loadOptions, openManualForm, openFillAmount, openReasonAction } from './extra-form.js';
import { detailHtml } from '../../approvals/cards.js';
import { domOf, hydrateImages, showBig } from '../../approvals/widgets.js';
import { GROUP_BY, groupRows, groupSumText, unitSummary, pickable, markOutcome, markBatch, peopleOf, rowsOfPerson } from '../lib.js';

export function mountList(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  const p = ctx.params || {};
  let state = ['pending', 'paid', 'all'].indexOf(p.state) !== -1 ? p.state : 'pending';
  const today = taipeiToday();
  let month = /^\d{4}-\d{2}$/.test(p.month || '') ? p.month : today.slice(0, 7);
  let mineOnly = p.mine === '1';
  let q = '';             // 搜尋框（只在畫面上過濾已拿到的列）
  let who = '';           // 「同仁」下拉選的員編（空字串＝全部同仁）
  let whoName = '';       // 選的人的姓名：這個月沒有他的列時，名單照樣列得出他
  let people = [];        // 目前單位有款項的同仁（render 時從後端回的列算，不隨分頁、搜尋變）＋目前選的人
  let groupBy = 'date';   // 彙整方式（只換分段方式，不重讀；離開頁面再回來回到付款日）
  let stopMenus = null;
  let data = null;
  let seq = 0;
  /** 這個畫面送出標記後、清單還沒重讀確認的單：id → { kind:'ok'|'unknown', date:匯款日, since:記下時已發出的最後一次重讀編號 } */
  const local = new Map();
  let unit = '';          // 目前選的單位代號（空字串＝還沒有任何單位）
  let known = [];         // 這個畫面讀過的單位（換月份時不會因為那個月沒資料就從選單消失）
  let unitChosen = false; // 使用者（或記住的值）已決定單位；第一次讀到資料前為 false
  const picked = new Set();   // 勾選的單號；篩選條件一變或重新讀資料就清掉
  let pickedView = '';        // 勾選當下的篩選條件
  let sending = false;        // 批次確認框開著或送出中：不能再開一次、也不能動單筆
  let progress = '';          // 送出中的進度字（空＝沒在送）
  let marking = 0;            // 單筆「標記已匯款」正在送的筆數（送完前不給匯出）
  let showPick = false;       // 目前清單有沒有可勾的列：沒有就不出現勾選欄
  let showSt = false;         // 「狀態」欄：已匯款、全部分頁才有
  let filterOpen = false;     // 手機的「篩選」有沒有展開
  const readSaved = () => { try { return window.localStorage.getItem(UNIT_KEY) || ''; } catch (e) { return ''; } };
  const writeSaved = (u) => { try { window.localStorage.setItem(UNIT_KEY, u); } catch (e) { /* 瀏覽器不給存就算了 */ } };
  const unitName = () => { const u = known.find((x) => x.unit === unit); return u ? brandRow(u).unit_name : ''; };
  const whoLabel = () => { const p = who && people.find((x) => x.emp === who); return p ? p.label : ''; };

  /** 台北今天：優先用後端回的（跟後端算 overdue 同一個「今天」），沒有才用瀏覽器算的 */
  const todayNow = () => (data && /^\d{4}-\d{2}-\d{2}$/.test(String(data.today || '')) ? data.today : today);

  /**
   * 畫面與匯出共用的列：後端回的列套上本地的標記結果（local）。
   * 成功＝改當已匯款（匯款日不在目前看的月份就拿掉，跟後端重讀回來的一樣）；結果不明＝還在待出帳但掛 unsure。後端已經回已匯款的列照後端的。
   */
  function rowsAll() {
    const out = [];
    ((data && data.rows) || []).forEach((r) => {
      const m = local.get(r.id);
      if (!m || r.state !== 'pending') out.push(r);
      else if (m.kind === 'unknown') out.push(Object.assign({}, r, { unsure: true }));
      else if (m.date.slice(0, 7) === month) out.push(Object.assign({}, r, { state: 'paid', paid: { date: m.date, by_name: '' }, local: true }));
    });
    return out;
  }
  const unsureN = () => Array.from(local.values()).filter((m) => m.kind === 'unknown').length;
  /** 一筆標記有結果就記下（失敗、登入失效、試跑＝沒寫入，不記） */
  function remember(id, kind, date) { if (kind === 'ok' || kind === 'unknown') local.set(id, { kind, date, since: seq }); }

  /** 「單位」下拉的清單（順序、顯示名都在這裡決定）；「各單位」小計也用它，改這裡兩邊一起變 */
  const unitList = () => sortUnits(unitsOf(rowsAll(), known), (u) => u.unit).map(brandRow);

  /** 目前單位、勾了「只看我負責」之後的列（不分分頁、不看搜尋）：摘要四格用它 */
  function unitScopeRows() { return visibleRows(rowsOfUnit(rowsAll(), unit), mineOnly); }

  /** 單位名稱當標題：原本的下拉透明蓋在名稱上（點、鍵盤操作的都是它）；旁邊是這個單位的單位會計。右邊匯出、新增 */
  function headHtml() {
    const unitOpts = unitList().map((u) => `<option value="${esc(u.unit)}"${u.unit === unit ? ' selected' : ''}>${esc(u.unit_name)}｜待出帳 ${u.pending} 筆</option>`).join('');
    const first = rowsOfUnit((data && data.rows) || [], unit)[0];   // 會計名單是單位的資料：用後端原列，列移出後照樣顯示
    const names = first && first.accountants && first.accountants.length ? first.accountants.map((a) => a.name).join('、') : '';
    const accts = first ? `<span class="rml-accts${names ? '' : ' is-none'}" data-role="unit-accts">${names ? `單位會計　${esc(names)}` : '這個單位還沒設定單位會計'}</span>` : '';
    return `<div class="rml-top">
        <div class="rml-unit"><label class="rml-sr" for="remit-unit">單位</label>
          <span class="rml-unitw"><span class="rml-unit-name" aria-hidden="true">${esc(unitName() || '目前沒有款項')}</span><select class="rml-unit-sel" id="remit-unit" data-role="unit"${unitOpts ? '' : ' disabled'}>${unitOpts || '<option>目前沒有款項</option>'}</select></span>
          ${accts}</div>
        <div class="rml-actions"><button type="button" class="btn btn-secondary" data-act="export" title="${esc(who ? `只匯出 ${whoLabel()} 目前列出的款項` : q.trim() ? '只匯出目前搜尋到的筆數' : '匯出成 CSV 檔，Excel 可直接開')}" aria-label="${esc(who ? `匯出 ${whoLabel()} 的款項（Excel 可開）` : '匯出（Excel 可開）')}">匯出</button>
          ${data && data.can_add ? '<button type="button" class="btn btn-primary" data-act="add">新增<span class="rml-lg">匯款</span></button>' : ''}</div>
      </div>`;
  }

  /** 摘要：待出帳大字＋已過付款日（有單就紅，含只有待填金額的）、本週要付、已匯款（那個月）。只用前端已拿到的列、範圍同清單（目前單位；勾了「只看我負責」也一樣），不看分頁與搜尋 */
  function kpisHtml() {
    const k = remitKpis(unitScopeRows(), todayNow());
    const cut = truncated() ? '・僅前 500 筆' : '';
    const cell = (label, c, bad, role, cls, sub) => `<div class="${cls}" data-role="${role}"><div class="rmx-k">${esc(label)}</div><div class="rmx-v${bad && c.n > 0 ? ' is-bad' : ''}">${esc(money(c.total))}</div><div class="rmx-s">${sub}</div></div>`;
    const heroNote = (c) => `${c.n} 筆${cut}${c.nAmt ? `，其中 <span data-role="amt-pending">${c.nAmt} 筆待填金額</span>` : ''}`;
    // 手機的小數字下只寫「含 N 筆待填」（筆數與「金額」兩字由樣式收掉）；沒有待填金額的格整行不顯示
    const note = (c) => (c.nAmt ? `<span class="rml-cnt">・</span><span data-role="amt-pending">${esc(needAmountNote(c.nAmt)).replace(/金額$/, '<span class="rml-lg">金額</span>')}</span>` : '');
    const small = (label, c, bad, role) => cell(label, c, bad, role, 'rml-min', `<span class="rml-cnt">${c.n} 筆${cut}</span>${note(c)}`);
    const thisMonth = month === today.slice(0, 7);
    return `<div class="rml-kpis" data-role="kpis">${cell('待出帳', k.pending, false, 'kpi-pending', 'rml-hero', heroNote(k.pending))}<div class="rml-mins">${small('已過付款日', k.overdue, true, 'kpi-overdue')}${small('本週要付', k.week, false, 'kpi-week')}${small(thisMonth ? '本月已匯' : `${Number(month.slice(5, 7))} 月已匯`, k.paid, false, 'kpi-paid')}</div></div>`;
  }

  /** 分頁籤＋篩選（只看我負責的、彙整方式、匯款月份、搜尋）。手機把搜尋以外的收進「篩選」 */
  function barHtml() {
    const chip = (id, label) => `<button type="button" class="rmx-segb" data-state="${id}" aria-pressed="${state === id}">${label}</button>`;
    const pendN = rowsOfUnit(rowsAll(), unit).filter((r) => r.state === 'pending').length;   // 目前單位的待出帳筆數（跟清單、選單一致）
    const months = remitMonths(today).map((m) => `<option value="${m}"${m === month ? ' selected' : ''}>${esc(monthLabel(m))}</option>`).join('');
    const groups = GROUP_BY.map(([id, label]) => `<option value="${id}"${groupBy === id ? ' selected' : ''}>依${esc(label)}</option>`).join('');
    const persons = ['<option value="">全部同仁</option>'].concat(people.map((x) => `<option value="${esc(x.emp)}"${x.emp === who ? ' selected' : ''}>${esc(x.label)}</option>`)).join('');
    const nFilter = (who ? 1 : 0) + (mineOnly ? 1 : 0) + (groupBy !== 'date' ? 1 : 0) + (state !== 'pending' && month !== today.slice(0, 7) ? 1 : 0);   // 套用中的非預設條件
    const off = state === 'pending' ? ' hidden' : '';
    return `<div class="rml-bar" data-role="remit-bar">
        <div class="rml-tabs">${chip('pending', `待出帳 <span class="rml-tabn">${pendN}</span>`)}${chip('paid', '已匯款')}${chip('all', '全部')}</div>
        <div class="rml-tools">
          <div class="rml-filters${filterOpen ? ' is-open' : ''}" id="rml-filters">
            <span class="rmx-mo"${off}><label class="rmx-lbl" for="remit-month">匯款月份</label><span class="rmx-selw"><select class="rmx-sel" id="remit-month" data-role="month"${off}>${months}</select></span></span>
            <span class="rmx-selw"><select class="rmx-sel" id="remit-person" data-role="person" aria-label="同仁"${people.length ? '' : ' disabled'}>${persons}</select></span>
            <label class="rml-mine"><input type="checkbox" id="remit-mine" data-role="mine"${mineOnly ? ' checked' : ''}>只看我負責的</label>
            <span class="rmx-selw" data-role="group-by"><select class="rmx-sel" id="remit-group" data-role="group" aria-label="彙整方式">${groups}</select></span>
          </div>
          ${searchHtml(esc, 'remit-q', q, isMobile() ? '找對象、名稱、金額' : '找對象、請款名稱、金額')}
          <button type="button" class="rml-fbtn${nFilter ? ' is-on' : ''}" data-role="filter-toggle" aria-expanded="${filterOpen}" aria-controls="rml-filters">篩選${nFilter ? `<span class="rml-fn">${nFilter}</span>` : ''}</button>
        </div>
      </div>`;
  }

  /** 分頁、搜尋或「只看我負責」縮小了清單時，寫出目前列出的筆數與合計（什麼都沒篩的待出帳分頁，看上面的大字就好） */
  function sumLineHtml(rows) {
    const pend = rows.filter((r) => r.state === 'pending');
    const paid = rows.filter((r) => r.state === 'paid');
    if (who) {   // 選了同仁：寫這個人的合計，範圍同目前列出的列
      const sum = (a) => ({ count: a.length, total: totalOf(a) });
      const wait = needAmountN(pend) ? `（${needAmountNote(needAmountN(pend))}）` : '';
      return `<p class="rml-line" data-role="person-sum">${esc(whoLabel())}：${esc(groupSumText({ pending: sum(pend), paid: sum(paid) }))}${esc(wait)}${truncated() ? '（僅前 500 筆）' : ''}</p>`;
    }
    if (state === 'pending' && !q.trim() && !mineOnly) return '';
    const split = pend.length && paid.length ? `（待出帳 ${pend.length} 筆 ${money(totalOf(pend))} 元・已匯款 ${paid.length} 筆 ${money(totalOf(paid))} 元）` : '';
    const note = needAmountN(pend) ? `（${needAmountNote(needAmountN(pend))}）` : '';
    return `<p class="rml-line" data-role="sum">目前列出 ${rows.length} 筆，合計 ${esc(money(totalOf(rows)))} 元${esc(split)}${esc(note)}</p>`;
  }

  /** 這一列可以做的動作：主按鈕只有一顆（沒有就 null）、其餘進「⋯」。條件跟改版前每顆按鈕出現的條件一模一樣 */
  function actionsOf(r) {
    let main = null;
    const items = [];
    const add = (act, text, danger) => items.push({ act, text, danger: !!danger });
    if (r.state === 'pending' && r.extra) {
      if (r.need_amount) {
        if (r.can_manage) main = { act: 'fill', text: '填金額' };
      } else if (!r.unsure) main = { act: 'mark', text: '標記已匯款' };   // 沒有帳號也能標記（2026-12-09 主管）；「還沒設定帳戶」字樣照留
      add('detail', '明細');
      if (r.can_manage) {
        add('edit', '修改');
        if (r.kind === 'recur') add('skip', '本月跳過'); else add('delete', '刪除', true);
      }
    } else if (r.state === 'pending') {
      if (!r.self_pay && !r.bank) { main = { act: 'set-bank', text: '設定帳戶' }; if (!r.unsure) add('mark', '標記已匯款'); }   // 沒有帳號也能標記（2026-12-09 主管）
      else if (!r.unsure) main = { act: 'mark', text: '標記已匯款' };
      add('detail', '明細');
    } else {
      add('detail', '明細');
      if (!r.local) add('unmark', '取消已匯款', true);   // 剛標記、還沒重讀到：手上的版本號是舊的，重讀後才能取消
    }
    return { main, items };
  }

  const NODATE_HINT = '個人代墊、差旅沒有付款日，固定排在這裡';
  const SRC_TEXT = { recur: '例行款', manual: '手動新增' };

  function bankLine(r) {
    if (r.self_pay) return '<span>同仁代墊</span>';
    return r.bank ? bankHtml(r.bank) : '';
  }

  /** 清單上的日期：今年只寫 月/日，不是今年帶上年份（完整日期放 title） */
  function dayParts(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return ['', d];
    return [d.slice(0, 4) === todayNow().slice(0, 4) ? '' : `${d.slice(0, 4)}/`, d.slice(5).replace('-', '/')];
  }
  const dayText = (d) => dayParts(d).join('');
  function dayHtml(d) {
    if (!d) return '—';
    const [y, md] = dayParts(d);
    return `${y ? `<span class="rml-yr">${esc(y)}</span>` : ''}${esc(md)}`;
  }

  function rowHtml(r) {
    const { main, items } = actionsOf(r);
    const ds = todayNow();
    const od = overdueDays(r, ds);
    const idAttr = `data-id="${esc(r.id)}"`;
    const mainBtn = main ? `<button type="button" class="rml-act rmx-main${main.act === 'mark' ? '' : ' is-warn'}" data-act="${main.act}" ${idAttr}>${esc(main.text)}</button>` : '';
    const menu = menuHtml(esc, '更多動作', items.map((it) => ({ text: it.text, attrs: `data-act="${it.act}" ${idAttr}`, danger: it.danger })));
    const paidOn = (r.paid && r.paid.date) || '';
    const status = r.state === 'paid'
      ? `<span class="rml-st is-paid" title="${esc(paidOn)}">已匯款 <span class="rmx-nw">${esc(dayText(paidOn))}</span></span>${r.paid && r.paid.by_name ? `<div class="rmx-n2">${esc(r.paid.by_name)}</div>` : ''}${pnlLineHtml(r, esc)}`
      : '<span class="rml-st is-pend">待出帳</span>';
    const noAcct = !r.self_pay && !r.bank ? `<span class="rml-tag is-warn rml-noacct" data-role="no-acct">${r.extra && r.vendor_inactive ? '廠商帳戶已停用' : '還沒設定帳戶'}</span>` : '';
    const odPill = od ? `<span class="rml-tag is-bad" data-role="overdue" title="${r.extra ? '已過付款日' : '已過希望付款日'}">過 ${od} 天</span>` : '';
    const ed = expenseDate(r);
    const pd = payDate(r);
    const unsurePill = r.unsure ? '<span class="rml-tag is-warn rml-unsure" data-role="unsure">結果不明</span>' : '';
    const own = r.own ? '<span class="rml-tag">本人的單</span>' : '';
    const sender = senderUnitText(r);   // 只有替別的單位代墊的列才有字
    const src = (r.extra ? SRC_TEXT[r.kind] : '') || r.type_name || '';
    const srcHtml = r.extra ? `<span data-role="kind" title="${esc(r.type_name)}">${esc(src)}</span>` : esc(src);
    const cat = r.category && r.category !== src ? `${esc(r.category)}・` : '';
    // 手機小字：寫明是哪一種日期（單位請款兩個都有），再接來源
    const msub = [ed && `費用 ${dayText(ed)}`, pd && `付款 ${dayText(pd)}`, src, sender].filter(Boolean).join('・');
    const badPnl = r.state === 'paid' && r.pnl_text && /^(finalized|failed|no_store)$/.test(r.pnl_state || '') ? `<td class="c-mpnl"><span class="rmx-mpnl">${esc(r.pnl_text)}</span></td>` : '';
    const box = pickable(r) ? `<label class="rml-pk"><input type="checkbox" data-role="pick" ${idAttr}${picked.has(r.id) ? ' checked' : ''}${progress ? ' disabled' : ''} aria-label="勾選 ${esc(r.payee)} ${esc(money(r.amount))} 元"></label>` : '';
    return `<tr data-role="remit-row" data-id="${esc(r.id)}" data-state="${esc(r.state)}" class="rmx-r${showPick ? ' has-pick' : ''}${showSt ? ' has-st' : ''}${picked.has(r.id) ? ' is-on' : ''}">
      ${showPick ? `<td class="c-pick">${box}</td>` : ''}
      <td class="c-date c-pay" data-label="付款日"><div class="rml-date${od ? ' rmx-due' : ''}" title="${esc(pd)}">${dayHtml(pd)}</div>${pd && r.date_label !== '付款日' ? `<div class="rmx-n2">${esc(r.date_label)}</div>` : ''}</td>
      <td class="c-date c-exp${ed ? ' has-val' : ''}" data-label="費用日期"><div title="${esc(ed)}">${dayHtml(ed)}</div></td>
      <td class="c-main" data-label="對象"><div class="rmx-n1"><span class="rml-payee">${esc(r.payee)}</span>${unsurePill}${odPill}${own}${noAcct}</div>${sender ? `<div class="rmx-n2 rmx-dk" data-role="sender-unit">${esc(sender)}</div>` : ''}<div class="rml-acct rmx-dk">${bankLine(r)}</div></td>
      <td class="c-desc" data-label="請款名稱"><div data-role="desc">${esc(r.desc || '—')}</div><div class="rmx-n2 rmx-dk" data-role="source">${cat}${srcHtml}</div></td>
      <td class="num c-amt" data-label="金額" data-role="amount">${r.need_amount ? '<span class="rml-need">待填</span>' : esc(money(r.amount))}</td>
      ${showSt ? `<td class="c-st" data-label="狀態">${status}</td>` : ''}
      <td class="c-msub">${esc(msub)}</td>
      ${badPnl}
      <td class="c-act"><div class="rmx-acts">${mainBtn}${menu}</div></td>
    </tr>`;
  }

  /** 分段的段頭列：付款日分段與彙整分段共用（彙整段有 pending／paid；段名可能是對象名，不能拿來判斷紅字與說明）。段名＋筆數在左、小計對齊金額欄 */
  function segHtml(seg) {
    const grouped = !!seg.pending;
    const mixed = grouped && seg.pending.count > 0 && seg.paid.count > 0;   // 待出帳與已匯款不加在一起：分開寫在段名旁
    const total = !grouped ? seg.total : seg.paid.count ? seg.paid.total : seg.pending.total;
    const amtNote = seg.nAmt ? `<span class="rml-sgn" data-role="seg-amt-pending">${esc(needAmountNote(seg.nAmt))}</span>` : '';
    const hint = !grouped && seg.key === 'nodate' ? `<span class="rmx-sgh" data-role="seg-hint">${esc(NODATE_HINT)}</span>` : '';
    return `<tr class="rmx-sg${!grouped && seg.key === 'overdue' ? ' is-overdue' : ''}" data-role="remit-seg" data-seg="${esc(seg.key)}"><td class="rml-sgl" colspan="${showPick ? 5 : 4}"><span class="rml-sgt" data-role="seg-label">${esc(seg.label)}</span><span class="rml-sgn">${mixed ? esc(groupSumText(seg)) : `${seg.rows.length} 筆`}</span>${amtNote}${hint}</td><td class="num rml-sgs" data-role="seg-sum">${mixed ? '' : esc(money(total))}</td><td class="rml-sge" colspan="${showSt ? 2 : 1}"></td></tr>`;
  }

  /**
   * 表頭：第一格是全選勾選框。有勾時整列換成藍底橫條（已勾幾筆、取消、一鍵標記），電腦版往下捲黏在上方、手機固定在底部分頁列上方。
   * can＝目前畫面上可勾的列（全選只含它們）。
   */
  function theadHtml(can) {
    const sel = can.filter((r) => picked.has(r.id));
    const box = showPick ? `<label class="rml-pk"><input type="checkbox" data-role="pick-all"${sel.length && sel.length === can.length ? ' checked' : ''}${progress ? ' disabled' : ''} aria-label="全選 ${can.length} 筆"><span class="rml-pk-t">全選</span></label>` : '';
    if (showPick && (sel.length || progress)) {
      return `<thead class="is-sel"><tr class="rml-hd" data-role="pick-bar"><th class="c-pick">${box}</th>
        <th class="rml-selinfo" colspan="4"><span class="rml-selsum" data-role="pick-sum">已勾 ${sel.length} 筆・${esc(money(totalOf(sel)))} 元</span><button type="button" class="rml-act" data-pick="none"${progress ? ' disabled' : ''}>取消<span class="rml-lg">勾選</span></button></th>
        <th class="rml-selgo" colspan="${showSt ? 3 : 2}"><button type="button" class="btn btn-primary" data-batch="go"${sel.length && !progress ? '' : ' disabled'}>${esc(progress || '一鍵標記已匯款')}</button></th></tr></thead>`;
    }
    return `<thead><tr class="rml-hd">${showPick ? `<th class="c-pick">${box}</th>` : ''}<th class="c-pay">付款日</th><th class="c-exp">費用日期</th><th class="c-main">收款對象與帳戶</th><th class="c-desc">請款名稱</th><th class="num c-amt">金額</th>${showSt ? '<th class="c-st">狀態</th>' : ''}<th class="c-act"></th></tr></thead>`;
  }

  /** 手機清單上方的「全選 N 筆」：表頭在手機只有勾了才出現（固定在底部），沒勾時靠這一列全選；兩個框狀態一致。電腦版由樣式藏起來 */
  function allRowHtml(can) {
    if (!showPick) return '';
    const n = can.filter((r) => picked.has(r.id)).length;
    return `<label class="rml-all" data-role="all-row"><span class="rml-all-box"><input type="checkbox" data-role="pick-all-top"${n && n === can.length ? ' checked' : ''}${progress ? ' disabled' : ''}></span>全選 ${can.length} 筆</label>`;
  }

  /** 收款帳戶：銀行代碼 銀行 分行・戶名＋帳號（等寬粗體）。放不下就換行，不截斷 */
  function bankHtml(b) {
    const who = [[b.bank_code, b.bank_name, b.branch].filter(Boolean).join(' '), b.acct_name].filter(Boolean).join('・');
    return `${who ? `<span>${esc(who)}</span>` : ''} ${b.acct_no ? `<b class="remit-no">${esc(b.acct_no)}</b>` : ''}`;
  }

  /** 後端單次最多回 500 列：summary 的待出帳＋已匯款比拿到的列多，就是資料沒有全部顯示 */
  function truncated() {
    const sm = (data && data.summary) || {};
    const total = (Number(sm.pending) || 0) + (Number(sm.paid) || 0);
    return !!(data && Array.isArray(data.rows) && total > data.rows.length);
  }
  function truncatedHtml() {
    return truncated() ? '<p class="rmx-warnbar" data-role="truncated">資料超過 500 筆，僅顯示前 500 筆</p>' : '';
  }

  /** 單位以外的篩選：目前分頁（待出帳／已匯款／全部）→（勾了的話）只看我負責的 →（選了的話）同仁 →（有打字的話）搜尋。「各單位」小計用它 */
  function rowsAllUnits() {
    const inTab = rowsAll().filter((r) => state === 'all' || r.state === state);
    return rowsOfPerson(visibleRows(inTab, mineOnly), who).map(brandRow).filter((r) => matchRow(r, q));
  }
  /** 目前畫面上的列：上面那批裡、下拉選的那個單位 */
  function rowsNow() { return rowsOfUnit(rowsAllUnits(), unit); }

  /** 這個單位有款項的同仁：用後端回的原始列（不是本地剛移出的） */
  const unitPeople = (u, keep) => peopleOf(rowsOfUnit((data && data.rows) || [], u), keep);

  /** 切換單位（下拉與「各單位」小計列共用）：記住選的、重畫；新單位沒有選的那位同仁才回「全部同仁」 */
  function setUnit(u) {
    if (who && !unitPeople(u).some((x) => x.emp === who)) who = '';
    unit = u; writeSaved(unit); render();
  }

  /** 彙整方式＝單位：清單上方列各單位小計，點一列＝把下拉切到那個單位 */
  function unitSumHtml() {
    if (groupBy !== 'unit') return '';
    const list = unitSummary(rowsAllUnits(), unitList(), unit);
    if (!list.length) return '';
    const line = (g) => `<button type="button" class="rmx-usum-row" data-usum="${esc(g.key)}" aria-pressed="${g.key === unit}">${esc(g.label)}・${esc(groupSumText(g))}${g.nAmt ? `（${esc(needAmountNote(g.nAmt))}）` : ''}</button>`;
    return `<div class="rmx-card" data-role="unit-summary"><div class="rmx-usum-h">各單位${truncated() ? '（僅前 500 筆）' : ''}</div><div class="rmx-usum-list">${list.map(line).join('')}</div></div>`;
  }

  /** 有結果不明的單：說明為什麼不能匯出，並給重新載入的按鈕 */
  function unsureHtml() {
    const n = unsureN();
    return n ? `<p class="rmx-warnbar" data-role="unsure-bar">有 ${n} 筆不確定有沒有標記成功，重新載入清單確認前不能匯出。 <button type="button" class="btn btn-secondary" data-act="reload">重新載入清單</button></p>` : '';
  }

  /** 沒有任何一列時的說明（有打字搜尋、有選同仁、各分頁） */
  function emptyText() {
    const name = whoLabel();
    if (q.trim()) return `${unitName()}${name ? ` ${name}` : ''}沒有符合「${q.trim()}」的款項。`;
    if (name) return state === 'paid' ? `${unitName()} ${name} ${monthLabel(month)}沒有已匯款的紀錄。` : `${unitName()} ${name} ${state === 'pending' ? '目前沒有待出帳的款項' : '在這裡沒有款項'}。`;
    return state === 'pending' ? `${unitName()}目前沒有待出帳的單。個人代墊、單位請款簽核完成後、例行款每月 1 號，會自動出現在這裡。` : `${unitName()} ${monthLabel(month)}沒有已匯款的紀錄。`;
  }

  function render() {
    people = unitPeople(unit, who ? { emp: who, name: whoName } : null);
    const rows = rowsNow();
    const segs = groupRows(rows, groupBy === 'unit' ? 'date' : groupBy, { today: todayNow() });   // 單位：清單仍是付款日分段，小計另列在上面
    showSt = state !== 'pending';
    const view = JSON.stringify([state, unit, q, mineOnly, month, who]);
    if (view !== pickedView) { picked.clear(); pickedView = view; }   // 換單位、搜尋、篩選、月份、分頁：清掉，不會標到看不見的單
    const can = rows.filter(pickable);
    showPick = can.length > 0;
    const cols = `<colgroup>${showPick ? '<col class="rml-c-pick">' : ''}<col class="rml-c-pay"><col class="rml-c-exp"><col><col class="rml-c-desc"><col class="rml-c-amt">${showSt ? '<col class="rml-c-st">' : ''}<col class="rml-c-act"></colgroup>`;
    const body = rows.length
      ? `${allRowHtml(can)}<div class="rmx-scroll"><table class="rml-tbl${totalOf(rows) >= 10000000 ? ' is-big' : ''}${showPick ? ' has-pick' : ''}${showSt ? ' has-st' : ''}" data-role="remit-table">${cols}${theadHtml(can)}${segs.map((g) => `<tbody>${segHtml(g)}${g.rows.map(rowHtml).join('')}</tbody>`).join('')}</table></div>`
      : `<div class="rmx-card rml-emptyc"><p class="rmx-empty" data-role="empty">${esc(emptyText())}</p></div>`;
    const before = el.querySelector('.rmx-usum-list');
    const usumTop = before ? before.scrollTop : 0;   // 整塊重畫會讓小計區捲回頂端：先記住
    el.innerHTML = `<div class="rmx-root rml" data-role="remit-root">${headHtml()}${truncatedHtml()}${unsureHtml()}${kpisHtml()}${barHtml()}${sumLineHtml(rows)}${unitSumHtml()}${body}</div>`;
    layout();
    showPicked(usumTop);
  }

  /** 重畫（或視窗換大小）後才量得到的事：部分勾選的全選框、黏住的表頭停在哪、手機固定橫條不擋住最後一筆 */
  function layout() {
    const root = el.querySelector('[data-role="remit-root"]');
    if (!root || !root.style) return;
    const bar = root.querySelector('thead.is-sel');
    const some = !!root.querySelector('[data-role="pick"]:checked');
    [bar && bar.querySelector('[data-role="pick-all"]'), root.querySelector('[data-role="pick-all-top"]')].forEach((all) => { if (all) all.indeterminate = !all.checked && some; });
    root.classList.toggle('has-sel', !!bar);
    root.style.setProperty('--rml-top', `${stickyTop()}px`);
    root.style.setProperty('--rml-tabs', `${bottomInset()}px`);
    root.style.setProperty('--rml-barh', `${bar ? bar.offsetHeight : 0}px`);
  }
  /** 整塊重畫會丟掉焦點：放回原來那個控制項（鍵盤操作） */
  function refocus(sel) {
    const n = el.querySelector(sel);
    if (n && n.focus) n.focus({ preventScroll: true });
  }

  /** 手機上小計區自己捲：重畫後捲回原處，選到的那一列不在框內才挪到看得見。只動框的 scrollTop，不用 scrollIntoView（會連整頁一起捲） */
  function showPicked(top) {
    const box = el.querySelector('.rmx-usum-list');
    const row = box && box.querySelector('[aria-pressed="true"]');
    if (!row) return;
    box.scrollTop = top;
    const a = box.getBoundingClientRect(), b = row.getBoundingClientRect();
    if (b.top < a.top) box.scrollTop -= a.top - b.top;
    else if (b.bottom > a.bottom) box.scrollTop += b.bottom - a.bottom;
  }

  async function load() {
    const my = ++seq;
    if (!data) el.innerHTML = '<div class="rmx-root rml"><div class="rmx-card"><p class="rmx-load">讀取中…</p></div></div>';
    const r = await ctx.api.call('remit', 'apvRemitList', { state: 'all', month });
    if (!alive || my !== seq) return;
    if (!r || !r.ok) {   // 有還沒確認的標記時，給一顆重新載入
      const again = local.size ? '<p class="rmx-empty"><button type="button" class="btn btn-secondary" data-act="reload">重新載入清單</button></p>' : '';
      el.innerHTML = `<div class="rmx-root rml"><div class="rmx-card" data-role="remit-error"><p class="rmx-empty">${esc(errText(r))}</p>${again}</div></div>`;
      return;
    }
    data = r.data;
    local.forEach((m, id) => { if (my > m.since) local.delete(id); });   // 記下結果之後才發出的重讀：以後端資料為準；更早發出的不算數
    picked.clear();   // 重新讀到資料：勾選作廢
    const list = unitsOf(rowsAll(), known);
    known = list.map((u) => ({ unit: u.unit, unit_name: u.unit_name }));
    if (!unitChosen || !list.some((u) => u.unit === unit)) {
      // 預設：記住的單位 → 第一個有待出帳的單位（從首頁「待你出帳」點進來時，只算我負責的）→ 第一個
      unit = pickUnit(unitsOf(visibleRows(rowsAll(), mineOnly), known), unitChosen ? '' : (p.mine === '1' ? '' : readSaved()));
      unitChosen = true;
    }
    render();
  }

  const findRow = (id) => brandRow(rowsAll().find((x) => x.id === id));

  async function onMark(r) {
    const box = domOf(`<div class="stack">
      <p>${esc(r.payee)}　NT$ ${esc(money(r.amount))}</p>
      ${r.self_pay ? '<p class="text-muted">個人代墊：匯到送件同仁的帳戶。</p>' : bankText(r) ? `<p class="remit-bank">${esc(bankText(r))}</p>` : '<p class="text-muted">這家廠商還沒設定帳戶，也可以先標記已匯款。</p>'}
      <div class="field"><label class="field-label" for="remit-pd">匯款日</label><input class="input" id="remit-pd" type="date" max="${maxPaidDate(today)}" value="${today}"></div>
      <div class="field"><label class="field-label" for="remit-note">備註（選填）</label><input class="input" id="remit-note" maxlength="200"></div>
      <p class="field-hint" data-role="dlg-msg"></p></div>`);
    const v = await ctx.ui.dialog({ title: '標記已匯款', body: box, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '確定已匯款', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok' || !alive) return;
    const pd = box.querySelector('#remit-pd').value;
    const bad = checkRemitPaidDate(pd, today);
    if (bad) { ctx.ui.toast(bad, 'warn'); return; }
    ctx.ui.loading(true);
    let res;
    marking++;   // 送出中：這一筆可能正在變成已匯款，這時匯出的檔會被拿去再付一次
    try { res = await ctx.api.call('remit', 'apvRemitMark', { id: r.id, rev: r.rev, paid_date: pd, note: box.querySelector('#remit-note').value.trim() }); } catch (e) { res = null; } finally { marking--; ctx.ui.loading(false); }
    if (!alive) return;
    const kind = markOutcome(res);   // 跟整批同一套判斷
    if (kind === 'dry') { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    if (kind === 'fail' || kind === 'auth') { ctx.ui.toast(errText(res), 'danger'); if (res.error === 'conflict') load(); return; }
    remember(r.id, kind, pd);
    const hint = paidMonthHint(pd, month, today);
    if (kind === 'ok') ctx.ui.toast(`已標記匯款，這張單結案了${hint ? `。${hint}` : ''}`, 'ok');
    else ctx.ui.toast('結果不明，請看重新載入後的狀態', 'warn');
    render();
    load();
  }

  /** 一鍵標記已匯款：確認一次 → 逐筆送既有的 apvRemitMark（各帶自己的 rev）→ 列出結果、重新讀清單 */
  async function onMarkPicked() {
    if (sending) return;
    const rows = rowsNow().filter((r) => pickable(r) && picked.has(r.id));
    if (!rows.length) { ctx.ui.toast('請先勾選要標記的款項', 'warn'); return; }
    sending = true;
    try { await markPicked(rows); } finally {
      sending = false;
      if (progress) { progress = ''; if (alive && data) render(); }
    }
  }

  async function markPicked(rows) {
    const seen = data;
    const noBank = rows.filter((r) => !r.self_pay && !r.bank).length;
    const box = domOf(`<div class="stack">
      <p>共 ${rows.length} 筆，合計 NT$ ${esc(money(totalOf(rows)))}</p>
      ${noBank ? `<p class="remit-due">其中 ${noBank} 筆沒有收款帳戶（照樣可以標記）。</p>` : ''}
      <p class="text-muted">請先在網銀完成匯款或預約匯款；這裡只做記錄，系統不會轉帳。</p>
      <div class="field"><label class="field-label" for="remit-batch-pd">匯款日</label><input class="input" id="remit-batch-pd" type="date" max="${maxPaidDate(today)}" value="${today}"></div>
      <div class="field"><label class="field-label" for="remit-batch-note">備註（選填，套用到每一筆）</label><input class="input" id="remit-batch-note" maxlength="200"></div></div>`);
    const v = await ctx.ui.dialog({ title: '一鍵標記已匯款', body: box, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '確定已匯款', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok' || !alive) return;
    const pd = box.querySelector('#remit-batch-pd').value;
    const bad = checkRemitPaidDate(pd, today);
    if (bad) { ctx.ui.toast(bad, 'warn'); return; }
    if (data !== seen) { ctx.ui.toast('清單剛重新讀取過，請重新勾選', 'warn'); return; }
    const note = box.querySelector('#remit-batch-note').value.trim();

    progress = `送出中 0／${rows.length}`;
    render();
    const pbox = domOf(`<div class="stack"><p data-role="batch-progress">${esc(progress)}</p><p class="text-muted">一筆一筆送，請不要關掉網頁。</p></div>`);
    const shown = ctx.ui.dialog({ title: '標記中…', body: pbox, actions: [] });
    const results = await markBatch(rows,
      async (r) => {
        let res = null;
        try { res = await ctx.api.call('remit', 'apvRemitMark', { id: r.id, rev: r.rev, paid_date: pd, note }); } catch (e) { res = null; }
        const kind = markOutcome(res);
        remember(r.id, kind, pd);   // 這筆一有結果就反映到清單與合計，不等整批送完
        if (alive && (kind === 'ok' || kind === 'unknown')) render();
        return res;
      },
      (i) => {
        if (!alive) return false;   // 已離開這一頁：後面的不送
        progress = `送出中 ${i + 1}／${rows.length}`;
        const line = pbox.querySelector('[data-role="batch-progress"]');
        if (line) line.textContent = progress;
        const btn = el.querySelector('[data-batch="go"]');   // 進度框被關掉時，清單上的按鈕照樣看得到進度
        if (btn) btn.textContent = progress;
        return true;
      });
    if (shown && shown.close) shown.close();
    progress = '';
    if (results[0].kind === 'dry') { ctx.ui.toast('試跑模式，未真的寫入', 'info'); if (alive) render(); return; }
    picked.clear();
    if (alive) { render(); load(); }
    await batchResult(results, paidMonthHint(pd, month, today));
  }

  async function batchResult(results, hint) {
    const of = (kind) => results.filter((x) => x.kind === kind);
    const done = of('ok');
    const why = { fail: (x) => `失敗：${errText(x.res)}`, auth: (x) => `失敗：${errText(x.res)}`, unknown: () => '結果不明，請看重新載入後的狀態', unsent: () => '未送出' };
    const rest = results.filter((x) => x.kind !== 'ok');
    const counts = [['失敗', of('fail').length + of('auth').length], ['結果不明', of('unknown').length], ['未送出', of('unsent').length]]
      .filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n} 筆`).join('、');
    const box = domOf(`<div class="stack" data-role="batch-result">
      <p>成功 ${done.length} 筆，合計 NT$ ${esc(money(totalOf(done.map((x) => x.row))))}${counts ? `；${esc(counts)}` : ''}</p>
      ${hint && done.length ? `<p data-role="month-hint">${esc(hint)}</p>` : ''}
      ${rest.length ? `<ul class="remit-log">${rest.map((x) => `<li data-kind="${x.kind}">${esc(x.row.virtual ? x.row.desc : x.row.id)}　${esc(x.row.payee)}　NT$ ${esc(money(x.row.amount))}　${esc(why[x.kind](x))}</li>`).join('')}</ul>` : ''}</div>`);
    await ctx.ui.dialog({ title: '標記結果', body: box, actions: [{ label: '知道了', value: null, variant: 'primary' }] });
  }

  async function onUnmark(r) {
    const box = domOf(`<div class="stack"><p>${esc(r.payee)}　NT$ ${esc(money(r.amount))}　匯款日 ${esc((r.paid && r.paid.date) || '')}</p>
      <p class="text-muted">取消後這張單回到「待出帳」。已推進損益的金額不會重推、也不會撤回。</p>
      <div class="field"><label class="field-label" for="remit-reason">原因（必填）</label><input class="input" id="remit-reason" maxlength="200"></div></div>`);
    const v = await ctx.ui.dialog({ title: '取消已匯款？', body: box, actions: [{ label: '不要', value: null, variant: 'secondary' }, { label: '確定取消', value: 'ok', variant: 'danger' }] });
    if (v !== 'ok' || !alive) return;
    const reason = box.querySelector('#remit-reason').value.trim();
    if (!reason) { ctx.ui.toast('請寫取消的原因', 'warn'); return; }
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvRemitUnmark', { id: r.id, rev: r.rev, reason }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); return; }
    if (res.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    ctx.ui.toast('已取消，回到待出帳', 'ok');
    load();
  }

  async function onDetail(r) {
    if (r.extra) { onExtraDetail(r); return; }
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvGet', { id: r.id }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); return; }
    const box = domOf(`<div>${detailHtml(brandSender(res.data, r), esc, ctx.fmt)}</div>`);
    box.addEventListener('click', (e) => { const img = e.target && e.target.closest && e.target.closest('img[data-file]'); if (img) showBig(ctx, img.getAttribute('src')); });
    hydrateImages(box);
    await ctx.ui.dialog({ title: `${r.type_name}　${r.id}`, body: box, actions: [{ label: '關閉', value: null, variant: 'primary' }] });
  }

  async function onExtraDetail(r) {
    const line = (k, v) => `<div><span class="text-muted">${esc(k)}</span>　${v}</div>`;
    const logs = (r.log || []).map((l) => `<li>${esc(ctx.fmt.datetime(l.at))}　${esc(l.actor_name)}　${esc(LOG_ZH[l.action] || l.action)}${l.note ? '：' + esc(l.note) : ''}</li>`).join('');
    const box = domOf(`<div class="stack">
      ${line('種類', esc(r.type_name) + (r.kind === 'recur' ? `（${esc(r.recur_id)}，每月自動排入）` : '（手動新增，不經簽核）'))}
      ${line('單位', esc(r.unit_name))}${line('對象', esc(r.payee))}${line('說明', esc(r.desc))}${line('科目', esc(r.category))}
      ${line('金額', r.need_amount ? '待填金額' : esc(money(r.amount)) + ' 元')}${line('付款日', esc(r.date))}
      ${r.pnl_text ? line('損益', pnlLineHtml(r, esc)) : ''}
      ${r.virtual ? '<p class="field-hint">這筆是本月自動排入的例行款，第一次有人操作時才會給單號。</p>' : line('單號', esc(r.id))}
      ${logs ? `<div><span class="text-muted">紀錄</span><ul class="remit-log">${logs}</ul></div>` : ''}</div>`);
    await ctx.ui.dialog({ title: `${r.type_name}　${r.desc}`, body: box, actions: [{ label: '關閉', value: null, variant: 'primary' }] });
  }

  async function withOptions(fn) {
    ctx.ui.loading(true);
    let opts;
    try { opts = await loadOptions(ctx); } finally { ctx.ui.loading(false); }
    if (!opts || !alive) return;
    const saved = await fn(opts);
    if (saved && alive) load();
  }

  function onExport() {
    // 已匯出的檔會被拿去匯款：還沒確定狀態的時候不給匯出
    if (progress || marking) { ctx.ui.toast('正在標記中，等結果出來再匯出', 'warn'); return; }
    if (unsureN()) { ctx.ui.toast('有款項不確定有沒有標記成功，先不能匯出。請先按「重新載入清單」', 'warn'); return; }
    const rows = rowsNow();
    if (!rows.length) { ctx.ui.toast('沒有資料可以匯出', 'warn'); return; }
    const name = whoLabel();
    if (name) ctx.ui.toast(`只匯出 ${name} 目前列出的 ${rows.length} 筆`, 'info');
    else if (q.trim()) ctx.ui.toast(`只匯出目前搜尋到的 ${rows.length} 筆（清掉搜尋框就是整個清單）`, 'info');
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `匯款清單_${unitName() || '單位'}_${name ? `${name}_` : ''}${state === 'pending' ? '待出帳_' + today : month}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /** 一個動作代號 → 做那件事（桌面按鈕、「⋯」選單、手機面板共用這一條，送出的請求與確認步驟都在各自的函式裡，跟以前一樣） */
  function runAct(a, r) {
    if (sending && a !== 'detail') { ctx.ui.toast('正在批次標記，請等結果出來', 'warn'); return; }
    const seen = a === 'mark' && local.get(r.id);   // 手機面板可能是標記前開的（手上是舊的那一列）：看本地記的結果
    if (seen) { ctx.ui.toast(seen.kind === 'ok' ? '這筆剛標記過，清單更新中' : '這筆不確定有沒有標記成功，請先重新載入清單', 'warn'); return; }
    if (a === 'mark') onMark(r);
    else if (a === 'unmark') onUnmark(r);
    else if (a === 'detail') onDetail(r);
    else if (a === 'fill') openFillAmount(ctx, r).then((saved) => { if (saved && alive) load(); });
    else if (a === 'edit') withOptions((opts) => openManualForm(ctx, opts, r));
    else if (a === 'skip' || a === 'delete') openReasonAction(ctx, r, a).then((saved) => { if (saved && alive) load(); });
    else if (a === 'set-bank') onSetBank(r);
  }

  /** 手機：點一列 → 底部面板（平台對話框）列出這筆的資料與所有動作；按哪個動作就跟電腦版按同一顆一樣 */
  async function openPanel(r) {
    const { main, items } = actionsOf(r);
    const ds = todayNow();
    const od = overdueDays(r, ds);
    const kv = (k, v) => `<div class="kv"><span>${esc(k)}</span><span>${v}</span></div>`;
    const accts = r.accountants && r.accountants.length ? r.accountants.map((a) => a.name).join('、') : '還沒設定';
    const acct = r.self_pay ? '同仁代墊' : bankText(r) || (r.extra && r.vendor_inactive ? '廠商帳戶已停用' : '還沒設定帳戶');
    const stat = r.state === 'paid' ? `已匯款 ${esc((r.paid && r.paid.date) || '')}${r.paid && r.paid.by_name ? `（${esc(r.paid.by_name)}）` : ''}` : (od ? `待出帳・<span class="bad">已過 ${od} 天</span>` : '待出帳') + (r.unsure ? '・<span class="bad">結果不明，請先重新載入清單</span>' : '');
    const box = domOf(`<div class="rmx-pn" data-role="remit-panel">
      <div class="big">${r.need_amount ? '待填金額' : `NT$ ${esc(money(r.amount))}`}</div>
      ${kv('請款名稱', esc(r.desc || '—'))}${kv('費用日期', esc(expenseDate(r) || '—'))}${kv(r.date_label === '希望付款日' ? r.date_label : '付款日', esc(payDate(r) || '—'))}${kv('單位', esc(r.unit_name))}${r.sender_unit ? kv(r.type === 'unitpay' ? '費用歸屬' : '代墊', esc(senderUnitText(r))) : ''}${kv('會計', esc(accts))}
      ${kv('來源', esc(r.extra ? SRC_TEXT[r.kind] || r.type_name : r.type_name))}${r.category ? kv('科目', esc(r.category)) : ''}
      ${kv('帳戶', esc(acct))}${kv('狀態', stat)}${r.state === 'paid' && r.pnl_text ? kv('損益', `<span class="${/^(finalized|failed|no_store)$/.test(r.pnl_state || '') ? 'bad' : ''}">${esc(r.pnl_text)}</span>`) : ''}</div>`);
    const actions = [];
    if (main) actions.push({ label: main.text, value: main.act, variant: 'primary' });
    items.forEach((it) => actions.push({ label: it.text, value: it.act, variant: it.danger ? 'danger' : 'secondary' }));
    actions.push({ label: '關閉', value: null, variant: 'secondary' });
    const v = await ctx.ui.dialog({ title: r.payee, body: box, actions });
    if (v && alive) runAct(v, r);
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const chip = t.closest('[data-state]');
    if (chip && chip.classList.contains('rmx-segb')) { state = chip.getAttribute('data-state'); render(); load(); return; }
    const b = t.closest('[data-act]');
    if (!b) {
      if (t.closest('[data-batch]')) { onMarkPicked(); return; }   // 清單層的批次鈕，不是單列動作
      if (t.closest('[data-pick]')) { picked.clear(); render(); refocus(isMobile() ? '[data-role="pick-all-top"]' : '[data-role="pick-all"]'); return; }   // 取消勾選
      if (t.closest('[data-role="filter-toggle"]')) { filterOpen = !filterOpen; render(); refocus('[data-role="filter-toggle"]'); return; }
      const us = t.closest('[data-usum]');
      if (us) {
        setUnit(us.getAttribute('data-usum'));
        const now = el.querySelector('[data-usum][aria-pressed="true"]');   // 整塊重畫後把焦點放回去（鍵盤操作）
        if (now && now.focus) now.focus({ preventScroll: true });
        return;
      }
      // 手機：點一列（不是點在按鈕、選單、輸入框上）開面板
      if (!isMobile() || t.closest('.rmx-dw, button, a, input, select, label')) return;
      const tr = t.closest('[data-role="remit-row"]');
      const row = tr && findRow(tr.getAttribute('data-id'));
      if (row) openPanel(row);
      return;
    }
    const a = b.getAttribute('data-act');
    if (a === 'export') { onExport(); return; }
    if (a === 'reload') { load(); return; }
    if (a === 'add') { withOptions((opts) => openManualForm(ctx, opts, null, unit)); return; }
    const r = findRow(b.getAttribute('data-id'));
    if (!r) return;
    runAct(a, r);
  }
  /** 設定帳戶：廠商已經建好名稱、只是還沒填帳戶（2026-12-08 起可以）→ 打開那家來修改；真的沒有這家才新增 */
  async function onSetBank(r) {
    const key = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
    let v = null;
    try {
      const res = await ctx.api.call('remit', 'apvVendorList', {});
      const list = res && res.ok && res.data && Array.isArray(res.data.vendors) ? res.data.vendors : [];
      v = list.find((x) => x.active && key(x.name) === key(r.vendor_name)) || null;
    } catch (e) { v = null; }
    if (!alive) return;
    const saved = await openVendorForm(ctx, v || { name: r.vendor_name });
    if (saved && alive) load();
  }
  function onPick(t, role) {
    const id = role === 'pick' ? t.getAttribute('data-id') : '';
    const ids = role === 'pick' ? [id] : rowsNow().filter(pickable).map((r) => r.id);
    ids.forEach((x) => { if (t.checked) picked.add(x); else picked.delete(x); });
    render();
    const again = el.querySelector(role === 'pick' ? `[data-role="pick"][data-id="${id}"]` : `[data-role="${role}"]`);   // 整塊重畫後把焦點放回去
    if (again && again.focus) again.focus({ preventScroll: true });
  }
  function onChange(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    const role = t.getAttribute('data-role');
    if (role === 'pick' || role === 'pick-all' || role === 'pick-all-top') { onPick(t, role); return; }
    if (t.getAttribute('data-role') === 'unit') { setUnit(t.value); refocus('#remit-unit'); }
    else if (t.getAttribute('data-role') === 'month') { month = t.value; load(); }
    else if (t.getAttribute('data-role') === 'person') { who = t.value; whoName = (people.find((x) => x.emp === who) || {}).name || ''; render(); refocus('#remit-person'); }   // 同仁：只重畫、不重讀
    else if (t.getAttribute('data-role') === 'mine') { mineOnly = !!t.checked; render(); refocus('#remit-mine'); }
    else if (t.getAttribute('data-role') === 'group') { groupBy = t.value; render(); refocus('#remit-group'); }   // 彙整方式：只重畫、不重讀
  }
  /** 搜尋：每打一個字就重畫清單與合計（只過濾已拿到的列、不送請求），重畫後把游標放回去 */
  function onInput(e) {
    const t = e.target;
    if (!t || !t.getAttribute || t.getAttribute('data-role') !== 'q') return;
    q = t.value;
    const pos = t.selectionStart;
    render();
    restoreSearch(el, 'remit-q', pos);
  }
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('input', onInput);
  stopMenus = trackMenus(el);
  const hasWin = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hasWin) window.addEventListener('resize', layout);
  load();

  return () => {
    alive = false;
    if (hasWin) window.removeEventListener('resize', layout);
    el.removeEventListener('click', onClick);
    el.removeEventListener('change', onChange);
    el.removeEventListener('input', onInput);
    if (stopMenus) stopMenus();
  };
}
