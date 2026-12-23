/**
 * 年度計畫畫面（唯一的分頁）。
 *   兩種看法（工具列左邊切換，只放記憶體，預設總覽）：
 *     全年總覽：一張面板 12 格（本月主軸＋檔期＋其他項目數量），點月份進該月細表；搜尋時其他項目命中的也列出來。
 *     每月細表：下面的電腦總表／手機單月。正在編輯或找回草稿時一定在細表。
 *   電腦：全年總表（左欄＝月份＋本月主軸、W1–W4 四欄、欄頭與月份快速跳轉固定在上方），今年的計畫標出本月並捲到本月。
 *   手機（≤860px）：一次看一個月，上方左右滑的月份列切換。今年的全年總覽（第一次讀好、從細表切回、換到今年）自動捲到本月那一格。
 *   空的項目列收起來（只顯示有內容、正在編輯、或剛按「＋項目」展開的列）；展開狀態只放記憶體。
 *   點格子就地編輯（儲存／取消／修改紀錄；Ctrl／⌘＋Enter 儲存、Esc 取消）；後端以 expected_ver 擋同時改同一格，衝突時兩份並列讓人選。
 *   匯入／匯出的 CSV 規則只在後端（MktPlan.gs）一份，前端不解析、不產生 CSV：匯入把檔案文字整份交給後端先預覽、確認後再寫。
 * 能不能看、能不能改一律用 mktplanMeta 回的 can_view／can_edit，不在前端用權限碼猜。
 */
'use strict';

import {
  ROW_KINDS, WEEKS, TEXT_MAX, DEFAULT_KIND_LABELS,
  keyOf, parseKey, normText, charCount, taipeiNow, weekDays, weekOf, errText, highlight, placeMenu
} from '../lib.js';
import {
  cellName, askDiscard, askConflict, showHistory, showImportPreview, showImportRefused, askNewPlan
} from '../dialogs.js';
import { purgeStash, putDraft, takeDraft } from '../stash.js';

const PAGE_STYLE_ID = 'mp-page-style';

