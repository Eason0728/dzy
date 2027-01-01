/**
 * 全部單據（spec §7）：篩選、改派（人資）、作廢、匯出 CSV（財務，UTF-8 BOM）。
 * 誰看得到哪些單由後端判（承辦部門看自己部門的；platform.staff 看全部）。
 * 2026-12-22 改外觀：月份、種類、搜尋一排；狀態改成帶數字的標籤（點標籤＝用該狀態讀 apvList，請求與改版前的狀態下拉相同；數字取自沒篩狀態的那份）；
 * 表格欄位＝單號、種類、事由、送件人、金額、現在在誰那裡；改派、作廢收進每列「⋯」；匯出 CSV 放工具列最右（內容不變），旁邊小字寫「依已處理日期所在月份」（改版前的說明句，手機也看得到）；卡關標籤與退回原因都留在列上。
 * 單位當月總表（能匯出 CSV 的人才讀得到，後端判）：跟匯出同一支 apvExport 多帶 summary；數字都是後端算好的，這裡只畫。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { nowHtml, waitDays } from '../cards.js';
import { TYPES, TYPE_LABEL, STATUS, toCsv, errText, money, unitLabel, costText, taipeiDate, taipeiTime, listPrintHtml } from '../lib.js';

const ALL_STATUS_TAGS = [['', '全部'], ['signing', '簽核中'], ['handling', '承辦中'], ['done', '已完成'], ['rejected', '退回'], ['voided', '作廢']];
const ALL_CAP_NOTE = '只載入最近 200 張，小計可能不完整';

// ── 列印（我的單、全部單據共用；寫法照 modules/eng-fees/print.js：列印當下放一個節點到 body，其他全部藏起來） ──
const PRINT_ID = 'apv-list-print';
// 版面樣式：列印（scope＝列印節點）與手機產 PDF 的畫面外版面（pdf-file.js）共用。
// 紙張上的字級固定、不跟著字體大小設定變（tools/fz-scan.mjs 把 @media print 裡的算列印專用）；加 screen 是讓畫面外版面也吃得到。
export const sheetCss = (s) => `@media print, screen{
  ${s}{color:#000;font-size:10pt;line-height:1.45}
  ${s} h1{font-size:16pt;margin:0 0 2mm}
  ${s} table{width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;margin:0 0 5mm}
  ${s} thead{display:table-header-group}
  ${s} tr{break-inside:avoid;page-break-inside:avoid}
  ${s} tbody tr:last-child{break-before:avoid;page-break-before:avoid}
  ${s} th,${s} td{border:1px solid #999;padding:1.2mm 1.6mm;text-align:left;vertical-align:top;overflow-wrap:anywhere;color:#000;background:#fff;font-size:9pt}
  ${s} .r{text-align:right;white-space:nowrap}
  ${s} .n{white-space:nowrap}
  ${s} .k{word-break:keep-all}
  ${s} .u{font-weight:400}
  ${s} .t{font-size:12pt;font-weight:700;text-align:right;break-inside:avoid}
}`;
const PRINT_CSS = `@page{size:A4 portrait;margin:14mm}
#${PRINT_ID}{display:none}
@media print{
  html,body{height:auto !important;overflow:visible !important;background:#fff !important}
  body.apv-printing{display:block !important;margin:0 !important;padding:0 !important}
  body.apv-printing > *:not(#${PRINT_ID}){display:none !important}
  body.apv-printing #${PRINT_ID}{display:block !important}
${sheetCss(`#${PRINT_ID}`)}
}`;
export function cleanupPrint() {
  if (typeof document === 'undefined') return;
  document.body.classList.remove('apv-printing');
  const old = document.getElementById(PRINT_ID);
  if (old) old.remove();
}
/** 叫出列印視窗（使用者在裡面選「儲存為 PDF」）；回 false＝這個瀏覽器叫不出來 */
export function printList(html) {
  if (typeof window.print !== 'function') return false;
  cleanupPrint();
  const root = document.createElement('div');
  root.id = PRINT_ID;
  root.innerHTML = `<style>${PRINT_CSS}</style>${html}`;
  document.body.appendChild(root);
  document.body.classList.add('apv-printing');
  const done = () => { window.removeEventListener('afterprint', done); cleanupPrint(); };
  window.addEventListener('afterprint', done);
  try { window.print(); } catch (e) { done(); return false; }
  return true;
}
/** 手機、平板（主要用手指）：iPhone「加入主畫面」的網頁 App 裡 window.print() 沒反應也不丟錯，所以改成直接產生 PDF 檔 */
export function touchDevice() {
  if (typeof window === 'undefined') return false;
  if ((window.navigator || {}).standalone === true) return true;   // iPad 接鍵盤／觸控板時不算 coarse，但主畫面 App 一樣叫不出列印
  return typeof window.matchMedia === 'function' && !!(window.matchMedia('(pointer: coarse)') || {}).matches;
}
export const PDF_LABEL = '匯出 PDF';
let pdfSeq = 0, pdfPanel = null;
/** 離開這一頁：產到一半的丟掉，開著的面板關掉 */
export function closePdf() {
  pdfSeq += 1;
  if (pdfPanel) pdfPanel.close();
  pdfPanel = null;
}
async function makePdf(ctx, html, { btn, name }) {
  closePdf();
  const my = pdfSeq;
  const hash = () => (typeof location === 'undefined' ? '' : location.hash);
  const at = hash();
  const gone = () => my !== pdfSeq || hash() !== at;
  btn.disabled = true;
  btn.textContent = '產生中…';
  try {
    const m = await import('../pdf-file.js');
    const pdf = await m.renderPdf(html, sheetCss('.sheet'));
    if (!gone()) pdfPanel = m.showPdfPanel(ctx, pdf, name);
  } catch (e) {
    console.error(e);
    if (!gone()) ctx.ui.toast('PDF 產生失敗，請重新整理後再試一次', 'danger');
  } finally {
    btn.disabled = false;
    btn.textContent = PDF_LABEL;
  }
}

