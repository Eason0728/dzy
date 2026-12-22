/**
 * 巡檢紀錄：清單（篩門市、月份）→ 點一筆看報告（分數、各表分數、缺失清單與照片、加分項）。
 * 看得到哪些店一律後端判：店長、區經理只看自己店；品牌總監、區督導看自己品牌；營運部看全部。
 * 網址 #/inspection/list?id=<巡檢編號> 直接開報告。
 */
'use strict';

import { defaultForms } from '../questions.js';
import { deficiencies, computeAll } from '../scoring.js';
import { errText, gradeTag, r1, hydratePhotos, todayStr, menuHtml, trackMenus } from '../lib.js';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const LOW = 80;   // 分數低於 80 紅字（同稽核 scoreTier 的 <80 紅）

/** 'YYYY-MM-DD' → '12/19（六）'；withYear 時 '2026/12/19（六）'（月份沒篩、可能跨年） */
export function dateLabel(d, withYear) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''));
  if (!m) return String(d || '');
  const wd = WEEK[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  return (withYear ? m[1] + '/' : '') + m[2] + '/' + m[3] + '（' + wd + '）';
}
/** 清單摘要四格要的數字（只用清單資料算：本月幾次、平均、最低、缺失）。沒有營運總分的筆不進平均與最低 */
export function listSummary(items) {
  const scored = items.filter((x) => typeof x.summary.operationalScore === 'number');
  const avg = scored.length ? Math.round(scored.reduce((s, x) => s + x.summary.operationalScore, 0) / scored.length * 10) / 10 : null;
  let low = null;
  scored.forEach((x) => { if (!low || x.summary.operationalScore < low.summary.operationalScore) low = x; });
  return { count: items.length, stores: new Set(items.map((x) => x.unit)).size, avg, low, defects: items.reduce((s, x) => s + (Number(x.summary.defects) || 0), 0) };
}
const formScore = (x, id) => { const f = (x.summary.forms || []).find((q) => q && q.id === id); return f && typeof f.score === 'number' ? f.score : null; };
/** 面板摘要一行：經營評鑑分數（單獨計分）與照片數；用清單已有的欄位，不多打請求（改版前表格有這兩欄） */
export function sumLine(x) {
  const ms = x.summary && typeof x.summary.managementScore === 'number' ? r1(x.summary.managementScore) + ' 分' + (x.summary.managementGrade ? '（' + x.summary.managementGrade + '）' : '') : '未評';
  return `經營評鑑 ${ms}・照片 ${Number(x.photo_count) || 0} 張`;
}
const lowCls = (n) => (typeof n === 'number' && n < LOW ? ' ipl-low' : '');

