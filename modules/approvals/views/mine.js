/**
 * 我的單（spec §7）：狀態、卡在誰、退回原因、改完再送、撤回。
 * 2026-12-22 改外觀：一張單一列＋右邊面板（撤回、改完再送在面板底部）；狀態改成一排帶數字的標籤（點標籤＝用該狀態讀 apvMine，請求與改版前的狀態下拉相同）。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { mountMonthly } from '../monthly.js';
import { money, monthSummary, LIST_MAX } from '../lib.js';

const sumOf = (fs) => fs.reduce((a, f) => a + (typeof f.amount === 'number' ? f.amount : 0), 0);

/** 月份彙整表（可收合區塊裡面那一段）。s＝monthSummary() 的結果；truncated＝清單被後端截在上限 */
export function monthSummaryHtml(s, truncated, esc) {
  const cell = (t) => (t ? `${t.count} 張<br>${money(t.amount)} 元${t.rejected ? `<br><small>其中退回 ${t.rejected} 張</small>` : ''}` : '—');
  const rows = s.months.map((m) => `<tr data-month="${esc(m.month)}"><th>${esc(m.month || '—')}</th>${s.units.map((u) => `<td>${cell(m.cells.get(u.unit))}</td>`).join('')}<td>${cell(m.sum)}</td></tr>`).join('');
  return `<div class="table-wrap"><table class="table"><thead><tr><th>月份</th>${s.units.map((u) => `<th>${esc(u.unit)}</th>`).join('')}<th>合計</th></tr></thead>
    <tbody>${rows}<tr data-role="apv-ms-total"><th>合計</th>${s.units.map((u) => `<td>${cell(u.sum)}</td>`).join('')}<td>${cell(s.total)}</td></tr></tbody></table></div>${truncated ? `<p class="apl-ms-note" data-role="apv-ms-note">只統計最近 ${LIST_MAX} 張</p>` : ''}`;
}

/** 畫進清單上方的插槽。收合區塊只建一次、之後只換裡面的表，篩選或搜尋重畫時才不會把使用者剛點開的又收起來 */
function drawMonthSummary(slot, forms, loadedCount, esc) {
  const s = monthSummary(forms);
  slot.hidden = !s.total.count;
  if (slot.hidden) return;
  if (!slot.firstElementChild) {
    const phone = window.matchMedia && window.matchMedia('(max-width: 860px)').matches;
    slot.innerHTML = `<details class="apl-ms" data-role="apv-month-summary"${phone ? '' : ' open'}><summary>月份彙整</summary><div></div></details>`;
  }
  slot.firstElementChild.lastElementChild.innerHTML = monthSummaryHtml(s, loadedCount >= LIST_MAX, esc);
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

  const un = mountCardList(el, ctx, {
    scope: 'mine',
    empty: '你還沒有送過單',
    emptyGo: true,
    summary: (fs) => (fs.length ? `${fs.length} 張・共 ${money(sumOf(fs))} 元` : ''),
    statusTags: [['', '全部'], ['signing', '簽核中'], ['rejected', '退回'], ['handling', '承辦中'], ['done', '已完成'], ['voided', '作廢']],
    // 月份彙整：吃的是清單當下顯示的那一批（跟右上「N 張・共 X 元」同一批）
    top: (slot, shown, loadedCount) => drawMonthSummary(slot, shown, loadedCount, ctx.fmt.esc),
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
  return () => { alive = false; un(); };
}