/**
 * 「匯出 PDF」兩個分頁共用的前置與收尾：清單沒讀好或 0 張就擋下；build(shown) 回版面 HTML。
 * pdf＝{btn, name（檔名）}：手機、平板產生 PDF 檔用；電腦照舊叫列印。
 */
export function exportList(ctx, view, build, pdf) {
  if (!view.ready()) { ctx.ui.toast('清單還沒讀好，請稍候再匯出', 'warn'); return null; }
  const shown = view.shown();
  if (!shown.length) { ctx.ui.toast('沒有可匯出的單', 'warn'); return null; }
  if (!build) return shown;
  if (pdf && touchDevice()) makePdf(ctx, build(shown), pdf);
  else if (!printList(build(shown))) ctx.ui.toast('這個瀏覽器叫不出列印畫面，請改用 Safari 或 Chrome 開啟', 'warn');
  return shown;
}

/**
 * 匯出前補讀事由（兩個分頁共用）：按鈕鎖住顯示進度。回 false＝不要匯出（頁面離開了，或等的時候換了篩選、切走了）。
 * 清單內容或版次變了不算：loadReasons 會接著讀新的那批，匯出的就是當下畫面上的。
 * getList()＝要讀事由的那批（每次重算）；label＝按鈕原本的字；extra()＝分頁自己另外的篩選欄位
 */
