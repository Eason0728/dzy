/**
 * 年度計畫畫面（唯一的分頁）。
 *   電腦：全年總表（月份＋本月主軸跨四列、W1–W4 四欄、欄頭與月份快速跳轉固定在上方），今年的計畫標出本月並捲到本月。
 *   手機（≤860px）：一次看一個月，上方點月份切換。
 *   點格子就地編輯（儲存／取消／修改紀錄；Ctrl／⌘＋Enter 儲存、Esc 取消）；後端以 expected_ver 擋同時改同一格，衝突時兩份並列讓人選。
 *   匯入／匯出的 CSV 規則只在後端（MktPlan.gs）一份，前端不解析、不產生 CSV：匯入把檔案文字整份交給後端先預覽、確認後再寫。
 * 能不能看、能不能改一律用 mktplanMeta 回的 can_view／can_edit，不在前端用權限碼猜。
 */
'use strict';

import {
  ROW_KINDS, WEEKS, TEXT_MAX, DEFAULT_KIND_LABELS,
  keyOf, parseKey, normText, charCount, taipeiNow, errText, highlight
} from '../lib.js';
import {
  cellName, askDiscard, askConflict, showHistory, showImportPreview, showImportRefused, askNewPlan
} from '../dialogs.js';

const PAGE_STYLE_ID = 'mp-page-style';
const STASH_KEY = 'dzy.mktplan.draft';          // sessionStorage：模組被平台卸載（切走超過保留時間、登出）時，沒存的草稿暫放這裡
const STASH_TTL_MS = 12 * 60 * 60 * 1000;

