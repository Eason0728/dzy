/**
 * modules/pnl/views/daily.js — 本月損益頁的「當日損益（估）」卡片（2026-12-25，設計書 §5）
 *   只有後端 getDailyPnl 回 enabled:true 才畫；沒開、沒權限、後端還沒上、任何錯誤＝整張不畫，不顯示錯誤，原頁完全不受影響。
 *   getMonth 先畫，這張卡在它之後另外讀，不擋、不拖慢原頁；讀不到就當沒有這張卡。
 *   month.js 只做三件事：頁面留一個掛載點 [data-role="pm-daily-slot"]、每次重畫後 attach、讀完月資料後 load。
 *   卡片自己是一個獨立的節點（整頁重畫時搬回掛載點，展開狀態與橫向捲動位置都留著）。
 */
'use strict';

import { call } from '../lib/api.js';
import { cardState, summary, tableRows, howGroups, warnBoxes, asofLine, revDiffText, manualText, unavailableText, fmtNum, fmtSigned } from './daily-lib.js';

const STYLE = `
.pd{background:var(--card);border-radius:14px;margin-bottom:18px;min-width:0;max-width:100%;overflow:hidden}
.pd *{box-sizing:border-box}
.pd-top{padding:16px 20px 10px}
.pd-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px}
.pd-head h3{margin:0;font-size:calc(17px*var(--fz));font-weight:600}
.pd-head small,.pd-line small,.pd-est{color:var(--muted);font-size:calc(14px*var(--fz))}
.pd-line{margin:8px 0 0;font-size:calc(16px*var(--fz));line-height:1.6}
.pd-line b{font-weight:600;font-variant-numeric:tabular-nums}
.pd-line .sep{color:var(--muted);margin:0 6px}
.pd .neg{color:var(--danger)}
.pd-line.sub{color:var(--ink)}
.pd-asof{margin:8px 0 0;color:var(--muted);font-size:calc(14px*var(--fz))}
.pd-note{margin:10px 0 0;padding:10px 12px;border-radius:10px;background:var(--bg);color:var(--ink);font-size:calc(15px*var(--fz));line-height:1.6}
.pd-warn{margin:10px 0 0;padding:10px 12px;border-radius:10px;background:var(--warn-light,#fff4e5);color:var(--warn);font-size:calc(15px*var(--fz))}
.pd-acts{display:flex;flex-wrap:wrap;gap:6px 18px;padding:2px 20px 10px}
.pd-link{font:inherit;font-size:calc(15px*var(--fz));color:var(--brand);background:none;border:0;padding:0;min-height:44px;cursor:pointer;text-align:left}
.pd-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border-top:1px solid var(--pm-hair,var(--hairline,var(--line)))}
.pd-t{border-collapse:separate;border-spacing:0;min-width:100%;white-space:nowrap;font-variant-numeric:tabular-nums}
.pd-t th,.pd-t td{padding:8px 12px;text-align:right;font-size:calc(15px*var(--fz-tbl));border-bottom:1px solid var(--pm-hair,var(--hairline,var(--line)));background:var(--card)}
.pd-t th{font-weight:600;color:var(--muted);vertical-align:bottom}
.pd-t th .pd-est{display:block;font-weight:400;font-size:calc(12px*var(--fz))}
.pd-t th:first-child,.pd-t td:first-child{position:sticky;left:0;z-index:1;text-align:left;border-right:1px solid var(--pm-hair,var(--hairline,var(--line)))}
.pd-t tr.miss td{background:var(--bg);color:var(--muted)}
.pd-t tr.miss td.msg{text-align:left}
.pd-t tr.miss td.neg{color:var(--danger)}
.pd-t tr.tot td{font-weight:600;background:var(--bg)}
.pd-t td.neg{color:var(--danger)}
.pd-how{padding:4px 20px 16px;border-top:1px solid var(--pm-hair,var(--hairline,var(--line)))}
.pd-how h4{margin:12px 0 2px;font-size:calc(15px*var(--fz));font-weight:600}
.pd-how p{margin:0;color:var(--ink);font-size:calc(15px*var(--fz));overflow-wrap:anywhere}
.pd-how p.pd-hint{color:var(--muted);font-size:calc(14px*var(--fz));margin-bottom:4px}
@container (max-width:620px){
.pd-top{padding:14px 14px 8px}.pd-acts{padding:2px 14px 8px}.pd-how{padding-left:14px;padding-right:14px}
.pd-line .sep{display:none}.pd-line span{display:block}.pd-t th,.pd-t td{padding:8px 10px}}
`;