export function mountList(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let me = null;
  const st = { unit: '', month: todayStr().slice(0, 7), sel: '' };   // 月份預設本月（原型）；清空＝全部月份
  let items = [];
  let more = false;
  let panelToken = 0;
  const detailCache = new Map();   // 巡檢編號 → inspGet 回的整筆（點了才讀、讀過不重讀）
  let stopMenus = null;
  let docOn = false;
  let loadSeq = 0;   // 連續換篩選時只認最後一次的回應（先送的晚回來不蓋掉後送的）

  el.innerHTML = '<p class="ip-note">載入中…</p>';
  (async () => {
    const r = await ctx.api.call('inspection', 'inspMe', {});
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card"><p>${esc(errText(r))}</p></div>`; return; }
    me = r.data;
    if (!me.ready) { renderNotReady(); return; }
    if (ctx.params && ctx.params.id) renderDetail(ctx.params.id); else renderList();
  })();

  function renderNotReady() {
    el.innerHTML = `<div class="card"><p>${esc(errText({ error: 'not_inited' }))}</p>
      ${me.is_admin ? '<button class="btn btn-primary" data-act="setup">初始化營運巡檢</button><p class="ip-note">會建立巡檢資料表，並在權限設定補上預設規則（營運部、品牌總監、區督導、區經理、店長）。</p>' : ''}</div>`;
    const b = el.querySelector('[data-act=setup]');
    if (b) b.onclick = async () => {
      ctx.ui.loading(true);
      let r;
      try { r = await ctx.api.call('inspection', 'inspSetup', {}); } finally { ctx.ui.loading(false); }
      if (r && r.ok && !r.dryrun) { ctx.ui.toast('營運巡檢已初始化', 'success'); me.ready = true; renderList(); } else if (r && r.dryrun) ctx.ui.toast('試跑模式：沒有真的初始化', 'info'); else ctx.ui.toast(errText(r), 'error');
    };
  }

  function unitOpts() {
    const groups = {};
    (me.stores || []).forEach((s) => { (groups[s.brand_name] = groups[s.brand_name] || []).push(s); });
    return '<option value="">全部門市</option>' + Object.keys(groups).map((b) => `<optgroup label="${esc(b)}">` +
      groups[b].map((s) => `<option value="${esc(s.unit)}"${st.unit === s.unit ? ' selected' : ''}>${esc(s.name)}</option>`).join('') + '</optgroup>').join('');
  }

  function renderList() {
    el.classList.add('ipx-wide');
    if (!(me.stores || []).length) { el.innerHTML = '<div class="card"><p>你目前沒有可以查看的門市巡檢。</p></div>'; return; }
    el.innerHTML = `<div class="ipx-root ipl-root" data-role="ipl-root" data-panel="0">
      <div class="ipx-bar ipl-bar">
        <span class="ipx-selw"><select class="ipx-sel" data-role="unit" aria-label="門市">${unitOpts()}</select></span>
        <input class="ipx-month" type="month" data-role="month" aria-label="月份" value="${esc(st.month)}">
        <button type="button" class="ipx-link ipl-allm${st.month ? '' : ' is-on'}" data-act="all-months" data-role="all-months" aria-pressed="${st.month ? 'false' : 'true'}">全部月份</button>
        <span class="ipx-sp ipl-sp"></span>
        ${me.can_do ? '<button type="button" class="btn btn-primary ipx-add" data-act="new">＋ 新增巡檢</button>' : ''}
      </div>
      <div data-role="body"><p class="ipl-load">載入中…</p></div></div>`;
    el.querySelector('[data-role=unit]').onchange = (e) => { st.unit = e.target.value; st.sel = ''; loadRows(); };
    el.querySelector('[data-role=month]').onchange = (e) => { st.month = e.target.value; st.sel = ''; syncMonthUi(); loadRows(); };
    el.querySelector('[data-role=all-months]').onclick = () => showAllMonths();
    const nb = el.querySelector('[data-act=new]');
    if (nb) nb.onclick = () => ctx.nav('fill', {});
    if (stopMenus) stopMenus();
    stopMenus = trackMenus(el);
    loadRows();
  }

  /** 「全部月份」：把月份清空（month 空＝後端回全部；跟改版前預設相同的請求）。已經是全部月份就不重送 */
  function showAllMonths() {
    if (!st.month) return;
    st.month = ''; st.sel = '';
    syncMonthUi();
    loadRows();
  }
  /** 月份輸入框、「全部月份」按鈕的狀態跟 st.month 對齊（不依賴原生月份框的清除鈕，iOS 上不一定有） */
  function syncMonthUi() {
    const mi = el.querySelector('[data-role=month]');
    if (mi && mi.value !== st.month) mi.value = st.month;
    const b = el.querySelector('[data-role=all-months]');
    if (b) { b.classList.toggle('is-on', !st.month); b.setAttribute('aria-pressed', st.month ? 'false' : 'true'); }
  }

  function monthName() { return st.month ? Number(st.month.slice(5, 7)) + ' 月' : ''; }

  async function loadRows() {
    const body = el.querySelector('[data-role=body]');
    body.innerHTML = '<p class="ipl-load">載入中…</p>';
    setPanel(false);
    const seq = ++loadSeq;
    const r = await ctx.api.call('inspection', 'inspList', { unit: st.unit, month: st.month });
    if (!alive || seq !== loadSeq) return;
    if (!r || !r.ok) { body.innerHTML = `<div class="card"><p>${esc(errText(r))}</p></div>`; return; }
    items = r.data.items || [];
    more = !!r.data.more;
    if (!items.length) { renderEmpty(body); return; }
    const sm = listSummary(items);
    const monthLbl = st.month ? (st.month === todayStr().slice(0, 7) ? '本月巡檢' : monthName() + '巡檢') : '全部月份巡檢';   // 選了「全部月份」不寫「本月」
    const wide = !st.month;   // 月份沒篩：可能跨年，日期帶年
    body.innerHTML = `<div class="ipl-left">
      <div class="ipx-card ipl-kpis" data-role="kpis">
        <div class="ipl-kpi"><div class="ipl-k">${esc(monthLbl)}</div><div class="ipl-v">${sm.count}<small>次</small></div><div class="ipl-s">${sm.stores} 家店</div></div>
        <div class="ipl-kpi"><div class="ipl-k">平均分數</div><div class="ipl-v${lowCls(sm.avg) ? ' is-bad' : ''}">${sm.avg === null ? '—' : r1(sm.avg)}</div><div class="ipl-s">營運總分</div></div>
        <div class="ipl-kpi"><div class="ipl-k">最低</div><div class="ipl-v${sm.low && lowCls(sm.low.summary.operationalScore) ? ' is-bad' : ''}">${sm.low ? r1(sm.low.summary.operationalScore) : '—'}</div><div class="ipl-s">${sm.low ? esc(sm.low.brand_name + ' ' + sm.low.unit_name) : ''}</div></div>
        <div class="ipl-kpi"><div class="ipl-k">缺失</div><div class="ipl-v">${sm.defects}<small>項</small></div><div class="ipl-s">平均每次 ${r1(sm.defects / sm.count)} 項</div></div>
      </div>
      <div class="ipx-card"><table class="ipl-table" data-role="rows"><thead><tr>
        <th>日期</th><th>門市</th><th>巡檢人</th><th class="r">服務</th><th class="r">環境</th><th class="r">菜色</th><th class="r">總分</th><th class="r">缺失</th></tr></thead><tbody>` +
      items.map((x) => {
        const f = ['service', 'environment', 'food'].map((id) => formScore(x, id));
        const tot = x.summary.operationalScore;
        const cell = (n, cls) => `<td class="r ${cls}${lowCls(n)}">${n === null ? '—' : r1(n)}</td>`;
        return `<tr data-row="${esc(x.id)}" tabindex="0"${x.id === st.sel ? ' class="is-sel"' : ''}>
          <td class="c-dt">${esc(dateLabel(x.date, wide))}</td><td class="c-st">${esc(x.brand_name)} ${esc(x.unit_name)}</td><td class="c-who">${esc(x.inspector_name)}</td>
          ${cell(f[0], 'c-s1')}${cell(f[1], 'c-s2')}${cell(f[2], 'c-s3')}
          <td class="r c-tot${lowCls(tot)}">${typeof tot === 'number' ? r1(tot) : '—'}</td><td class="r c-def">${Number(x.summary.defects) || 0} 項</td>
          <td class="c-sub">${esc([dateLabel(x.date, wide), x.inspector_name, '缺失 ' + (Number(x.summary.defects) || 0) + ' 項'].filter(Boolean).join('・'))}</td></tr>`;
      }).join('') +
      `</tbody></table>${more ? '<p class="ipl-more">只列最近 300 筆，請用月份篩選。</p>' : ''}</div></div>
      <aside class="ipl-panel" data-role="panel" data-open="0" tabindex="-1" aria-label="巡檢摘要"></aside>`;
    body.classList.add('ipl-main');
    body.querySelectorAll('[data-row]').forEach((tr) => {
      tr.onclick = () => selectRow(tr.dataset.row);
      tr.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRow(tr.dataset.row); } };
    });
    if (st.sel && items.some((x) => x.id === st.sel)) renderPanel(); else st.sel = '';
  }

  function renderEmpty(body) {
    body.classList.remove('ipl-main');
    const unitName = st.unit ? ((me.stores || []).find((s) => s.unit === st.unit) || {}).name : '';
    const title = `${unitName ? unitName + ' ' : ''}${st.month ? monthName() : ''}還沒有巡檢紀錄`;
    body.innerHTML = `<div class="ipl-emptyc" data-role="empty"><h3>${esc(title)}</h3>
      <p>${me.can_do ? '選門市和日期就能開始，邊走邊打分數、拍照，最後自動算總分。' : '有人完成巡檢後，這裡就會列出分數與缺失。'}</p>
      ${me.can_do ? '<button type="button" class="btn btn-primary" data-act="new-first">＋ 新增第一筆巡檢</button>' : ''}
      ${st.month ? '<p>之前的紀錄：<button type="button" class="ipx-link" data-act="empty-all-months">看全部月份</button></p>' : ''}</div>`;
    const b = body.querySelector('[data-act=new-first]');
    if (b) b.onclick = () => ctx.nav('fill', {});
    const am = body.querySelector('[data-act=empty-all-months]');
    if (am) am.onclick = () => showAllMonths();
  }

  // ── 右邊面板：點一列才讀這筆明細（inspGet，同「看完整報告」用的那支讀取） ──
  function setPanel(open) {
    const root = el.querySelector('[data-role=ipl-root]');
    if (root) root.setAttribute('data-panel', open ? '1' : '0');
    const pn = el.querySelector('[data-role=panel]');
    if (pn) pn.setAttribute('data-open', open ? '1' : '0');
    if (open) {
      if (!docOn) { docOn = true; document.addEventListener('keydown', onEsc, true); window.addEventListener('scroll', fitPanel, { passive: true }); window.addEventListener('resize', fitPanel); }
      fitPanel();
    } else dropDocListeners();
  }
  // 寬桌機（≥1340px）面板跟清單並排：高度只准用到視窗底，內容自己捲（「看完整報告」永遠看得到；做法同表單簽核清單的 fitPanel）
  function fitPanel() {
    const pn = el.querySelector('[data-role=panel]');
    if (!alive || !pn || !st.sel || typeof window === 'undefined' || !window.matchMedia) return;
    if (!window.matchMedia('(min-width: 1340px)').matches) { pn.style.maxHeight = ''; pn.style.top = ''; return; }
    const nav = document.querySelector('[data-role="view-nav"]');
    const stick = (nav && nav.offsetHeight ? nav.offsetHeight : 0) + 12;
    pn.style.top = `${stick}px`;
    const top = Math.max(pn.getBoundingClientRect().top, stick);
    pn.style.maxHeight = `${Math.max(240, Math.floor(window.innerHeight - top - 12))}px`;
  }
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    if (document.querySelector('.dialog-overlay')) return;   // 對話框開著：Esc 歸對話框
    if (el.querySelector('.ipx-menu:not([hidden])')) return;  // 選單開著：Esc 先關選單
    if (st.sel) closePanel();
  }
  function dropDocListeners() {
    if (!docOn) return;
    docOn = false;
    document.removeEventListener('keydown', onEsc, true);
    window.removeEventListener('scroll', fitPanel);
    window.removeEventListener('resize', fitPanel);
  }
  function closePanel() {
    st.sel = ''; panelToken++;
    el.querySelectorAll('[data-row].is-sel').forEach((t) => t.classList.remove('is-sel'));
    setPanel(false);
  }
  function selectRow(id) {
    st.sel = id;
    el.querySelectorAll('[data-row]').forEach((t) => t.classList.toggle('is-sel', t.dataset.row === id));
    renderPanel();
  }
  function defectHtml(x) {
    const forms = Array.isArray(x.forms) ? x.forms : defaultForms(x.brand);
    const defs = deficiencies(forms, x.answers || {});
    if (!defs.length) return '<p class="ipl-dd">這次沒有缺失。</p>';
    return defs.map((d) => `<div class="ipl-def" data-role="defect"><div class="ipl-dt">${esc(d.text)}</div>
      <div class="ipl-dd">${esc([d.form + '・' + d.cat, d.points ? '加重扣分 −' + d.points : '得 ' + d.score + ' ／ 5 分', (d.photos || []).length ? d.photos.length + ' 張照片' : ''].filter(Boolean).join('・'))}</div>
      ${d.reason ? `<div class="ipl-dr">原因：${esc(d.reason)}</div>` : ''}</div>`).join('');
  }
  async function renderPanel() {
    const x = items.find((q) => q.id === st.sel);
    const pn = el.querySelector('[data-role=panel]');
    if (!x || !pn) return;
    const tok = ++panelToken;
    const tot = x.summary.operationalScore;
    const defN = Number(x.summary.defects) || 0;
    const menu = me.can_void && x.state !== 'void' ? menuHtml(esc, '更多動作', [{ text: '作廢這筆', attrs: `data-act="void" data-id="${esc(x.id)}"`, danger: true }]) : '';
    pn.innerHTML = `<div class="ipl-ph"><button type="button" class="ipl-back" data-role="panel-close" aria-label="關閉明細">‹ 返回</button>
        <button type="button" class="ipl-x" data-role="panel-close" aria-label="關閉明細">✕</button>
        <div class="ipl-pm">${esc([dateLabel(x.date, !st.month), x.inspector_name].filter(Boolean).join('・'))}</div>
        <div class="ipl-pn">${esc(x.brand_name)} ${esc(x.unit_name)}</div>
        <div class="ipl-big${lowCls(tot)}">${typeof tot === 'number' ? r1(tot) : '—'}<small>分 ${gradeTag(esc, x.summary.operationalGrade)}</small></div>
        <div class="ipl-ps" data-role="panel-sum">${esc(sumLine(x))}</div></div>
      <div class="ipl-pscroll"><div class="ipl-gt">缺失 ${defN} 項</div><div data-role="defects"><p class="ipl-dd">載入中…</p></div></div>
      <div class="ipl-foot"><button type="button" class="btn btn-primary ipl-b-main" data-open="${esc(x.id)}">看完整報告</button>${menu}</div>`;
    pn.querySelectorAll('[data-role=panel-close]').forEach((b) => { b.onclick = closePanel; });
    pn.querySelector('[data-open]').onclick = () => ctx.nav('list', { id: x.id });
    const vb = pn.querySelector('[data-act=void]');
    if (vb) vb.onclick = () => voidRecord(x.id, true);
    setPanel(true);
    // 明細：點了才讀
    let full = detailCache.get(x.id);
    if (!full) {
      const r = await ctx.api.call('inspection', 'inspGet', { id: x.id });
      if (!alive || tok !== panelToken) return;
      if (r && r.ok) { full = r.data; detailCache.set(x.id, full); }
      else { const box = pn.querySelector('[data-role=defects]'); if (box) box.innerHTML = `<p class="ipl-dd">${esc(errText(r))}</p>`; return; }
    }
    if (tok !== panelToken) return;
    const box = pn.querySelector('[data-role=defects]');
    if (box) box.innerHTML = defectHtml(full);
    const gt = pn.querySelector('.ipl-gt');
    if (gt) gt.textContent = `缺失 ${deficiencies(Array.isArray(full.forms) ? full.forms : defaultForms(full.brand), full.answers || {}).length} 項`;
  }

  /** 作廢：確認步驟、送出的請求都跟以前一樣（confirm → inspVoid {id}）；fromList＝在面板按的，成功後重讀清單 */
  async function voidRecord(id, fromList) {
    if (!(await ctx.ui.confirm('確定作廢這筆巡檢？作廢後店長看不到，清單也不再列出。'))) return;
    const v = await ctx.api.call('inspection', 'inspVoid', { id });
    if (v && v.ok && v.dryrun) { ctx.ui.toast('試跑模式：沒有真的作廢', 'info'); return; }
    if (v && v.ok) {
      ctx.ui.toast('已作廢', 'success');
      if (fromList) { detailCache.delete(id); st.sel = ''; loadRows(); } else ctx.nav('list', {});
    } else ctx.ui.toast(errText(v), 'error');
  }

  async function renderDetail(id) {
    el.classList.remove('ipx-wide');
    el.innerHTML = '<p class="ip-note">載入中…</p>';
    const r = await ctx.api.call('inspection', 'inspGet', { id });
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card"><p>${esc(errText(r))}</p><button class="btn" data-act="back">回清單</button></div>`; el.querySelector('[data-act=back]').onclick = () => ctx.nav('list', {}); return; }
    const x = r.data;
    const forms = Array.isArray(x.forms) ? x.forms : defaultForms(x.brand);   // 送出當下的題目快照
    const ans = x.answers || {};
    const sum = x.summary;
    const calc = computeAll(forms, ans);
    const defs = deficiencies(forms, ans);
    const photo = (ids) => (ids || []).length ? `<div class="ip-bigphotos">${ids.map((fid) => `<img data-fid="${esc(fid)}" alt="缺失照片">`).join('')}</div>` : '';
    const formRows = forms.map((f) => {
      const fr = calc.byForm[f.id];
      const stored = (sum.forms || []).find((s) => s.id === f.id);
      const score = stored ? stored.score : fr.scoreRounded;
      // 加分文字要跟分數欄同一套：新報告用存檔摘要的 bonus（封頂後）；封頂前送出的舊報告沒存 bonus → 用現算 raw（當時沒封頂，分數就是含 raw）（2026-10-30 對抗驗證）
      const bonusShown = stored && typeof stored.bonus === 'number' ? stored.bonus : (stored ? fr.bonus.raw : fr.bonus.total);
      const cats = fr.categories.map((c) => `${esc(c.name)} ${c.ratio === null ? '未評' : Math.round(c.ratio * 100) + '%'}`).join('、');
      return `<tr><td>${esc(f.name)}</td><td class="num">${r1(score)}</td><td class="ip-note">${cats || '—'}${bonusShown ? `；加分 ＋${bonusShown}` : ''}${fr.penalty.total ? `；加重扣分 −${fr.penalty.total}` : ''}</td></tr>`;
    }).join('');
    const bonuses = [];
    forms.forEach((f) => { calc.byForm[f.id].bonus.detail.forEach((b) => bonuses.push(`<li>${esc(f.name)}：${esc(b.text)}（＋${b.points}）</li>`)); });
    el.innerHTML = `<div class="ip-row"><button class="btn" data-act="back">← 回清單</button>${me.can_void && x.state !== 'void' ? '<button class="btn btn-danger" data-act="void">作廢這筆</button>' : ''}</div>
      <div class="card"><div class="card-title">${esc(x.brand_name)} ${esc(x.unit_name)}　營運巡檢報告</div>
        <p>巡檢日期 ${esc(x.date)}　巡檢人 ${esc(x.inspector_name)}　送出 ${esc(ctx.fmt.datetime(x.submitted_at))}${x.state === 'void' ? '　<strong style="color:var(--danger)">已作廢</strong>' : ''}</p>
        <div class="ip-score">
          <div><small>營運巡檢總分</small><b>${r1(sum.operationalScore)} ${gradeTag(esc, sum.operationalGrade)}</b><small>${sum.penaltyTotal ? `含加重扣分 −${sum.penaltyTotal}` : '服務、環境、菜色平均'}</small></div>
          <div><small>經營評鑑</small><b>${r1(sum.managementScore)} ${gradeTag(esc, sum.managementGrade)}</b><small>單獨計分</small></div>
          <div><small>缺失</small><b>${defs.length} 項</b><small>照片 ${x.photo_count} 張</small></div>
        </div>
        <p class="ip-note">等級：A ≥ 90、B ≥ 80、C ≥ 70、D ≥ 60、E ≥ 50</p></div>
      <div class="card"><div class="card-title">各表分數</div><div class="table-wrap"><table class="table ip-table"><tbody>${formRows}</tbody></table></div></div>
      <div class="card"><div class="card-title">缺失清單（請店長改善）</div>${defs.length ? defs.map((d) => `<div class="ip-def">
          <div><strong>${esc(d.form)}・${esc(d.cat)} ${d.n}.</strong> ${esc(d.text)}</div>
          <small>${d.points ? `加重扣分 −${d.points}` : `得分 ${d.score} / 5`}</small>
          ${d.reason ? `<div>原因：${esc(d.reason)}</div>` : ''}${photo(d.photos)}</div>`).join('') : '<p>這次沒有缺失。</p>'}</div>
      ${bonuses.length ? `<div class="card"><div class="card-title">加分項目</div><ul>${bonuses.join('')}</ul></div>` : ''}`;
    hydratePhotos(el);
    el.querySelector('[data-act=back]').onclick = () => ctx.nav('list', {});
    const vb = el.querySelector('[data-act=void]');
    if (vb) vb.onclick = () => voidRecord(x.id, false);
  }

  return () => { alive = false; dropDocListeners(); if (stopMenus) stopMenus(); };
}

