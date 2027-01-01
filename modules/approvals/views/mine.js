/**
 * 我的單（spec §7）：狀態、卡在誰、退回原因、改完再送、撤回。
 * 2026-12-22 改外觀：一張單一列＋右邊面板（撤回、改完再送在面板底部）；狀態改成一排帶數字的標籤（點標籤＝用該狀態讀 apvMine，請求與改版前的狀態下拉相同）。
 * 2026-12-30：清單依送單月份分段、每月小計；月份／單位下拉；匯出 CSV、匯出 PDF（列印版面）。分段與版面跟「全部單據」共用（lib.js、views/all.js）。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { mountMonthly } from '../monthly.js';
import { money, monthSummary, excludedNote, tallyText, formMonth, formUnit, mineCsv, listPrintHtml, taipeiDate, taipeiTime, TYPE_LABEL, STATUS } from '../lib.js';
import { downloadCsv, exportList, readBeforeExport, cleanupPrint, closePdf, touchDevice, PDF_LABEL } from './all.js';

const STATUS_TAGS = [['', '全部'], ['signing', '簽核中'], ['rejected', '退回'], ['handling', '承辦中'], ['done', '已完成'], ['voided', '作廢']];
const CAP_NOTE = '只載入最近 200 張，較早月份可能不完整';

/** 「我的單」的列印版面。info＝{month, unit, type, status, q, name, now} */
export function minePrintHtml(shown, loaded, info, esc) {
  const tag = STATUS_TAGS.concat([['withdrawn', '已撤回'], ['exception', '找不到簽核人']]).find(([s]) => s === info.status);
  const filters = [`月份：${info.month || '全部月份'}`, `單位：${info.unit || '全部單位'}`, `狀態：${tag ? tag[1] : info.status}`, `種類：${info.type ? TYPE_LABEL[info.type] || info.type : '全部種類'}`, info.q ? `搜尋：${info.q}` : ''].filter(Boolean).join('｜');
  const cols = [
    { h: '單號', w: 17, nowrap: true, cell: (f) => esc(f.id) },
    { h: '種類', w: 12, nowrap: true, cell: (f) => esc(TYPE_LABEL[f.type] || f.type) },
    { h: '單位', w: 31, keep: true, cell: (f) => esc(formUnit(f)) },
    { h: '狀態', w: 13, keep: true, cell: (f) => esc((STATUS[f.status] || [f.status])[0]) },
    { h: '金額', w: 12, amount: true, cell: (f) => (typeof f.amount === 'number' ? esc(money(f.amount)) : '') },
    { h: '送單日期', w: 15, nowrap: true, cell: (f) => esc(taipeiDate(f.created_at)) }
  ];
  return listPrintHtml({ title: '我的單', info: [`姓名：${info.name}`, `篩選條件：${filters}`, `列印時間：${taipeiTime(info.now)}`], cols, shown, loaded, capNote: CAP_NOTE, units: true, foot: info.note }, esc);
}

/** 月份彙整表（可收合區塊裡面那一段）。s＝monthSummary() 的結果。不計入的張數只在每列合計欄與最下面合計列加註；
 *  860px 以下格內加註藏起來，改看表格下方那一行（哪個顯示由 list-view.js 的 .apl-ms 樣式決定） */
export function monthSummaryHtml(s, esc) {
  const nums = (t) => `${t.count} 張<br>${money(t.total)} 元`;
  const cells = (ts) => ts.map((t) => `<td>${t.count ? nums(t) : '—'}</td>`).join('');
  const sum = (t) => `<td>${nums(t)}${t.excluded ? `<small>${excludedNote(t.excluded)}</small>` : ''}</td>`;
  const rows = s.months.map((m) => `<tr data-month="${esc(m.month)}"><th>${esc(m.label)}</th>${cells(m.cells)}${sum(m.sum)}</tr>`).join('');
  const out = s.months.filter((m) => m.sum.excluded).map((m) => `${m.label} 有 ${m.sum.excluded} 張`);
  return `<div class="table-wrap"><table class="table"><thead><tr><th>月份</th>${s.units.map((u) => `<th>${esc(u)}</th>`).join('')}<th>合計</th></tr></thead>
    <tbody>${rows}<tr data-role="apv-ms-total"><th>合計</th>${cells(s.colSums)}${sum(s.total)}</tr></tbody></table></div>${out.length ? `<p data-role="apv-ms-excluded">${esc(`不計入：${out.join('、')}（作廢、退回、撤回）`)}</p>` : ''}`;
}