/**
 * ctx：模組 ctx；opts.nameOf(acc_id)→科目名稱、opts.thisMonth()→本月 'YYYY-MM'
 * 回傳 {attach(slotEl), load(store, month, quiet), destroy()}
 */
export function createDaily(ctx, opts) {
  const esc = ctx.fmt.esc;
  const nameOf = (opts && opts.nameOf) || ((id) => id);
  const thisMonth = (opts && opts.thisMonth) || (() => '');
  const host = document.createElement('div');
  host.setAttribute('data-role', 'pd-host');
  host.hidden = true;
  let alive = true, seq = 0, state = 'hide', key = '', inflight = false;

  const neg = (n) => (typeof n === 'number' && isFinite(n) && Math.round(n) < 0 ? ' neg' : '');

  function cardHtml(d) {
    const s = summary(d);
    const t = tableRows(d);
    const warns = warnBoxes(d, nameOf);
    const how = howGroups(d, nameOf);
    const asof = asofLine(d);
    const revDiff = revDiffText(d);
    const manual = manualText(d, nameOf);
    const latest = s.latest;
    const l1 = latest
      ? `<p class="pd-line" data-role="pd-latest"><span>${esc(latest.label)} ${latest.missing ? '<b>沒有營業額資料（公休或未採集）</b>' : `營業額 <b>${esc(fmtNum(latest.rev))}</b>`}<span class="sep">｜</span></span><span>${esc(s.netLabel)} <b class="${neg(latest.net).trim()}">${esc(fmtSigned(latest.net))}</b></span></p>`
      : '';
    const m = s.mtd;
    const l2 = `<p class="pd-line sub" data-role="pd-mtd"><span>本月至今 ${esc(m.range)} 日：營業額 <b>${esc(fmtNum(m.rev))}</b><span class="sep">｜</span></span><span>${esc(s.mtdLabel)} <b class="${neg(m.net).trim()}">${esc(fmtNum(m.net))}</b>${m.pct ? '<span class="sep">｜</span></span><span>淨利率 <b>' + esc(m.pct) + '</b>' : ''}</span></p>`;
    const head = `<tr>${t.cols.map((c) => `<th scope="col">${esc(c.name)}${c.est ? '<span class="pd-est">估</span>' : ''}</th>`).join('')}</tr>`;
    const cell = (v, id) => `<td class="${neg(v).trim()}">${esc(id === 'tax' ? fmtSigned(v) : fmtNum(v))}</td>`;
    const row = (r) => {
      if (r.missing) {
        return `<tr class="miss" data-role="pd-row" data-date="${esc(r.date)}" data-pos="missing"><td>${esc(r.label)}</td><td class="msg" colspan="2">沒有營業額資料（公休或未採集）</td>${['labor', 'ctrl', 'fixed', 'tax', 'net'].map((id) => cell(r.cells[id], id)).join('')}</tr>`;
      }
      return `<tr class="${r.kind === 'total' ? 'tot' : ''}" data-role="${r.kind === 'total' ? 'pd-total' : 'pd-row'}"${r.date ? ` data-date="${esc(r.date)}"` : ''}><td>${esc(r.label)}</td>${['rev', 'food', 'labor', 'ctrl', 'fixed', 'tax', 'net'].map((id) => cell(r.cells[id], id)).join('')}</tr>`;
    };
    const table = `<div class="pd-wrap" data-role="pd-days" hidden><table class="pd-t"><thead>${head}</thead><tbody>${t.rows.map(row).join('')}${row(t.total)}</tbody></table></div>`;
    const howHtml = `<div class="pd-how" data-role="pd-how" hidden>${how.map((g) => `<h4 data-group="${esc(g.key)}">${esc(g.title)}</h4>${g.hint ? `<p class="pd-hint">${esc(g.hint)}</p>` : ''}${g.lines.map((x) => `<p>${esc(x)}</p>`).join('')}`).join('') || '<p>這段期間的數字都是實際金額，沒有估算。</p>'}</div>`;
    return `<section class="pd" data-role="pd-card" data-final="${s.finalized ? '1' : '0'}">
      <div class="pd-top"><div class="pd-head"><h3 data-role="pd-title">${esc(s.title)}</h3><small data-role="pd-through">資料算到 ${esc(s.through)}</small></div>
      ${l1}${l2}${s.vsMonth ? `<p class="pd-asof" data-role="pd-vs-month">${esc(s.vsMonth)}</p>` : ''}${asof ? `<p class="pd-asof" data-role="pd-asof">${esc(asof)}</p>` : ''}
      ${revDiff ? `<p class="pd-note" data-role="pd-revdiff">${esc(revDiff)}</p>` : ''}${manual ? `<p class="pd-note" data-role="pd-manual">${esc(manual)}</p>` : ''}
      ${warns.map((w) => `<div class="pd-warn" data-role="pd-warn" role="note">${esc(w)}</div>`).join('')}</div>
      <div class="pd-acts"><button type="button" class="pd-link" data-pd="days" aria-expanded="false">展開每天</button><button type="button" class="pd-link" data-pd="how" aria-expanded="false" hidden>怎麼估的</button></div>
      ${howHtml}${table}</section>`;
  }

  function waitHtml(d) {
    return `<section class="pd" data-role="pd-card" data-wait="1"><div class="pd-top"><div class="pd-head"><h3 data-role="pd-title">當日損益（估）</h3></div><p class="pd-asof" data-role="pd-wait">${esc(unavailableText(d && d.reason))}</p></div></section>`;
  }

  function paint(d, keepOpen) {
    const was = keepOpen ? ['days', 'how'].map((k) => { const w = host.querySelector('[data-role="pd-' + k + '"]'); return !!w && !w.hidden; }) : [false, false];
    const sx = keepOpen ? (host.querySelector('[data-role="pd-days"]') || {}).scrollLeft || 0 : 0;
    host.hidden = state === 'hide';
    host.innerHTML = state === 'hide' ? '' : `<style data-pnl="daily">${STYLE}</style>` + (state === 'wait' ? waitHtml(d) : cardHtml(d));
    ['days', 'how'].forEach((k, i) => { const b = host.querySelector('[data-pd="' + k + '"]'); if (was[i] && b) onClick({ target: b }); });
    const w = host.querySelector('[data-role="pd-days"]');
    if (w && sx) w.scrollLeft = sx;
  }

  function onClick(e) {
    const b = e.target.closest ? e.target.closest('[data-pd]') : null;
    if (!b || !host.contains(b)) return;
    const wrap = host.querySelector('[data-role="' + (b.dataset.pd === 'days' ? 'pd-days' : 'pd-how') + '"]');
    if (!wrap) return;
    wrap.hidden = !wrap.hidden;
    b.setAttribute('aria-expanded', String(!wrap.hidden));
    if (b.dataset.pd === 'days') {
      b.textContent = wrap.hidden ? '展開每天' : '收起每天';
      const how = host.querySelector('[data-pd="how"]'), howBox = host.querySelector('[data-role="pd-how"]');
      if (how) { how.hidden = wrap.hidden; if (wrap.hidden && howBox) { howBox.hidden = true; how.setAttribute('aria-expanded', 'false'); how.textContent = '怎麼估的'; } }
    } else b.textContent = wrap.hidden ? '怎麼估的' : '收起「怎麼估的」';
  }
  host.addEventListener('click', onClick);

  return {
    /** 整頁重畫後把卡片搬回掛載點（沒有掛載點，例如正在顯示錯誤，就什麼都不做） */
    attach(slot) {
      if (alive && slot && host.parentNode !== slot) slot.appendChild(host);
    },
    /** 讀這個單位這個月的當日損益。quiet＝存檔後的靜默重讀：卡片沒在顯示就不再讀、讀失敗留著舊的 */
    async load(store, month, quiet) {
      const k = store + '|' + month;
      if (quiet && key === k && state === 'hide' && !inflight) return;
      const mine = ++seq;
      if (!quiet || key !== k) { state = 'hide'; paint(null); }
      key = k;
      inflight = true;
      let r = null;
      try { r = await call(ctx, 'getDailyPnl', { store_id: store, month }); } catch (e) { r = null; }
      if (!alive || mine !== seq) return;
      inflight = false;
      const next = cardState(r, thisMonth());
      if (quiet && next === 'hide' && state !== 'hide') return;
      try {
        state = next;
        paint(next === 'hide' ? null : r.data, !!quiet);
      } catch (e) {
        state = 'hide';
        paint(null);
      }
    },
    destroy() {
      alive = false;
      host.removeEventListener('click', onClick);
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  };
}
