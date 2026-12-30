/**
 * 全部單據（spec §7）：篩選、改派（人資）、作廢、匯出 CSV（財務，UTF-8 BOM）。
 * 誰看得到哪些單由後端判（承辦部門看自己部門的；platform.staff 看全部）。
 * 2026-12-22 改外觀：月份、種類、搜尋一排；狀態改成帶數字的標籤（點標籤＝用該狀態讀 apvList，請求與改版前的狀態下拉相同；數字取自沒篩狀態的那份）；
 * 表格欄位＝單號、種類、事由、送件人、金額、現在在誰那裡；改派、作廢收進每列「⋯」；匯出 CSV 放工具列最右（內容不變），旁邊小字寫「依已處理日期所在月份」（改版前的說明句，手機也看得到）；卡關標籤與退回原因都留在列上。
 * 單位當月總表（能匯出 CSV 的人才讀得到，後端判）：跟匯出同一支 apvExport 多帶 summary；數字都是後端算好的，這裡只畫。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { TYPES, TYPE_LABEL, STATUS, toCsv, errText, money, unitLabel } from '../lib.js';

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

  return mountCardList(el, ctx, {
    scope: 'all',
    table: true,
    noType: true,
    noUnit: true,
    empty: '這個條件下沒有單',
    statusTags: [['', '全部'], ['signing', '簽核中'], ['handling', '承辦中'], ['done', '已完成'], ['rejected', '退回'], ['voided', '作廢']],
    bar: {
      html: () => `<label class="apl-sr" for="apv-all-month">月份</label><input class="apl-month" type="month" id="apv-all-month" value="${esc(q.month)}">
        <label class="apl-selw"><span class="apl-sr">種類</span><select class="apl-sel" id="apv-all-type">${typeOpts}</select></label>`,
      right: () => '<span class="apl-expw"><span><button type="button" class="apl-link" style="min-height:36px;margin-right:14px" data-role="apv-unitsum" aria-expanded="false">單位當月總表</button><button type="button" class="apl-link" data-role="apv-export" aria-describedby="apv-export-note">匯出 CSV</button></span><span class="apl-expn" id="apv-export-note" data-role="apv-export-note">匯出是依「已處理」日期所在月份的費用請款明細；「單位」欄是送件人單位，最後一欄「費用歸屬單位」是費用算哪個單位（沒填歸屬就是送件人單位）。單位當月總表的「已處理」同匯出：依處理日歸月，只算已處理的費用請款與請購。</span></span>',
      bind: (root, reload) => {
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
}