export function mountPlan(el, ctx) {
  const esc = ctx.fmt.esc;
  const call = (action, payload) => ctx.api.call('mktplan', action, payload || {});
  const mq = window.matchMedia('(max-width: 860px)');
  const now = taipeiNow();
  let alive = true;
  let phone = mq.matches;
  let scrollTick = false;
  let reseeding = false;
  let jumpY = null;   // 按月份跳轉後停在哪：人沒再捲動就不改選中的月份（頁尾放不下時，跳到的月份會被判成最後一個月）
  let userMoved = false;   // 等資料的時候使用者自己滑過畫面：讀好後不搶他的位置
  const openDialogs = new Set();

  const st = {
    meta: null,
    kinds: {},          // kind → 中文名（來自 meta.kinds）
    brand: '', year: 0,
    planId: '', plan: null,
    cells: new Map(),
    loaded: false,      // 目前選的計畫資料已讀回
    loadErr: null,
    month: 1,
    view: 'year',       // year＝全年總覽、month＝每月細表
    q: '',
    open: new Set(),    // 使用者自己展開的空項目列 '<月>|<項目>'（只放記憶體，換計畫就清掉）
    ed: null, draft: '', edVer: 0, edErr: '', saving: false
  };

  // 對話框：記著，模組卸載時一起關掉
  const track = (p) => {
    openDialogs.add(p);
    const done = () => openDialogs.delete(p);
    p.then(done, done);
    return p;
  };

  const kindLabel = (kind) => st.kinds[kind] || DEFAULT_KIND_LABELS[kind] || kind;
  const brandName = (b) => { const x = ((st.meta && st.meta.brands) || []).find((y) => y.brand === b); return x ? x.brand_name : b; };
  const txt = (k) => { const c = st.cells.get(k); return c ? (c.text || '') : ''; };
  const nm = (k) => cellName(st.kinds, parseKey(k));
  const canEdit = () => !!(st.meta && st.meta.can_edit);
  const isNow = (m) => !!st.plan && st.plan.year === now.year && m === now.month;
  const dirty = () => !!st.ed && normText(st.draft) !== normText(txt(st.ed));
  const q = () => st.q;
  const $ = (sel) => el.querySelector(sel);

  // ─────────────────────────── 啟動／狀態畫面 ───────────────────────────

  function showCard(html) { el.innerHTML = `<div class="card mp-state" data-role="mp-state">${html}</div>`; }

  async function boot() {
    st.ed = null; st.draft = '';
    showCard('<p class="mp-note">載入中…</p>');
    const r = await call('mktplanMeta', {});
    if (!alive) return;
    if (!r || !r.ok) {
      const forbidden = r && r.error === 'forbidden';
      showCard(`<p class="mp-big-msg" data-role="mp-fail-msg">${esc(forbidden ? errText({ error: 'forbidden', data: { message: '你沒有年度計畫的權限' } }) : '讀取失敗：' + errText(r))}</p>
        ${forbidden ? '' : '<button type="button" class="btn btn-primary" data-a="retry">重試</button>'}`);
      return;
    }
    st.meta = r.data;
    st.kinds = {};
    (st.meta.kinds || []).forEach((k) => { st.kinds[k.kind] = k.label; });
    if (!st.meta.ready) {
      showCard(st.meta.is_admin
        ? `<p class="mp-big-msg" data-role="mp-notready">年度計畫還沒有啟用</p>
           <p>按下去會建立三個資料分頁，並在權限設定補上預設規則（全公司都能看、行銷部門可以改）；重按不會重複。</p>
           <button type="button" class="btn btn-primary" data-a="setup">初始化年度計畫</button>`
        : `<p class="mp-big-msg" data-role="mp-notready">年度計畫還沒有啟用</p><p>請系統管理者先初始化。</p>`);
      return;
    }
    pickDefault();
    buildFrame();
    await loadPlan(true);
  }

  async function setup() {
    ctx.ui.loading(true);
    let r;
    try { r = await call('mktplanSetup', {}); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (r && r.dryrun) { ctx.ui.toast('試跑模式：沒有真的初始化', 'warn'); return; }
    if (r && r.ok) { ctx.ui.toast('年度計畫已初始化', 'ok'); await boot(); } else ctx.ui.toast(errText(r), 'danger');
  }

  // 已啟用後再補預設權限規則（管理者專用，後端 mktplanSetup 只補缺的、可重按）。
  // 只提示、不重畫：正在編輯的那一格、草稿與捲動位置原封不動。
  async function reseed() {
    if (reseeding) return;
    reseeding = true;
    try {
      ctx.ui.loading(true);
      let r;
      try { r = await call('mktplanSetup', {}); } finally { ctx.ui.loading(false); }
      if (!alive) return;
      if (r && r.dryrun) { ctx.ui.toast('試跑模式：沒有真的補上權限', 'warn'); return; }
      if (r && r.ok) {
        const n = r.data && Array.isArray(r.data.permAdded) ? r.data.permAdded.length : 0;   // 後端回 {created, permAdded:[新增的規則編號]}
        ctx.ui.toast(n > 0 ? `已補上 ${n} 條預設權限` : '預設權限都已經有了', 'ok');
      } else ctx.ui.toast(errText(r), 'danger');
    } finally { reseeding = false; }
  }

  async function refreshMeta() {
    const r = await call('mktplanMeta', {});
    if (alive && r && r.ok && r.data && r.data.ready) {
      st.meta = r.data;
      return true;
    }
    return false;
  }

  function planFor(brand, year) { return ((st.meta && st.meta.plans) || []).find((p) => p.brand === brand && Number(p.year) === Number(year)) || null; }

  function pickDefault() {
    const plans = st.meta.plans || [];
    const p = plans.find((x) => Number(x.year) === now.year) || plans[0];
    if (p) select(p.brand, Number(p.year));
    else select(((st.meta.brands || [])[0] || {}).brand || 'mzt', now.year);
  }

  function select(brand, year) {
    st.brand = brand; st.year = Number(year);
    const p = planFor(brand, year);
    st.plan = p; st.planId = p ? p.plan_id : '';
    st.loaded = false; st.loadErr = null;
    st.cells = new Map();
    st.open = new Set();
    st.ed = null; st.draft = ''; st.edErr = '';
  }

  // ─────────────────────────── 外框（工具列＋本體） ───────────────────────────

  function buildFrame() {
    const ed = canEdit();
    el.innerHTML = `<div class="mp-screen">
        <div class="mp-bar">
          <div class="mp-tools">
            <div class="mp-seg" role="group" aria-label="看法"><button type="button" data-a="v-year">全年總覽</button><button type="button" data-a="v-month">每月細表</button></div>
            <select class="input" data-role="brand" aria-label="品牌"></select>
            <select class="input" data-role="year" aria-label="年度"></select>
            <input class="input mp-q" type="search" data-role="q" placeholder="搜尋檔期、聯名…" aria-label="搜尋" autocomplete="off">
            <p class="mp-status" data-role="status"></p>
            <i class="mp-sp"></i>
            <div class="mp-acts">
              ${ed ? '<button type="button" class="btn btn-secondary" data-a="newplan">＋ 新增計畫</button>' : ''}
              <button type="button" class="btn btn-secondary mp-more" data-a="more" aria-label="更多動作" aria-haspopup="menu" aria-expanded="false">⋯</button>
              <div class="mp-menu" data-role="mp-menu" role="menu" hidden>
                ${ed ? '<button type="button" role="menuitem" class="mp-dk" data-a="import">匯入</button>' : ''}
                <button type="button" role="menuitem" class="mp-dk" data-a="export">匯出</button>
                <button type="button" role="menuitem" class="mp-dk" data-a="print">列印</button>
                ${st.meta.is_admin ? '<button type="button" role="menuitem" data-a="reseed" title="只補缺的預設權限規則，已有的不動">補上預設權限</button>' : ''}
                <button type="button" role="menuitem" data-a="reload">重新整理</button>
              </div>
            </div>
          </div>
        </div>
        <div data-role="body"></div>
      </div>
      <div class="mp-print" data-role="print" aria-hidden="true"></div>
      <input type="file" data-role="file" accept=".csv,text/csv,text/plain" hidden>`;
    placeNewPlan();
    syncToolbar();
  }

  // 「＋ 新增計畫」：電腦放在工具列上，手機收進「⋯」（同一顆按鈕搬位置）
  function placeNewPlan() {
    const b = $('[data-a=newplan]');
    const menu = $('[data-role=mp-menu]');
    const more = $('[data-a=more]');
    if (!b || !menu || !more) return;
    if (phone) {
      b.setAttribute('role', 'menuitem');
      menu.insertBefore(b, menu.firstChild);
    } else {
      b.removeAttribute('role');
      more.parentNode.insertBefore(b, more);
    }
  }

  // ─────────────────────────── 「⋯」選單 ───────────────────────────

  const menuOpen = () => { const x = $('[data-role=mp-menu]'); return !!x && !x.hidden; };
  function setMenu(open) {
    const menu = $('[data-role=mp-menu]');
    const btn = $('[data-a=more]');
    if (!menu || !btn) return;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) placeMenu(btn, menu);
  }
  function onDocClick(e) {
    if (!menuOpen()) return;
    if (e.target.closest && e.target.closest('[data-a=more]')) return;
    setMenu(false);
  }
  function onDocKey(e) {
    if (e.key !== 'Escape' || !menuOpen()) return;
    setMenu(false);
    const btn = $('[data-a=more]');
    if (btn) btn.focus();
  }
  function onMenuMove(e) {
    if (!menuOpen()) return;
    if (e && e.target && e.target.nodeType === 1 && e.target.closest('.mp-menu')) return;
    placeMenu($('[data-a=more]'), $('[data-role=mp-menu]'));
  }

  function yearList() {
    const ys = new Set(((st.meta.plans) || []).map((p) => Number(p.year)));
    ys.add(st.year);
    return Array.from(ys).sort((a, b) => b - a);
  }

  function syncToolbar() {
    const bs = $('[data-role=brand]');
    if (!bs) return;
    bs.innerHTML = (st.meta.brands || []).map((b) => `<option value="${esc(b.brand)}">${esc(b.brand_name)}</option>`).join('');
    bs.value = st.brand;
    const ys = $('[data-role=year]');
    ys.innerHTML = yearList().map((y) => `<option value="${y}">${y} 年</option>`).join('');
    ys.value = String(st.year);
    const has = !!st.planId && st.loaded;
    ['year', 'month'].forEach((v) => $(`[data-a=v-${v}]`).setAttribute('aria-pressed', String(st.view === v)));
    ['import', 'export', 'print'].forEach((a) => { const b = $(`[data-a=${a}]`); if (b) b.disabled = !has; });
    const status = $('[data-role=status]');
    if (status) {
      const filled = filledCount();
      status.innerHTML = (canEdit() ? '' : '<b data-role="mp-ro-tag">只能查看（你沒有編輯權限）</b>')
        + (has ? `<span>已填 ${filled} 格</span>` : '');
    }
  }

  function filledCount() {
    let n = 0;
    st.cells.forEach((c) => { if (c.text) n++; });
    return n;
  }

  // ─────────────────────────── 讀計畫 ───────────────────────────

  async function loadPlan(first) {
    const pid = st.planId;
    if (!pid) { draw(); return; }
    st.loaded = false; st.loadErr = null;
    syncToolbar();
    setBody('<div class="card"><p class="mp-note">載入中…</p></div>');
    userMoved = false;
    const y0 = window.scrollY;
    const r = await call('mktplanGet', { plan_id: pid });
    if (!alive || pid !== st.planId) return;
    if (!r || !r.ok) {
      st.loadErr = r || { error: 'x' };
      syncToolbar();
      setBody(`<div class="card mp-state" data-role="mp-fail"><p class="mp-big-msg">讀取失敗：${esc(errText(r))}</p><button type="button" class="btn btn-primary" data-a="retry-plan">重試</button></div>`);
      return;
    }
    st.plan = r.data.plan || st.plan;
    st.cells = new Map();
    (r.data.cells || []).forEach((c) => { st.cells.set(keyOf(c.month, c.kind, c.week), c); });
    st.loaded = true;
    if (first) st.month = isNowPlan() ? now.month : 1;
    const moved = userMoved || Math.abs(window.scrollY - y0) > 1;
    syncToolbar();
    draw();
    if (first && !phone && isNowPlan()) {
      jumpToMonth(now.month);
      requestAnimationFrame(() => { if (alive) jumpToMonth(now.month); });   // 字型、版面晚一點才定下來時再對一次
    }
    restoreDraft();   // 有草稿要找回時會切到細表，下面就不會再捲
    if (first && !moved && !isTyping()) showNowCell();
  }

  function isNowPlan() { return !!st.plan && st.plan.year === now.year; }

  // ─────────────────────────── 畫面 ───────────────────────────

  function setBody(html) { const b = $('[data-role=body]'); if (b) b.innerHTML = html; }

  function hit(m) {
    const x = q().toLowerCase();
    if (!x) return true;
    for (const [k, c] of st.cells) {
      if (k.startsWith(m + '|') && (c.text || '').toLowerCase().includes(x)) return true;
    }
    return false;
  }
  const visibleMonths = () => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter(hit);

  function editorHtml(k) {
    const n = charCount(st.draft);
    // 電腦的浮動框比格子寬、會蓋住右邊鄰格：最上方寫明正在改哪一格。手機的框就在那一列裡，不用加
    const who = phone ? '' : nm(k).replace('月 ', '月・').replace(/ (W\d)$/, '・$1');
    return `<div class="mp-ed" data-role="mp-ed">
      ${who ? `<div class="mp-ed-who" data-role="mp-ed-who">${esc(who)}</div>` : ''}
      <textarea id="mp-ta" rows="1" spellcheck="false" aria-label="${esc(nm(k))}"></textarea>
      <div class="mp-ed-bar">
        <button type="button" class="btn btn-primary" data-a="save" title="Ctrl／⌘＋Enter 儲存"${st.saving ? ' disabled' : ''}>${st.saving ? '儲存中…' : '儲存'}</button>
        <button type="button" class="btn btn-secondary" data-a="cancel" title="Esc 取消"${st.saving ? ' disabled' : ''}>取消</button>
        <button type="button" class="btn mp-link" data-a="hist">修改紀錄</button>
        <span class="mp-cnt${n > TEXT_MAX ? ' over' : ''}" data-role="mp-cnt">${n} / ${TEXT_MAX}</span>
      </div>
      <p class="mp-err" role="alert" data-role="mp-ed-err"${st.edErr ? '' : ' hidden'}>${esc(st.edErr)}</p>
    </div>`;
  }

  function cellHtml(m, kind, w, cls) {
    const k = keyOf(m, kind, w);
    const c = st.cells.get(k) || { text: '', ver: 0 };
    const t = c.text || '';
    // 電腦的編輯框浮在格子上方：原本的字留一份看不見的墊底，列高才不會跳。
    // 編輯框排在墊底前面、不指定 top：就從原本格子的位置開始蓋（本月主軸的月份數字仍看得到）
    if (st.ed === k) return editorHtml(k) + (phone ? '' : `<div class="mp-ghost ${cls || ''}" aria-hidden="true">${esc(t)}</div>`);
    const empty = t ? '' : ' is-empty';
    const tip = c.ver && c.updated_at ? `最後修改：${c.updated_by_name || c.updated_by || ''}　${ctx.fmt.datetime(c.updated_at)}` : '';
    const inner = `<span class="mp-t">${highlight(esc, t, q())}</span>`;
    if (canEdit()) {
      const hint = t ? tip : '點一下新增' + (tip ? '\n' + tip : '');
      return `<button type="button" class="mp-c${empty} ${cls || ''}" data-k="${k}" aria-label="${esc(nm(k))}：${esc(t || '空白')}"${hint ? ` title="${esc(hint)}"` : ''}>${inner}</button>`;
    }
    return `<div class="mp-c ro${empty} ${cls || ''}"${tip ? ` title="${esc(tip)}"` : ''}>${inner}</div>`;
  }

  // ── 空列收合 ──
  const rowHasText = (m, kind) => WEEKS.some((w) => !!txt(keyOf(m, kind, w)));
  const monthHasText = (m) => !!txt(keyOf(m, 'theme', 0)) || ROW_KINDS.some((kind) => rowHasText(m, kind));
  // 有內容、使用者展開過、或正在編輯（含未存草稿、衝突中）的列一定要顯示
  function rowShown(m, kind) {
    if (rowHasText(m, kind) || st.open.has(`${m}|${kind}`)) return true;
    if (!st.ed) return false;
    const loc = parseKey(st.ed);
    return loc.month === m && loc.kind === kind;
  }
  const addRowHtml = (m, kind, cls) => `<button type="button" class="${cls} mp-k-${kind}" data-a="addrow" data-row="${m}|${kind}" aria-label="${m} 月新增${esc(kindLabel(kind))}">＋ ${esc(kindLabel(kind))}</button>`;

  function monthsBarHtml() {
    return `<div class="mp-months" data-role="months" role="group" aria-label="月份">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) =>
      `<button type="button" class="mp-mb${i === st.month ? ' on' : ''}${isNow(i) ? ' now' : ''}${monthHasText(i) ? '' : ' blank'}" data-m="${i}"${hit(i) ? '' : ' disabled'}${isNow(i) ? ` aria-label="${i} 月（本月）"` : ''}${i === st.month ? ' aria-current="true"' : ''}>${i} 月</button>`).join('')}</div>`;
  }

  function monthRowsHtml(m) {
    const shown = ROW_KINDS.filter((kind) => rowShown(m, kind));
    const hidden = canEdit() ? ROW_KINDS.filter((kind) => !rowShown(m, kind)) : [];
    const span = shown.length + (hidden.length ? 1 : 0) || 1;
    const themeEd = st.ed === keyOf(m, 'theme', 0) ? ' has-ed' : '';
    const mo = `<th class="mp-mo" rowspan="${span}" scope="rowgroup"><div class="mp-mo-in${themeEd}"><strong>${m} 月</strong>${isNow(m) ? '<span class="mp-now-tag" data-role="mp-now">本月</span>' : ''}${cellHtml(m, 'theme', 0, 'mp-th')}</div></th>`;
    const adds = `<td class="mp-adds" colspan="5">${hidden.map((kind) => addRowHtml(m, kind, 'mp-add')).join('')}</td>`;
    if (!shown.length) return `<tr class="mp-blank">${mo}${adds}</tr>`;
    const rows = shown.map((kind, i) => `<tr class="mp-k-${kind}${rowHasText(m, kind) ? '' : ' mp-fresh'}">${i ? '' : mo}<th class="mp-k mp-k-${kind}" scope="row">${esc(kindLabel(kind))}</th>${WEEKS.map((w) => `<td class="mp-w${isWk(m, w) ? ' is-wk' : ''}">${cellHtml(m, kind, w)}</td>`).join('')}</tr>`).join('');
    return rows + (hidden.length ? `<tr class="mp-addrow">${adds}</tr>` : '');
  }

  // ── 全年總覽：一張紙 12 格，每格＝主軸＋檔期；搜尋時連其他項目符合的也列出來 ──
  const isWk = (m, w) => isNow(m) && w === weekOf(now.day);
  const wkText = (m, w) => weekDays(st.year, m, w).join('–');
  function yearCellHtml(m) {
    const theme = txt(keyOf(m, 'theme', 0));
    const x = q().toLowerCase();
    const line = (kind, w) => {
      const t = txt(keyOf(m, kind, w));
      const found = !!x && t.toLowerCase().includes(x);
      if (!t || (kind !== 'event' && !found)) return '';
      return `<span class="mp-y-e${isWk(m, w) ? ' is-wk' : ''}${found ? ' is-hit' : ''}"><time>${wkText(m, w)}</time><span>${highlight(esc, t, q())}</span></span>`;
    };
    const lines = ROW_KINDS.map((kind) => WEEKS.map((w) => line(kind, w)).join('')).join('');
    const rest = ROW_KINDS.slice(1).map((kind) => [kind, WEEKS.filter((w) => txt(keyOf(m, kind, w))).length]).filter((r) => r[1]).map(([kind, n]) => `${esc(kindLabel(kind))} ${n}`).join('　');
    const none = !monthHasText(m);
    return `<button type="button" class="mp-y${isNow(m) ? ' is-now' : ''}${none ? ' is-none' : ''}" data-a="openmonth" data-m="${m}"${isNow(m) ? ' aria-current="date"' : ''}>
      <span class="mp-y-h">${m} 月${isNow(m) ? '<span class="mp-now-tag">本月</span>' : ''}</span>
      <span class="mp-y-t${theme ? '' : ' is-empty'}">${none ? '還沒安排' : theme ? highlight(esc, theme, q()) : '未填主軸'}</span>${lines}${rest ? `<span class="mp-y-f">${rest}</span>` : ''}</button>`;
  }

  async function setView(v, m) {
    if (v === st.view && !m) return;   // 按已經選中的那一顆：什麼都不動（編輯中也不問要不要放棄）
    if (!(await leaveEdit())) return;
    st.view = v;
    if (m) st.month = m;
    syncToolbar();   // 載入中或讀取失敗時 draw() 不重畫工具列，選中狀態這裡先換
    draw();
    if (v === 'month' && !phone) jumpToMonth(st.month); else window.scrollTo(0, 0);
    if (v === 'year') showNowCell();
  }

  // ── 手機的全年總覽是 12 格直排：今年的計畫自動捲到本月那一格 ──
  const isTyping = () => { const a = document.activeElement; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'); };
  // 畫面上方固定列蓋到哪（頂列、殼的分頁列都黏在最上面）：量實際高度，字級不同高度不同
  function coveredTop() {
    return ['.m-bar', '[data-role="view-nav"]'].reduce((max, sel) => {
      const bar = document.querySelector(sel);
      if (!bar || !bar.offsetHeight) return max;
      return Math.max(max, (parseFloat(getComputedStyle(bar).top) || 0) + bar.offsetHeight);
    }, 0);
  }
  function scrollToCell(cell) {
    const r = cell.getBoundingClientRect();
    const top = r.top + window.scrollY;
    const tabs = document.querySelector('.m-tabs');
    const bottom = tabs && tabs.offsetHeight ? tabs.getBoundingClientRect().top : window.innerHeight;
    // 1 月本來就在最上面整格看得到：不捲，工具列留在畫面上
    const y = now.month === 1 && top + r.height <= bottom ? 0 : Math.max(0, top - coveredTop() - 8);
    window.scrollTo(0, y);
  }
  function showNowCell() {
    // 模組被藏起來（切到別的功能）時不可以捲：那會捲到別人的畫面
    if (!alive || !phone || st.view !== 'year' || !st.loaded || !isNowPlan() || st.q || el.closest('[hidden]')) return;
    const cell = $(`.mp-y[data-m="${now.month}"]`);
    if (cell) scrollToCell(cell);
  }

  function tableHtml(ms) {
    const head = `<thead><tr><th class="mp-hm">月份與主軸</th><th class="mp-hk">項目</th>${WEEKS.map((w) => `<th class="mp-hw">W${w}<span class="mp-wd">${w < 4 ? `${w * 7 - 6}–${w * 7} 日` : '22 日–月底'}</span></th>`).join('')}</tr></thead>`;
    const cols = '<colgroup><col class="mp-c1"><col class="mp-c2"><col><col><col><col></colgroup>';
    const bodies = ms.map((m) => `<tbody data-m="${m}"${isNow(m) ? ' class="is-now"' : ''}>${monthRowsHtml(m)}</tbody>`).join('');
    return `<table class="mp-tbl" data-role="mp-table">${cols}${head}${bodies}</table>`;
  }

  // 手機：一個項目一張卡，只列有內容（或正在改）的週；其餘的週收成卡片底部的小鈕
  function phoneCardHtml(m, kind) {
    if (!rowShown(m, kind)) return canEdit() ? addRowHtml(m, kind, 'mp-additem') : '';
    const used = WEEKS.filter((w) => !!txt(keyOf(m, kind, w)) || st.ed === keyOf(m, kind, w));
    const rest = canEdit() ? WEEKS.filter((w) => !used.includes(w)) : [];
    const rows = used.map((w) => `<div class="mp-r${st.ed === keyOf(m, kind, w) ? ' is-ed' : ''}"><span>W${w}<span class="mp-wd">${wkText(m, w)}</span></span>${cellHtml(m, kind, w)}</div>`).join('');
    const chips = rest.map((w) => {
      const k = keyOf(m, kind, w);
      return `<button type="button" class="mp-c is-empty mp-chip" data-k="${k}" aria-label="${esc(nm(k))}：空白">＋W${w}</button>`;
    }).join('');
    return `<section class="mp-card mp-k-${kind}"><h3>${esc(kindLabel(kind))}</h3>${rows}${chips ? `<div class="mp-chips">${chips}</div>` : ''}</section>`;
  }

  function phoneHtml(m) {
    const cards = ROW_KINDS.map((kind) => phoneCardHtml(m, kind)).join('');
    return `<div class="mp-pm" data-role="mp-month" data-m="${m}">
      <div class="mp-mtitle${isNow(m) ? ' is-now' : ''}"><span class="mp-mno">${m} 月主軸${isNow(m) ? '（本月）' : ''}</span>${cellHtml(m, 'theme', 0, 'mp-big')}</div>${cards || '<p class="mp-note">這個月還沒有其他內容。</p>'}
      <div class="mp-nav"><button type="button" class="btn btn-secondary" data-a="prev"${m < 2 ? ' disabled' : ''}>上個月</button><button type="button" class="btn btn-secondary" data-a="next"${m > 11 ? ' disabled' : ''}>下個月</button></div></div>`;
  }

  function emptyStateHtml() {
    const plans = (st.meta.plans || []);
    const name = `${esc(brandName(st.brand))} ${st.year} 年`;
    const msg = plans.length ? `${name}還沒有計畫。` : '還沒有任何年度計畫。';
    if (canEdit()) {
      return `<div class="card mp-state" data-role="mp-empty"><p class="mp-big-msg">${msg}</p>
        <p>建好之後是 12 個月的空白表：在全年總覽點月份進到細表，按「＋ ${esc(kindLabel('event'))}」等按鈕，再點要填的那一週；主軸點「未填主軸」就能填。</p>
        <button type="button" class="btn btn-primary" data-a="mk">建立 ${name}計畫</button></div>`;
    }
    return `<div class="card mp-state" data-role="mp-empty"><p class="mp-big-msg">${msg}</p><p>請行銷部同仁先新增。</p></div>`;
  }

  function draw() {
    if (!alive || !st.meta || !$('[data-role=body]')) return;
    const y = window.scrollY;
    if (!st.planId) {
      setBody(emptyStateHtml());
    } else if (!st.loaded) {
      return;   // 載入中或失敗的畫面由 loadPlan 自己放
    } else {
      const ms = visibleMonths();
      if (st.ed) st.view = 'month';   // 正在改（含找回的草稿）一定要看得到
      let inner;
      if (!ms.length) {
        inner = `<div class="mp-none" data-role="mp-nohit">找不到「${esc(q())}」，換個字試試。</div>`;
      } else if (st.view === 'year') {
        inner = `<div class="mp-year" data-role="mp-year">${ms.map(yearCellHtml).join('')}</div>`;
      } else if (phone) {
        if (st.ed) st.month = parseKey(st.ed).month;   // 正在改的那一格一定要看得到（電腦捲到別的月再縮成手機時）
        if (!ms.includes(st.month)) st.month = ms[0];
        inner = phoneHtml(st.month);
      } else {
        inner = tableHtml(ms);
      }
      const oldBar = $('.mp-months');
      const left = oldBar ? oldBar.scrollLeft : 0;
      setBody((st.view === 'year' ? '' : monthsBarHtml()) + inner);
      showMonthInStrip(left);
    }
    buildPrint();
    syncToolbar();
    measure();
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    fillEditor();
    placeEditor();
    autosize();
  }

  // 手機的月份列左右滑：選中的月份要在看得到的範圍（只動月份列自己的 scrollLeft，不捲整頁）
  function showMonthInStrip(left) {
    const bar = $('.mp-months');
    if (!bar || !phone) return;
    bar.scrollLeft = left;
    const on = bar.querySelector('.mp-mb.on');
    if (!on) return;
    if (on.offsetLeft < bar.scrollLeft || on.offsetLeft + on.offsetWidth > bar.scrollLeft + bar.clientWidth) {
      bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
    }
  }

  // 電腦的浮動編輯框：靠右邊放不下就改成對齊格子右緣向左展開，一律不超出表格
  function placeEditor() {
    const box = $('.mp-tbl .mp-ed');
    const table = $('.mp-tbl');
    if (!box || !table || !box.offsetParent) return;
    const t = table.getBoundingClientRect();
    box.style.maxWidth = t.width + 'px';
    box.style.left = '0px';
    const r = box.getBoundingClientRect();
    let left = 0;
    if (r.right > t.right) left = box.offsetParent.getBoundingClientRect().right - r.right;
    if (r.left + left < t.left) left = t.left - r.left;
    box.style.left = Math.round(left) + 'px';
  }

  // 草稿一律用 .value 放進文字框：寫進 innerHTML 的話，開頭的換行會被 HTML 解析器吃掉（B2）
  function fillEditor() {
    const t = $('#mp-ta');
    if (t && st.ed) t.value = st.draft;
  }

  function autosize() {
    const t = $('#mp-ta');
    if (t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
  }

  function focusEditor() {
    const t = $('#mp-ta');
    if (!t) return;
    autosize();
    t.focus();
    try { t.setSelectionRange(t.value.length, t.value.length); } catch (e) { /* 無妨 */ }
    // 靠畫面底部時往上捲一點，讓「儲存」不要被底部分頁列或視窗邊緣蓋住
    const box = $('.mp-ed');
    if (box) {
      const tabs = document.querySelector('.m-tabs');
      const tr = tabs ? tabs.getBoundingClientRect() : null;
      const limit = (tr && tr.height > 0 ? Math.min(tr.top, window.innerHeight) : window.innerHeight) - 8;
      const over = box.getBoundingClientRect().bottom - limit;
      if (over > 0) window.scrollBy(0, over);
    }
  }

  // 固定在上方的東西各佔多高（分頁列、月份列、欄頭），用來算黏住的位置與跳轉的位移
  function stickyOffsets() {
    const nav = document.querySelector('[data-role="view-nav"]');
    const navH = !phone && nav ? nav.offsetHeight : 0;
    const bar = $('.mp-months');
    const barH = !phone && bar ? bar.offsetHeight : 0;
    const head = $('.mp-tbl thead');
    const headH = !phone && head ? head.offsetHeight : 0;
    return { navH, barH, headH };
  }
  function measure() {
    const o = stickyOffsets();
    el.style.setProperty('--mp-nav', o.navH + 'px');
    el.style.setProperty('--mp-bar', o.barH + 'px');
    el.style.setProperty('--mp-head', o.headH + 'px');
  }

  function jumpToMonth(m) {
    const t = $(`tbody[data-m="${m}"]`);
    if (!t) return;
    const o = stickyOffsets();
    const top = t.getBoundingClientRect().top + window.scrollY - (o.navH + o.barH + o.headH) - 2;
    window.scrollTo(0, Math.max(0, top));
    jumpY = window.scrollY;
  }

  function markMonthBar() {
    el.querySelectorAll('.mp-mb').forEach((b) => {
      const on = Number(b.dataset.m) === st.month;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
  }

  function onUserMove() { userMoved = true; }

  function onScroll() {
    if (phone || !st.loaded || scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(() => {
      scrollTick = false;
      if (!alive || phone || (jumpY !== null && Math.abs(window.scrollY - jumpY) < 4)) return;
      const o = stickyOffsets();
      const line = o.navH + o.barH + o.headH + 12;
      let cur = 0;
      const bodies = el.querySelectorAll('tbody[data-m]');
      bodies.forEach((tb) => { if (tb.getBoundingClientRect().top <= line) cur = Number(tb.dataset.m); });
      // 捲到頁尾：最後一個月的上緣到不了欄頭下面，仍算看到最後一個月
      if (bodies.length && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) cur = Number(bodies[bodies.length - 1].dataset.m);
      if (cur && cur !== st.month) { st.month = cur; markMonthBar(); }
    });
  }

  // ─────────────────────────── 沒存的草稿：平台卸載模組時暫放、回來時找回（R3） ───────────────────────────
  // 平台對 keepAlive 模組「切走只藏起來」，保留時間（30 分鐘）一到、或登出，才呼叫 unmount。
  // 改到一半切去別的模組、30 分鐘內回來，文字框原封不動；超過了模組被卸載，沒存的字就暫放起來，下次打開同一份計畫時還給使用者。
  // 暫存的所有讀寫、檢查與不變式都在 ../stash.js（唯一關卡，這裡不直接讀寫瀏覽器儲存區）。
  const uid = () => String((ctx.user && ctx.user.id) || '');

  function stashDraft() {
    if (!st.ed || !st.planId || !dirty()) return;
    putDraft(uid(), { plan: st.planId, k: st.ed, ver: st.edVer, text: st.draft });   // 失敗（瀏覽器拒絕）就算了，不丟例外
  }

  function restoreDraft() {
    if (!alive || st.ed || !canEdit() || !st.loaded) return;
    const s = takeDraft(uid(), st.planId);
    if (!s) return;
    if (normText(s.text) === normText(txt(s.k))) return;   // 已經存進去了（卸載時存檔剛好成功）
    // 還原後一定要看得到、存得了：搜尋條件會把月份濾掉，先清掉並同步搜尋框；手機切到那個月
    if (st.q) {
      st.q = '';
      const qi = $('[data-role=q]');
      if (qi) qi.value = '';
    }
    const loc = parseKey(s.k);
    st.ed = s.k; st.draft = s.text; st.edVer = s.ver; st.edErr = '';
    keepRowOpen(s.k);
    st.month = loc.month;
    draw();
    if (!phone) jumpToMonth(loc.month);
    focusEditor();
    ctx.ui.toast(`已找回上次沒存的內容（${nm(s.k)}），請確認後按儲存`, 'warn');
  }

  // ─────────────────────────── 列印（A4 橫式、12 個月；螢幕上看不到） ───────────────────────────

  function buildPrint() {
    const box = $('[data-role=print]');
    if (!box) return;
    if (!st.plan || !st.loaded) { box.innerHTML = ''; return; }
    const rows = [];
    for (let m = 1; m <= 12; m++) {
      const body = ROW_KINDS.map((kind, i) => {
        const cells = WEEKS.map((w) => txt(keyOf(m, kind, w)));
        const emptyRow = cells.every((c) => !c);
        return `<tr${emptyRow ? ' class="is-empty"' : ''}>${i ? '' : `<th class="mp-pmo" rowspan="4" scope="rowgroup"><b>${m} 月</b>${esc(txt(keyOf(m, 'theme', 0)))}</th>`}<th class="mp-pk" scope="row">${esc(kindLabel(kind))}</th>${cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`;
      }).join('');
      rows.push(`<tbody>${body}</tbody>`);
    }
    box.innerHTML = `<h2>${esc(brandName(st.plan.brand))} ${esc(st.plan.year)} 年度計畫</h2>
      <p class="mp-pmeta">列印時間 ${esc(ctx.fmt.datetime(new Date()))}</p>
      <table class="mp-pt"><thead><tr><th class="mp-pmo">月份與主軸</th><th class="mp-pk">項目</th>${WEEKS.map((w) => `<th>W${w}</th>`).join('')}</tr></thead>${rows.join('')}</table>`;
  }

  function addPageStyle() {
    if (document.getElementById(PAGE_STYLE_ID)) return;
    const s = document.createElement('style');
    s.id = PAGE_STYLE_ID;
    s.textContent = '@page{size:A4 landscape;margin:10mm}';
    document.head.appendChild(s);
  }
  function removePageStyle() {
    const s = document.getElementById(PAGE_STYLE_ID);
    if (s && s.parentNode) s.parentNode.removeChild(s);
  }
  function onBeforePrint() {
    if (el.closest('[hidden]') || !st.loaded) return;
    buildPrint();
    addPageStyle();
  }

  function doPrint() {
    if (!st.loaded) return;
    buildPrint();
    addPageStyle();
    window.print();
  }

  // ─────────────────────────── 編輯 ───────────────────────────

  // 使用者打進文字框的字，除非他自己按「取消」或在提醒視窗選「不儲存」，否則不可以不聲不響地消失。
  // 所有「結束編輯」的路徑都走這三支：leaveEdit（要離開，改過先問）、cancelEdit（按取消）、儲存成功／選保留對方內容（明確的選擇）。
  // 狀態一清掉就重畫，畫面上不會留下一個已經不屬於任何狀態的文字框（B3）。

  // 要離開正在改的這一格：沒改過直接放行，改過先問。true＝可以離開（並已結束編輯狀態）
  async function leaveEdit() {
    if (!st.ed) return true;
    if (st.saving) { ctx.ui.toast('正在儲存，請稍候再操作', 'warn'); return false; }
    if (dirty()) {
      const drop = await track(askDiscard(ctx, nm(st.ed)));
      if (!alive || drop !== 'drop') return false;
      if (st.saving) return false;
    }
    st.ed = null; st.draft = ''; st.edErr = '';
    draw();
    return true;
  }

  async function editCell(k) {
    if (!canEdit() || st.ed === k || st.saving) return;
    if (!(await leaveEdit())) return;
    st.ed = k;
    keepRowOpen(k);
    st.draft = txt(k);
    st.edVer = (st.cells.get(k) || {}).ver || 0;
    st.edErr = '';
    draw();
    focusEditor();
  }

  function keepRowOpen(k) {
    const loc = parseKey(k);
    if (loc.kind !== 'theme') st.open.add(`${loc.month}|${loc.kind}`);
  }

  // 按「＋項目」：展開那一列，讓使用者點某一週填
  function openRow(row) {
    st.open.add(row);
    draw();
    const first = $(`[data-k="${row}|1"]`);
    if (first) first.focus({ preventScroll: true });
  }

  function cancelEdit() {
    if (st.saving) return;   // 已經送出去了：等結果回來再決定，不能讓回應回來時找不到這一格
    const k = st.ed;
    st.ed = null; st.draft = ''; st.edErr = '';
    draw();
    const b = k && $(`[data-k="${k}"]`);
    if (b) b.focus({ preventScroll: true });
  }

  function applyCell(c) {
    if (!c) return;
    st.cells.set(keyOf(c.month, c.kind, c.week), c);
  }

  function showEdErr(msg) {
    st.edErr = msg;
    const p = $('[data-role=mp-ed-err]');
    if (p) { p.textContent = msg; p.hidden = !msg; }
  }

  function setSaveBusy(on) {
    const b = $('[data-a=save]');
    if (b) { b.disabled = on; b.textContent = on ? '儲存中…' : '儲存'; }
    const c = $('[data-a=cancel]');
    if (c) c.disabled = on;
  }

  async function save(forceVer) {
    if (!st.ed || st.saving) return;
    const k = st.ed;
    if (!dirty()) { cancelEdit(); return; }
    const n = charCount(st.draft);
    if (n > TEXT_MAX) { showEdErr(`這一格最多 ${TEXT_MAX} 字，目前 ${n} 字，請刪減後再存。`); return; }
    showEdErr('');
    const loc = parseKey(k);
    const mine = st.draft;
    st.saving = true;
    setSaveBusy(true);
    let r;
    try {
      r = await call('mktplanCellSave', {
        plan_id: st.planId, month: loc.month, kind: loc.kind, week: loc.week,
        text: mine, expected_ver: forceVer === undefined ? st.edVer : forceVer
      });
    } finally {
      st.saving = false;
      if (alive) setSaveBusy(false);
    }
    if (!alive) return;
    if (r && r.dryrun) { if (st.ed === k) ctx.ui.toast('試跑模式：沒有真的儲存', 'warn'); return; }
    if (r && r.ok) {
      applyCell(r.data.cell);   // 後端已經寫了，不管畫面現在在哪都要把新版本記起來
      if (st.ed !== k) { draw(); return; }
      if (normText(st.draft) !== normText(mine)) {
        // 送出之後、回應回來之前又打了字：送出去的那份已存好，後來打的還在文字框裡，改以新版本為基準，等人再按儲存（B1）
        st.edVer = r.data.cell.ver || st.edVer;
        showEdErr('');
        syncToolbar();
        buildPrint();
        ctx.ui.toast('已儲存；儲存期間你又打的字還沒存，請再按一次儲存', 'warn');
        return;
      }
      st.ed = null; st.draft = ''; st.edErr = '';
      draw();
      ctx.ui.toast(r.data.changed === false ? '內容沒有變，沒有新增紀錄' : '已儲存', 'ok');
      const b = $(`[data-k="${k}"]`);
      if (b) b.focus({ preventScroll: true });
      return;
    }
    if (st.ed !== k) return;
    if (r && r.error === 'conflict' && r.data && r.data.current) {
      const cur = r.data.current;
      // 「你寫的」要放文字框現在的內容（含儲存期間又打的字），選「保留目前內容」就是明白放棄這一份
      const choice = await track(askConflict(ctx, { name: nm(k), mine: st.draft, current: cur }));
      if (!alive || st.ed !== k) return;
      if (choice === 'theirs') {
        applyCell(cur);
        st.ed = null; st.draft = ''; st.edErr = '';
        draw();
        ctx.ui.toast('已保留目前內容', 'ok');
        const b = $(`[data-k="${k}"]`);
        if (b) b.focus({ preventScroll: true });
      } else if (choice === 'mine') {
        await save(cur.ver);
      } else {
        showEdErr('這一格剛被別人改過，內容還沒存；你寫的字還在。');
      }
      return;
    }
    // 其他失敗：輸入框原封不動，只顯示原因
    showEdErr(errText(r));
    ctx.ui.toast('沒有存成功：' + errText(r), 'danger');
  }

  async function showHist() {
    const k = st.ed;
    if (!k) return;
    const loc = parseKey(k);
    ctx.ui.loading(true);
    let r;
    try { r = await call('mktplanHistory', { plan_id: st.planId, month: loc.month, kind: loc.kind, week: loc.week }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); return; }
    await track(showHistory(ctx, { name: nm(k), data: r.data }));
  }

  // ─────────────────────────── 換月份／品牌／年度／搜尋 ───────────────────────────

  async function gotoMonth(m, fromNav) {
    if (!(await leaveEdit())) return;
    st.month = m;
    draw();
    if (phone) {
      if (fromNav) { const bar = $('.mp-months'); if (bar) window.scrollTo(0, Math.max(0, bar.getBoundingClientRect().top + window.scrollY - coveredTop() - 8)); }
    } else jumpToMonth(m);
  }

  async function changePlan(brand, year) {
    if (st.saving) { syncToolbar(); return; }
    if (!(await leaveEdit())) { syncToolbar(); return; }
    select(brand, year);
    if (st.planId) await loadPlan(true);
    else { syncToolbar(); draw(); }
  }

  async function onSearch(input) {
    const v = input.value.trim();
    if (st.ed) {
      if (dirty()) {
        input.value = st.q;
        ctx.ui.toast('先儲存或取消正在改的那一格', 'warn');
        return;
      }
      st.ed = null; st.draft = ''; st.edErr = '';
    }
    st.q = v;
    if (v) { const ms = visibleMonths(); if (ms.length && !ms.includes(st.month)) st.month = ms[0]; }
    draw();
  }

  // ─────────────────────────── 新增計畫 ───────────────────────────

  async function createPlan(brand, year) {
    ctx.ui.loading(true);
    let r;
    try { r = await call('mktplanCreate', { brand, year }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (r && r.dryrun) { ctx.ui.toast('試跑模式：沒有真的建立', 'warn'); return; }
    let planId = '';
    if (r && r.ok) { planId = r.data.plan.plan_id; ctx.ui.toast(`已建立 ${brandName(brand)} ${year} 年計畫`, 'ok'); }
    else if (r && r.error === 'exists' && r.data && r.data.plan_id) { planId = r.data.plan_id; ctx.ui.toast('這份計畫已經有了，已切過去', 'warn'); }
    else { ctx.ui.toast(errText(r), 'danger'); return; }
    await refreshMeta();
    const p = (st.meta.plans || []).find((x) => x.plan_id === planId);
    select(p ? p.brand : brand, p ? Number(p.year) : year);
    syncToolbar();
    if (st.planId) await loadPlan(true); else draw();
  }

  async function newPlanDialog() {
    if (st.saving) { ctx.ui.toast('正在儲存，請稍候再新增計畫', 'warn'); return; }   // 先擋，不要先開視窗讓人填完才說不行
    // 先開視窗、確定要建才處理正在改的那一格：按「取消」時編輯中的字原封不動（B3）
    const brand = st.brand || ((st.meta.brands || [])[0] || {}).brand || 'mzt';
    const year = st.year ? Math.min(st.year + (planFor(brand, st.year) ? 1 : 0), 2100) : now.year;
    const v = await askNewPlan(ctx, track, { brands: st.meta.brands || [], brand, year, limits: st.meta.limits });
    if (!alive || !v) return;
    if (!(await leaveEdit())) return;
    await createPlan(v.brand, v.year);
  }

  // ─────────────────────────── 匯入／匯出 ───────────────────────────

  const kb = (n) => Math.max(1, Math.round(n / 1024));

  async function startImport() {
    if (!canEdit() || !st.loaded) return;
    if (!(await leaveEdit())) return;
    draw();
    const f = $('[data-role=file]');
    if (f) { f.value = ''; f.click(); }
  }

  async function onFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file || !st.loaded) return;
    const max = (st.meta.limits || {}).csv_max_bytes || 184320;
    if (file.size > max) {
      await track(showImportRefused(ctx, { title: '檔案太大', message: `這個檔案有 ${kb(file.size)} KB，超過上限 ${kb(max)} KB。` }));
      return;
    }
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch (e) {
      await track(showImportRefused(ctx, { title: '這個檔案不能匯入', message: '檔案不是 UTF-8 編碼（多半是 Big5）。請在 Excel 或試算表另存成「CSV UTF-8」再匯入。' }));
      return;
    }
    await runImport(text, file.name);
  }

  async function runImport(text, fileName) {
    const planId = st.planId;
    for (;;) {
      ctx.ui.loading(true);
      let r;
      try { r = await call('mktplanImport', { plan_id: planId, csv: text, mode: 'preview' }); } finally { ctx.ui.loading(false); }
      if (!alive) return;
      if (r && r.dryrun) { ctx.ui.toast('試跑模式：匯入（連預覽）都不能用', 'warn'); return; }
      if (!r || !r.ok) {
        await track(showImportRefused(ctx, { title: '這個檔案不能匯入', message: errText(r) }));
        return;
      }
      const go = await track(showImportPreview(ctx, { data: r.data, kinds: st.kinds, fileName }));
      if (!alive || go !== 'commit') return;
      const expected = (r.data.changes || []).map((c) => ({ month: c.month, kind: c.kind, week: c.week, ver: c.ver }));
      ctx.ui.loading(true);
      let w;
      try { w = await call('mktplanImport', { plan_id: planId, csv: text, mode: 'commit', expected }); } finally { ctx.ui.loading(false); }
      if (!alive) return;
      if (w && w.ok) {
        ctx.ui.toast(`已匯入 ${w.data.written} 格`, 'ok');
        await loadPlan(false);
        return;
      }
      if (w && w.error === 'conflict' && w.data && Array.isArray(w.data.conflicts)) {
        const lines = w.data.conflicts.map((c) => `${cellName(st.kinds, c)}：${c.reason === 'not_in_preview' ? '預覽之後這一格出現了新的差異' : '預覽之後有人改過這一格'}`);
        const again = await track(showImportRefused(ctx, {
          title: '沒有匯入：資料在你預覽之後被改了',
          message: `有 ${lines.length} 格在你預覽之後被別人改過。為了不蓋掉他們的字，整批都沒有寫入。`,
          lines, retry: true
        }));
        if (!alive) return;
        if (again === 'retry') continue;
        await loadPlan(false);
        return;
      }
      await track(showImportRefused(ctx, { title: '沒有匯入', message: errText(w) }));
      return;
    }
  }

  function download(name, csv) {
    // 後端回的 csv 已經帶 BOM（U+FEFF）與 CRLF，這裡不再加
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { if (a.parentNode) a.parentNode.removeChild(a); URL.revokeObjectURL(url); }, 1000);
  }

  async function doExport() {
    if (!st.loaded) return;
    ctx.ui.loading(true);
    let r;
    try { r = await call('mktplanGet', { plan_id: st.planId, format: 'csv' }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (r && r.ok && typeof r.data.csv === 'string') {
      download(r.data.filename || `年度計畫-${st.planId}.csv`, r.data.csv);
      ctx.ui.toast('已匯出，檔案可以用 Excel 開（UTF-8）', 'ok');
    } else ctx.ui.toast(errText(r), 'danger');
  }

  async function reload() {
    if (!(await leaveEdit())) return;
    await refreshMeta();
    const p = planFor(st.brand, st.year);
    st.plan = p; st.planId = p ? p.plan_id : '';
    syncToolbar();
    if (st.planId) await loadPlan(false); else draw();
  }

  // ─────────────────────────── 事件 ───────────────────────────

  async function onClick(e) {
    const b = e.target.closest ? e.target.closest('button') : null;
    if (!b || !el.contains(b) || b.disabled) return;
    const a = b.dataset.a;
    if (a === 'more') { setMenu(!menuOpen()); return; }
    if (b.closest('.mp-menu')) setMenu(false);
    if (b.dataset.k) { await editCell(b.dataset.k); return; }
    if (b.dataset.m && b.classList.contains('mp-mb')) { await gotoMonth(Number(b.dataset.m), false); return; }
    switch (a) {
      case 'v-year': await setView('year'); break;
      case 'v-month': await setView('month'); break;
      case 'openmonth': await setView('month', Number(b.dataset.m)); break;
      case 'addrow': openRow(b.dataset.row); break;
      case 'retry': await boot(); break;
      case 'retry-plan': await loadPlan(true); break;
      case 'setup': await setup(); break;
      case 'reseed': await reseed(); break;
      case 'save': await save(); break;
      case 'cancel': cancelEdit(); break;
      case 'hist': await showHist(); break;
      case 'prev': await gotoMonth(st.month - 1, true); break;
      case 'next': await gotoMonth(st.month + 1, true); break;
      case 'mk': if (!(await leaveEdit())) break; await createPlan(st.brand, st.year); break;
      case 'newplan': await newPlanDialog(); break;
      case 'import': await startImport(); break;
      case 'export': await doExport(); break;
      case 'print': doPrint(); break;
      case 'reload': await reload(); break;
      default: break;
    }
  }

  function onInput(e) {
    const t = e.target;
    if (t.id === 'mp-ta') {
      st.draft = t.value;
      autosize();
      const n = charCount(st.draft);
      const c = $('[data-role=mp-cnt]');
      if (c) { c.textContent = `${n} / ${TEXT_MAX}`; c.classList.toggle('over', n > TEXT_MAX); }
    } else if (t.dataset && t.dataset.role === 'q') {
      onSearch(t);
    }
  }

  function onChange(e) {
    const t = e.target;
    const role = t.dataset && t.dataset.role;
    if (role === 'brand' || role === 'year') {
      const brand = $('[data-role=brand]').value;
      const year = Number($('[data-role=year]').value);
      changePlan(brand, year);
    } else if (role === 'file') {
      onFile(t);
    }
  }

  function onKeydown(e) {
    if (e.target.id !== 'mp-ta') return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
  }

  function onBeforeUnload(e) {
    if (dirty()) { e.preventDefault(); e.returnValue = ''; }
  }

  function onMq() { phone = mq.matches; setMenu(false); placeNewPlan(); draw(); }
  function onResize() { measure(); placeEditor(); }

  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('keydown', onKeydown);
  mq.addEventListener('change', onMq);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('touchmove', onUserMove, { passive: true });
  window.addEventListener('wheel', onUserMove, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('resize', onMenuMove);
  window.addEventListener('scroll', onMenuMove, true);
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKey);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('afterprint', removePageStyle);

  purgeStash(uid());   // 一進來就清掉不屬於這個人的、過期的、格式壞的暫存（就算他沒有編輯權、沒有計畫也一樣）
  boot();

  return function unmount() {
    try { stashDraft(); } catch (e) { /* 暫放失敗不可以讓卸載壞掉 */ }
    alive = false;
    el.removeEventListener('click', onClick);
    el.removeEventListener('input', onInput);
    el.removeEventListener('change', onChange);
    el.removeEventListener('keydown', onKeydown);
    mq.removeEventListener('change', onMq);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('touchmove', onUserMove);
    window.removeEventListener('wheel', onUserMove);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('resize', onMenuMove);
    window.removeEventListener('scroll', onMenuMove, true);
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onDocKey);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('beforeprint', onBeforePrint);
    window.removeEventListener('afterprint', removePageStyle);
    removePageStyle();
    openDialogs.forEach((p) => { try { p.close(null); } catch (e) { /* 已關 */ } });
    openDialogs.clear();
  };
}
