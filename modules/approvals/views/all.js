/**
 * 全部單據（spec §7）：篩選、改派（人資）、作廢、匯出 CSV（財務，UTF-8 BOM）。
 * 誰看得到哪些單由後端判（承辦部門看自己部門的；platform.staff 看全部）。
 * 2026-12-22 改外觀：月份、種類、搜尋一排；狀態改成帶數字的標籤（點標籤＝用該狀態讀 apvList，請求與改版前的狀態下拉相同；數字取自沒篩狀態的那份）；
 * 表格欄位＝單號、種類、事由、送件人、金額、現在在誰那裡；改派、作廢收進每列「⋯」；匯出 CSV 放工具列最右（內容不變），旁邊小字寫「依已處理日期所在月份」（改版前的說明句，手機也看得到）；卡關標籤與退回原因都留在列上。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { TYPES, toCsv, errText } from '../lib.js';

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
      right: () => '<span class="apl-expw"><button type="button" class="apl-link" data-role="apv-export" aria-describedby="apv-export-note">匯出 CSV</button><span class="apl-expn" id="apv-export-note" data-role="apv-export-note">匯出是依「已處理」日期所在月份的費用請款明細。</span></span>',
      bind: (root, reload) => {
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
    load: async (status) => {
      const p = {};
      if (q.month) p.month = q.month;
      if (q.type) p.type = q.type;
      if (status) p.status = status;
      const r = await ctx.api.call('approvals', 'apvList', p);
      if (!r || !r.ok) return r || { ok: false };
      return { ok: true, sections: [{ forms: Array.isArray(r.data && r.data.forms) ? r.data.forms : [] }] };
    }
  });
}