/** 畫進清單上方的插槽。收合區塊只建一次、之後只換裡面的表，篩選或搜尋重畫時才不會把使用者剛點開的又收起來 */
function drawMonthSummary(slot, shown, esc) {
  slot.hidden = !shown.length;
  if (slot.hidden) return;
  if (!slot.firstElementChild) {
    const phone = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 860px)').matches;
    slot.innerHTML = `<details class="apl-ms" data-role="apv-month-summary"${phone ? '' : ' open'}><summary>月份彙整</summary><div data-role="apv-ms-body"></div></details>`;
  }
  slot.querySelector('[data-role="apv-ms-body"]').innerHTML = monthSummaryHtml(monthSummary(shown), esc);
}

export function mountMine(el, ctx) {
  let alive = true;
  let mon = null;

  // 退回原因：後端 apvMine 直接帶 reject_note（2026-10-25 審查 A-11，列上直接畫）；舊後端沒帶時才逐張讀 apvGet 補上
  async function fillReasons(secs, host) {
    for (const s of secs) {
      for (const f of (s.forms || [])) {
        if (f.status !== 'rejected' || !alive) continue;
        if (f.reject_note && (typeof f.reject_note === 'string' || f.reject_note.note)) continue;
        const r = await ctx.api.call('approvals', 'apvGet', { id: f.id });
        if (!alive || !r || !r.ok || !r.data) continue;
        const ev = (r.data.events || []).filter((e) => (e.action === 'reject' || e.action === 'handle') && e.note).pop();
        if (ev) host.setNote(f.id, { note: ev.note, by: (ev.actor && ev.actor.name) || '' });
      }
    }
  }

  /** 匯出 CSV／PDF：都是匯出目前篩選後看到的單。只有「有搜尋字且事由沒讀齊」時先等補讀（apvGet），其他情況不打後端、按了馬上出 */
  function bindExport(root, reload, view) {
    const bind = (role, label, make) => {
      const btn = root.querySelector(`[data-role="${role}"]`);
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        // 沒有要等的就不 await：列印視窗要在使用者按下的當下叫
        if (view.ready() && view.unsure().length && !(await readBeforeExport(ctx, view, btn, view.unsure, label))) return;
        make(btn);
      });
    };
    bind('apv-mine-csv', '匯出 CSV', () => {
      const shown = exportList(ctx, view);
      if (!shown) return;
      downloadCsv(mineCsv(shown, view.loaded(), CAP_NOTE, view.missNote()), `我的單-${view.filters().month || '全部'}.csv`);
      ctx.ui.toast(`已匯出 ${shown.length} 筆`, 'ok');
    });
    bind('apv-mine-pdf', PDF_LABEL, (btn) => {
      exportList(ctx, view, (shown) => {
        const f = view.filters();
        return minePrintHtml(shown, view.loaded(), { month: f.month, unit: f.unit, type: f.type, status: f.status, q: f.q, note: view.missNote(), name: (ctx.user && ctx.user.name) || '', now: Date.now() }, ctx.fmt.esc);
      }, { btn, name: `我的單-${view.filters().month || '全部'}.pdf` });
    });
  }

  const un = mountCardList(el, ctx, {
    scope: 'mine',
    empty: '你還沒有送過單',
    emptyGo: true,
    summary: (fs) => (fs.length ? tallyText(fs) : ''),
    statusTags: STATUS_TAGS,
    unitOf: formUnit,
    monthOf: formMonth,
    byMonth: { cap: CAP_NOTE, units: true },
    onRedraw: cleanupPrint,
    bar: {
      html: () => '',
      right: () => `<span class="apl-expw apl-onlyhas" data-role="apv-mine-export"><span><button type="button" class="apl-link" style="margin-right:14px" data-role="apv-mine-csv">匯出 CSV</button><button type="button" class="apl-link" data-role="apv-mine-pdf" aria-describedby="apv-mine-pdf-note">匯出 PDF</button></span><span class="apl-expn" id="apv-mine-pdf-note">PDF：${touchDevice() ? '產生後可分享或儲存' : '在列印畫面選「儲存為 PDF」'}</span></span>`,
      bind: bindExport
    },
    // 月份彙整：吃的是清單當下顯示的那一批（跟下面各月分段小計同一批）
    top: (slot, shown) => drawMonthSummary(slot, shown, ctx.fmt.esc),
    // 2026-12-14：個人代墊月底彙整清單（我送的；被退回要補說明重送）。開關關且沒有清單時什麼都不顯示
    extra: (slot, reload, host) => {
      mon = mountMonthly(slot, ctx, { scope: 'mine', title: '月底代墊彙整清單', host, showEmptyOn: true, onChanged: () => mon.fetch() });
      mon.fetch();
      return mon;
    },
    load: async (status) => {
      const r = await ctx.api.call('approvals', 'apvMine', status ? { status } : {});
      if (!r || !r.ok) return r || { ok: false };
      return { ok: true, sections: [{ forms: Array.isArray(r.data && r.data.forms) ? r.data.forms : [] }] };
    },
    after: (box, secs, total, host) => { fillReasons(secs, host); }
  });
  return () => { alive = false; cleanupPrint(); closePdf(); un(); };
}