export async function readBeforeExport(ctx, view, btn, getList, label, extra) {
  const sig = () => { const f = view.filters(); return JSON.stringify([f.q, f.type, f.unit, f.month, f.status, extra && extra(), typeof location === 'undefined' ? '' : location.hash]); };
  const before = sig();
  btn.disabled = true;
  try {
    if (!(await view.loadReasons(() => (sig() === before ? getList() : []), (done, n) => { if (n) btn.textContent = `讀取事由 ${done}／${n}`; }))) return false;
    // 不要匯出跟當初按的不一樣的篩選；清單重讀失敗也不出
    if (!view.ready() || sig() !== before) { ctx.ui.toast(`清單剛剛有變動，請再按一次${label}`, 'warn'); return false; }
    return true;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

/**
 * 「全部單據」的列印版面：只用清單資料加事由。事由是列捲進畫面才讀的，按匯出時先補齊（同一個 apvGet 佇列）；個別讀不到的印「—」並在最後註明。
 * info＝{month（月份欄的值）, type, status, q, name（列印人）, now}
 */
export function allPrintHtml(shown, loaded, info, reasonOf, esc) {
  let blank = 0;
  const tag = ALL_STATUS_TAGS.concat([['withdrawn', '已撤回'], ['exception', '找不到簽核人']]).find(([s]) => s === info.status);
  const cols = [
    { h: '單號', w: 17, nowrap: true, cell: (f) => esc(f.id) },
    { h: '種類', w: 9, nowrap: true, cell: (f) => esc(TYPE_LABEL[f.type] || f.type) },
    { h: '事由', w: 25, cell: (f) => { const t = reasonOf(f); if (!t) blank++; return esc(t || '—'); } },
    { h: '送件人', w: 13, keep: true, cell: (f) => [f.sender && f.sender.name, f.sender && f.sender.unit_name, f.cost_unit ? costText(f.cost_unit, f.type) : ''].filter(Boolean).map((s) => esc(s).replace(/・/g, '・<wbr>')).join('<br>') },
    { h: '金額', w: 11, amount: true, cell: (f) => (typeof f.amount === 'number' ? esc(money(f.amount)) : '') },
    { h: '現在在誰那裡', w: 13, keep: true, cell: (f) => nowHtml(f, esc, waitDays(f, info.now)) },
    { h: '送件日期', w: 12, nowrap: true, cell: (f) => esc(taipeiDate(f.created_at)) }
  ];
  const filters = [`月份：${info.month || '全部月份'}`, `種類：${info.type ? TYPE_LABEL[info.type] || info.type : '全部種類'}`, `狀態：${tag ? tag[1] : info.status}`, info.q ? `搜尋：${info.q}` : ''].filter(Boolean).join('｜');
  const html = listPrintHtml({ title: '全部單據', info: [`篩選條件：${filters}`, '依送件月份', `列印時間：${taipeiTime(info.now)}`, `列印人：${info.name}`], cols, shown, loaded, capNote: ALL_CAP_NOTE, foot: info.note }, esc);
  return blank ? `${html}<p>有 ${blank} 張的事由讀不到，印「—」；可以再按一次匯出重試。</p>` : html;
}

/**
 * 單位當月總表的 HTML。data＝後端回的 {month, units, total}；open＝展開中的單位代碼 Set；org＝orgOptions 的 data（讀不到＝照後端順序）。
 * 兩種筆數都 0 的單位不列。品牌順序照單位主檔的品牌清單，同品牌內辦公室／總部在前、門市照後端給的主檔順序；對不到品牌的排最後。
 */
export function unitSummaryHtml(data, open, esc, fmtDate, org) {
  const head = `<div class="apl-sec">單位當月總表（${esc(data.month)}）</div>`;
  const brands = ((org && org.brands) || []).map((b) => b.name);
  const office = new Set(((org && org.units) || []).filter((u) => u.ladder === 'office' || u.ladder === 'hq').map((u) => u.code));
  const key = (u) => { const i = brands.indexOf(u.brand_name); return (i === -1 ? brands.length : i) * 2 + (office.has(u.unit) ? 0 : 1); };
  const units = data.units.filter((u) => u.done_count > 0 || u.pending_count > 0).sort((a, b) => key(a) - key(b));
  if (!units.length) return `${head}<p class="apl-none">這個月沒有費用請款或請購的單</p>`;
  const nums = (t) => `<td>${t.done_count}</td><td>${money(t.done_amount)}</td><td>${t.pending_count}</td><td>${money(t.pending_amount)}</td>`;
  const item = (f) => {
    const done = f.status === 'done';
    const sub = [f.category || TYPE_LABEL[f.type] || f.type, (STATUS[f.status] || [f.status])[0], done ? `${fmtDate(f.done_at)} 處理` : '', f.sender_unit_name ? `送件人：${f.sender_unit_name}` : ''].filter(Boolean).join('・');
    const amt = `<td>${f.amount === null ? '—' : money(f.amount)}</td>`;
    return `<tr data-role="apv-unitsum-item"><td>${esc(f.id)}　${esc(f.sender_name)}<br><small>${esc(sub)}</small></td><td></td>${done ? amt : '<td></td>'}<td></td>${done ? '<td></td>' : amt}</tr>`;
  };
  const rows = units.map((u) => `<tr data-role="apv-unitsum-unit"><td><button type="button" class="apl-link" style="min-height:44px" data-unit="${esc(u.unit)}" aria-expanded="${open.has(u.unit)}">${open.has(u.unit) ? '▾' : '▸'} ${esc(unitLabel(u) || '未設單位')}</button></td>${nums(u)}</tr>${open.has(u.unit) ? u.forms.map(item).join('') : ''}`).join('');
  // 數字靠右、不折行；手機讓單位名與表頭換行，但中文詞不拆字（表頭只在 <wbr> 換行），放不下就在框內橫向捲
  const css = '<style>.apl-unitsum tr>*+*{text-align:right}@media (max-width:860px){.apl-unitsum{min-width:0}.apl-unitsum th,.apl-unitsum td{padding:8px 5px}.apl-unitsum th,.apl-unitsum td:first-child{white-space:normal;word-break:keep-all}.apl-unitsum .apl-link{white-space:normal;text-align:left}}</style>';
  return `${head}${css}<div class="table-wrap"><table class="table apl-unitsum" data-role="apv-unitsum-table"><thead><tr><th>單位</th><th>已處理<wbr>筆數</th><th>已處理<wbr>金額</th><th>尚未處理<wbr>筆數</th><th>尚未處理<wbr>金額</th></tr></thead><tbody>${rows}<tr data-role="apv-unitsum-total"><th>全集團合計</th>${nums(data.total)}</tr></tbody></table></div>
    ${data.total.no_amount ? `<p class="apl-none" data-role="apv-unitsum-warn">有 ${data.total.no_amount} 筆單沒有金額，沒有計入總額，請點單位查看。</p>` : ''}
    <p class="apl-none"><small>總表只看月份，不受上方種類、狀態篩選與搜尋影響。單位＝費用歸屬單位（沒填就是送件人單位）。只列當月有單的單位，同品牌排在一起。尚未處理依送件日歸月，只算你在這一頁看得到的單（承辦部門看不到還在簽核中的單）。</small></p>`;
}

export function downloadCsv(text, filename) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountAll(el, ctx) {
  const esc = ctx.fmt.esc;
  const q = { month: ctx.fmt.date(new Date()).slice(0, 7), type: '' };
  const typeOpts = ['<option value="">全部種類</option>'].concat(TYPES.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`)).join('');

  // ── 單位當月總表：開著的時候，清單每重讀一次（換月份、改派、作廢）就跟著重讀 ──
  let slot = null, host = null, on = false, seq = 0, data = null, org = null;
  const open = new Set();
  const paint = (html) => { slot.innerHTML = html; host.setExtra(0); };
  const note = (text) => paint(`<p class="apl-none" data-role="apv-unitsum-note">${esc(text)}</p>`);
  const draw = () => paint(unitSummaryHtml(data, open, esc, ctx.fmt.date, org));
  // 品牌順序與單位類型（排序用）；讀不到不擋總表，下次重讀再試
  const loadOrg = async () => { try { const o = await ctx.api.call('approvals', 'orgOptions', {}); return o && o.ok ? o.data : null; } catch (e) { return null; } };
  async function loadSum() {
    const my = ++seq;
    if (!on) { paint(''); return; }
    const month = q.month;
    if (!/^\d{4}-\d{2}$/.test(month)) { note('請先選月份'); return; }
    if (!data || data.month !== month) note('讀取中…');
    const orgP = org || loadOrg();
    let r;
    try { r = await ctx.api.call('approvals', 'apvExport', { month, summary: true }); } catch (e) { r = null; }
    org = await orgP;
    if (my !== seq) return;
    if (!r || !r.ok) { data = null; note(errText(r)); return; }
    if (!r.data || !Array.isArray(r.data.units)) { data = null; note('後端還沒更新，暫時看不到總表'); return; }
    data = r.data;
    draw();
  }

  const un = mountCardList(el, ctx, {
    scope: 'all',
    table: true,
    noType: true,
    noUnit: true,
    empty: '這個條件下沒有單',
    statusTags: ALL_STATUS_TAGS,
    // 依送件月份分段小計；月份欄清空（看全部月份）時最後再加合計
    byMonth: { cap: ALL_CAP_NOTE, total: () => !q.month },
    // 換篩選、重讀時清掉上次的列印節點：瀏覽器沒發 afterprint 時它會留著，之後按系統列印會印出舊清單
    onRedraw: cleanupPrint,
    bar: {
      html: () => `<label class="apl-sr" for="apv-all-month">月份</label><input class="apl-month" type="month" id="apv-all-month" value="${esc(q.month)}">
        <label class="apl-selw"><span class="apl-sr">種類</span><select class="apl-sel" id="apv-all-type">${typeOpts}</select></label>`,
      right: () => `<span class="apl-expw"><span><button type="button" class="apl-link" style="min-height:36px;margin-right:14px" data-role="apv-unitsum" aria-expanded="false">單位當月總表</button><button type="button" class="apl-link" style="min-height:36px;margin-right:14px" data-role="apv-all-pdf" aria-describedby="apv-all-pdf-note">匯出 PDF</button><button type="button" class="apl-link" data-role="apv-export" aria-describedby="apv-export-note">匯出 CSV</button></span><span class="apl-expn" id="apv-all-pdf-note">PDF＝畫面上的清單（依送件月份）；<span style="white-space:nowrap">${touchDevice() ? '產生後可分享或儲存' : '在列印畫面選「儲存為 PDF」'}</span></span><span class="apl-expn" id="apv-export-note" data-role="apv-export-note">匯出是依「已處理」日期所在月份的費用請款明細；「單位」欄是送件人單位，最後一欄「費用歸屬單位」是費用算哪個單位（沒填歸屬就是送件人單位）。單位當月總表的「已處理」同匯出：依處理日歸月，只算已處理的費用請款與請購。</span></span>`,
      bind: (root, reload, view) => {
        const pdfBtn = root.querySelector('[data-role="apv-all-pdf"]');
        pdfBtn.addEventListener('click', async () => {
          if (pdfBtn.disabled) return;
          // 有搜尋字且事由沒讀齊：畫面上的清單還不完整，要讀的是通過其他篩選的單
          if (!(view.ready() && view.unsure().length) && !exportList(ctx, view)) return;
          const need = () => (view.filters().q ? view.unsure() : view.shown());
          if (!(await readBeforeExport(ctx, view, pdfBtn, need, PDF_LABEL, () => [q.month, q.type]))) return;
          exportList(ctx, view, (shown) => {
            const f = view.filters();
            return allPrintHtml(shown, view.loaded(), { month: q.month, type: q.type, status: f.status, q: f.q, note: view.missNote(), name: (ctx.user && ctx.user.name) || '', now: Date.now() }, view.printReason, esc);
          }, { btn: pdfBtn, name: `表單簽核-${q.month || '全部'}.pdf` });
        });
        const sumBtn = root.querySelector('[data-role="apv-unitsum"]');
        sumBtn.addEventListener('click', () => { on = !on; sumBtn.setAttribute('aria-expanded', String(on)); loadSum(); });
        const read = () => { q.month = root.querySelector('#apv-all-month').value; q.type = root.querySelector('#apv-all-type').value; };
        root.querySelector('#apv-all-month').addEventListener('change', () => { read(); reload(); });
        root.querySelector('#apv-all-type').addEventListener('change', () => { read(); reload(); });
        root.querySelector('[data-role="apv-export"]').addEventListener('click', async () => {
          read();
          if (!/^\d{4}-\d{2}$/.test(q.month)) { ctx.ui.toast('請先選月份', 'warn'); return; }
          ctx.ui.loading(true);
          let r;
          try { r = await ctx.api.call('approvals', 'apvExport', { month: q.month }); } finally { ctx.ui.loading(false); }
          if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); return; }
          const rows = Array.isArray(r.data && r.data.rows) ? r.data.rows : [];
          if (!rows.length) { ctx.ui.toast('這個月沒有已處理的單', 'warn'); return; }
          downloadCsv(toCsv(rows, (t) => ctx.fmt.datetime(t)), `表單簽核-${q.month}.csv`);
          ctx.ui.toast(`已匯出 ${rows.length} 筆`, 'ok');
        });
      }
    },
    extra: (s, reload, h) => {
      slot = s; host = h;
      s.addEventListener('click', (e) => {
        const b = e.target.closest && e.target.closest('[data-unit]');
        if (!b || !data) return;
        const u = b.getAttribute('data-unit');
        if (!open.delete(u)) open.add(u);
        draw();
      });
      return { unmount: () => { seq++; } };
    },
    after: () => { if (on) loadSum(); },
    load: async (status) => {
      const p = {};
      if (q.month) p.month = q.month;
      if (q.type) p.type = q.type;
      if (status) p.status = status;
      const r = await ctx.api.call('approvals', 'apvList', p);
      if (!r || !r.ok) {   // 清單讀不到就不會走到 after：舊月份的總表在這裡清掉
        if (on && data && data.month !== q.month) { seq++; data = null; paint(''); }
        return r || { ok: false };
      }
      return { ok: true, sections: [{ forms: Array.isArray(r.data && r.data.forms) ? r.data.forms : [] }] };
    }
  });
  return () => { cleanupPrint(); closePdf(); un(); };
}