export function mountPlan(el, ctx) {
  const esc = ctx.fmt.esc;
  const call = (action, payload) => ctx.api.call('mktplan', action, payload || {});
  const mq = window.matchMedia('(max-width: 860px)');
  const now = taipeiNow();
  let alive = true;
  let phone = mq.matches;
  let scrollTick = false;
  let jumpY = null;   // 按月份跳轉後停在哪：人沒再捲動就不改選中的月份（頁尾放不下時，跳到的月份會被判成最後一個月）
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
    q: '',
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
           <p>按下去會建立三個資料分頁，並在權限設定補上行銷部門的預設規則；重按不會重複。</p>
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
    st.ed = null; st.draft = ''; st.edErr = '';
  }

  // ─────────────────────────── 外框（工具列＋本體） ───────────────────────────

  function buildFrame() {
    const ed = canEdit();
    el.innerHTML = `<div class="mp-screen">
        <div class="card mp-bar">
          <div class="mp-tools">
            <select class="input" data-role="brand" aria-label="品牌"></select>
            <select class="input" data-role="year" aria-label="年度"></select>
            <input class="input mp-q" type="search" data-role="q" placeholder="搜尋檔期、聯名…" aria-label="搜尋" autocomplete="off">
            <i class="mp-sp"></i>
            ${ed ? '<button type="button" class="btn btn-secondary" data-a="newplan">＋ 新增計畫</button>' : ''}
            ${ed ? '<button type="button" class="btn btn-secondary mp-dk" data-a="import">匯入</button>' : ''}
            <button type="button" class="btn btn-secondary mp-dk" data-a="export">匯出</button>
            <button type="button" class="btn btn-secondary mp-dk" data-a="print">列印</button>
            <button type="button" class="btn btn-secondary" data-a="reload">重新整理</button>
          </div>
          <p class="mp-status" data-role="status"></p>
        </div>
        <div data-role="body"></div>
      </div>
      <div class="mp-print" data-role="print" aria-hidden="true"></div>
      <input type="file" data-role="file" accept=".csv,text/csv,text/plain" hidden>`;
    syncToolbar();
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
    ['import', 'export', 'print'].forEach((a) => { const b = $(`[data-a=${a}]`); if (b) b.disabled = !has; });
    const status = $('[data-role=status]');
    if (status) {
      const filled = filledCount();
      status.innerHTML = (canEdit() ? '點格子就能修改' : '<b data-role="mp-ro-tag">只能查看</b>（你沒有編輯權限）')
        + (has ? `　已填 ${filled} 格` : '');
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
    syncToolbar();
    draw();
    if (first && !phone && isNowPlan()) {
      jumpToMonth(now.month);
      requestAnimationFrame(() => { if (alive) jumpToMonth(now.month); });   // 字型、版面晚一點才定下來時再對一次
    }
    restoreDraft();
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
    return `<div class="mp-ed" data-role="mp-ed">
      <textarea id="mp-ta" rows="1" spellcheck="false" aria-label="${esc(nm(k))}"></textarea>
      <div class="mp-ed-bar">
        <button type="button" class="btn btn-primary" data-a="save" title="Ctrl／⌘＋Enter 儲存">儲存</button>
        <button type="button" class="btn btn-secondary" data-a="cancel" title="Esc 取消">取消</button>
        <button type="button" class="btn btn-secondary" data-a="hist">修改紀錄</button>
        <span class="mp-cnt${n > TEXT_MAX ? ' over' : ''}" data-role="mp-cnt">${n} / ${TEXT_MAX}</span>
      </div>
      <p class="mp-err" role="alert" data-role="mp-ed-err"${st.edErr ? '' : ' hidden'}>${esc(st.edErr)}</p>
    </div>`;
  }

  function cellHtml(m, kind, w, cls) {
    const k = keyOf(m, kind, w);
    if (st.ed === k) return editorHtml(k);
    const c = st.cells.get(k) || { text: '', ver: 0 };
    const t = c.text || '';
    const empty = t ? '' : ' is-empty';
    const tip = c.ver && c.updated_at ? `最後修改：${c.updated_by_name || c.updated_by || ''}　${ctx.fmt.datetime(c.updated_at)}` : '';
    if (canEdit()) {
      return `<button type="button" class="mp-c${empty} ${cls || ''}" data-k="${k}" aria-label="${esc(nm(k))}：${esc(t || '空白')}"${tip ? ` title="${esc(tip)}"` : ''}>${highlight(esc, t, q())}</button>`;
    }
    return `<div class="mp-c ro${empty} ${cls || ''}"${tip ? ` title="${esc(tip)}"` : ''}>${highlight(esc, t, q())}</div>`;
  }

  function monthsBarHtml() {
    return `<div class="mp-months" data-role="months" role="group" aria-label="月份">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) =>
      `<button type="button" class="mp-mb${i === st.month ? ' on' : ''}${isNow(i) ? ' now' : ''}" data-m="${i}"${hit(i) ? '' : ' disabled'}${isNow(i) ? ` aria-label="${i} 月（本月）"` : ''}${i === st.month ? ' aria-current="true"' : ''}>${i} 月</button>`).join('')}</div>`;
  }

  function tableHtml(ms) {
    const head = `<thead><tr><th>月份與主軸</th><th>項目</th>${WEEKS.map((w) => `<th>W${w}</th>`).join('')}</tr></thead>`;
    const cols = '<colgroup><col class="mp-c1"><col class="mp-c2"><col><col><col><col></colgroup>';
    const bodies = ms.map((m) => `<tbody data-m="${m}"${isNow(m) ? ' class="is-now"' : ''}>${ROW_KINDS.map((kind, i) => `<tr>${i ? '' :
      `<th class="mp-mo" rowspan="4" scope="rowgroup"><div class="mp-mo-in"><strong>${m} 月</strong>${isNow(m) ? '<span class="mp-now-tag" data-role="mp-now">本月</span>' : ''}${cellHtml(m, 'theme', 0, 'mp-th')}</div></th>`
    }<th class="mp-k mp-${kind}" scope="row">${esc(kindLabel(kind))}</th>${WEEKS.map((w) => `<td class="mp-${kind}">${cellHtml(m, kind, w)}</td>`).join('')}</tr>`).join('')}</tbody>`).join('');
    return `<table class="mp-tbl" data-role="mp-table">${cols}${head}${bodies}</table>`;
  }

  function phoneHtml(m) {
    return `<div class="mp-pm" data-role="mp-month" data-m="${m}"><h3>${m} 月主軸</h3>${cellHtml(m, 'theme', 0, 'mp-big')}${ROW_KINDS.map((kind) =>
      `<h3>${esc(kindLabel(kind))}</h3><div class="mp-list mp-${kind}">${WEEKS.map((w) => `<div class="mp-r"><span>W${w}</span>${cellHtml(m, kind, w)}</div>`).join('')}</div>`).join('')}
      <div class="mp-nav"><button type="button" class="btn btn-secondary" data-a="prev"${m < 2 ? ' disabled' : ''}>上個月</button><button type="button" class="btn btn-secondary" data-a="next"${m > 11 ? ' disabled' : ''}>下個月</button></div></div>`;
  }

  function emptyStateHtml() {
    const plans = (st.meta.plans || []);
    const name = `${esc(brandName(st.brand))} ${st.year} 年`;
    const msg = plans.length ? `${name}還沒有計畫。` : '還沒有任何年度計畫。';
    if (canEdit()) {
      return `<div class="card mp-state" data-role="mp-empty"><p class="mp-big-msg">${msg}</p>
        <p>建好之後是 12 個月的空白表，直接點格子就能填。</p>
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
      let inner;
      if (!ms.length) {
        inner = `<div class="mp-none" data-role="mp-nohit">找不到「${esc(q())}」，換個字試試。</div>`;
      } else if (phone) {
        if (st.ed) st.month = parseKey(st.ed).month;   // 正在改的那一格一定要看得到（電腦捲到別的月再縮成手機時）
        if (!ms.includes(st.month)) st.month = ms[0];
        inner = phoneHtml(st.month);
      } else {
        inner = tableHtml(ms);
      }
      setBody(monthsBarHtml() + inner);
    }
    buildPrint();
    syncToolbar();
    measure();
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    fillEditor();
    autosize();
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
  // 改到一半切去別的模組、30 分鐘內回來，文字框原封不動；超過了模組被卸載，沒存的字就在這裡放進 sessionStorage，下次打開同一份計畫時還給使用者。
  const uid = () => String((ctx.user && ctx.user.id) || '');

  function stashDraft() {
    if (!st.ed || !st.planId || !dirty() || !uid()) return;
    try {
      sessionStorage.setItem(STASH_KEY, JSON.stringify({ u: uid(), plan: st.planId, k: st.ed, ver: st.edVer, text: st.draft, at: Date.now() }));
    } catch (e) { /* 沒有 sessionStorage 就算了 */ }
  }

  // 讀暫存：不是目前這個人的、過期的、格式壞掉的，當場刪掉（內容可能是還沒公布的計畫，不留在瀏覽器裡）。
  // 只有「同一個人」的才保留；同一人登出再登入要找得回，所以登出時不清。
  function readStash(drop) {
    let raw = null;
    try { raw = sessionStorage.getItem(STASH_KEY); } catch (e) { return null; }
    if (raw === null) return null;
    let s = null;
    try { s = JSON.parse(raw); } catch (e) { s = null; }
    const valid = !!s && typeof s === 'object' && typeof s.text === 'string' && typeof s.k === 'string' && s.k
      && typeof s.plan === 'string' && typeof s.u === 'string' && Date.now() - Number(s.at) < STASH_TTL_MS && Date.now() - Number(s.at) > -60000;
    if (!valid || !uid() || s.u !== uid()) {
      try { sessionStorage.removeItem(STASH_KEY); } catch (e) { /* 無妨 */ }
      return null;
    }
    if (drop) { try { sessionStorage.removeItem(STASH_KEY); } catch (e) { /* 無妨 */ } }
    return s;
  }

  function takeStash() {
    const s = readStash(false);
    if (!s || s.plan !== st.planId) return null;   // 同一人但是別份計畫：留著，等他打開那一份
    try { sessionStorage.removeItem(STASH_KEY); } catch (e) { /* 無妨 */ }
    return s;
  }

  function restoreDraft() {
    if (!alive || st.ed || !canEdit() || !st.loaded) return;
    const s = takeStash();
    if (!s) return;
    const loc = parseKey(s.k);
    if (!(loc.month >= 1 && loc.month <= 12) || !(loc.kind === 'theme' || ROW_KINDS.includes(loc.kind))) return;
    if (normText(s.text) === normText(txt(s.k))) return;   // 已經存進去了（卸載時存檔剛好成功）
    st.ed = s.k; st.draft = s.text; st.edVer = Number(s.ver) || 0; st.edErr = '';
    if (phone) st.month = loc.month;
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
    st.draft = txt(k);
    st.edVer = (st.cells.get(k) || {}).ver || 0;
    st.edErr = '';
    draw();
    focusEditor();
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
      if (fromNav) { const bar = $('.mp-months'); if (bar) window.scrollTo(0, Math.max(0, bar.getBoundingClientRect().top + window.scrollY - 60)); }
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
    if (b.dataset.k) { await editCell(b.dataset.k); return; }
    if (b.dataset.m && b.classList.contains('mp-mb')) { await gotoMonth(Number(b.dataset.m), false); return; }
    switch (a) {
      case 'retry': await boot(); break;
      case 'retry-plan': await loadPlan(true); break;
      case 'setup': await setup(); break;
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

  function onMq() { phone = mq.matches; draw(); }

  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('keydown', onKeydown);
  mq.addEventListener('change', onMq);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', measure);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('afterprint', removePageStyle);

  readStash(false);   // 一進來就清掉不屬於這個人的暫存（就算他沒有編輯權、沒有計畫也一樣）
  boot();

  return function unmount() {
    stashDraft();
    alive = false;
    el.removeEventListener('click', onClick);
    el.removeEventListener('input', onInput);
    el.removeEventListener('change', onChange);
    el.removeEventListener('keydown', onKeydown);
    mq.removeEventListener('change', onMq);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', measure);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('beforeprint', onBeforePrint);
    window.removeEventListener('afterprint', removePageStyle);
    removePageStyle();
    openDialogs.forEach((p) => { try { p.close(null); } catch (e) { /* 已關 */ } });
    openDialogs.clear();
  };
}
