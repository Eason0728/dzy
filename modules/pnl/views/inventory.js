/**
 * modules/pnl/views/inventory.js — 庫存盤點（2026-12-07；定案 ~/加盟名單平台/_brain_out/pnl-inventory/decisions.md）
 *   總部／央廚：分類（對到一組「上月／本月庫存盤點」損益科目）→ 品項（品名、單位、單價、數量、備註），離開格子就存；
 *     分類合計加總成本月庫存盤點，寫進本月損益。新月份沿用上次的分類與品項、數量空白。第一次使用可填上月期初。
 *   門市：營運系統該月最後一次「完成盤點」的商品類別金額，只能看；可以按「重新抓取」。
 *   定稿後整頁鎖住；管理者在本月損益解除定稿才可改。匯出 Excel、列印。
 *   排版與文字規則在 inventory-lib.js（純函式）；金額一律用後端算好的。
 */
'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import { call, errText } from '../lib/api.js';
import { loadXlsx } from '../lib/load-xlsx.js';
import { getSettings, storeOptions, settle, sel } from '../state.js';
import { currentMonth } from '../bridge.js';
import { monthPickerHtml, bindMonthPickers, loadingHtml, noticeHtml, errorHtml } from './common.js';
import { cellText, parseAmount } from './month-lib.js';
import { parseQty, visibleOptions, qtyText, diffInfo, lastText, canEstimate, estimateMissing, statusLine, exportRows, exportFilename, jobFinished, taipeiTime } from './inventory-lib.js';

const STYLE = `
.pv{font-size:calc(16px*var(--fz));line-height:1.55;container-type:inline-size}
.pv *{box-sizing:border-box}
.pv-pick{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px}
.pv-pick select{font:inherit;font-weight:600;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:10px;min-height:44px;padding:0 12px;max-width:100%}
.pv-pick .sp{flex:1}
.pv-st{color:var(--muted);margin:0 0 12px}
.pv-card{background:var(--card);border-radius:14px;margin-bottom:16px;overflow:hidden}
.pv-ch{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
.pv-ch h3{margin:0;font-size:calc(18px*var(--fz));flex:1 1 auto}
.pv-ch b{font-variant-numeric:tabular-nums;font-size:calc(18px*var(--fz))}
.pv-diff{font-size:calc(14px*var(--fz));color:var(--muted)}.pv-diff.warn{color:#8a5a12;background:#fff4d6;border-radius:6px;padding:1px 8px}
.pv-card.warn{box-shadow:inset 4px 0 0 #e0a24a}
.pv table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.pv th,.pv td{padding:6px 8px;border-top:1px solid var(--line);text-align:left;vertical-align:middle}
.pv th{font-weight:600;color:var(--muted);font-size:calc(14px*var(--fz));border-top:0}
.pv td.n,.pv th.n{text-align:right}
.pv .in{font:inherit;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:8px;min-height:40px;padding:0 8px;width:100%}
.pv .in.n{text-align:right}.pv .in.bad{border:1.5px solid var(--danger)}
.pv .in:disabled{background:transparent;border-color:transparent;color:var(--ink)}
.pv .btn{min-height:40px;white-space:nowrap;border-radius:10px}
.pv-link{font:inherit;color:var(--brand);background:none;border:0;padding:0;min-height:40px;cursor:pointer;white-space:nowrap}
.pv th,.pv td.n{white-space:nowrap}
.pv [data-open],.pv [data-est]{max-width:160px;margin-left:auto;display:block}
.pv-est{display:flex;gap:6px;align-items:center;justify-content:flex-end;min-height:40px;cursor:pointer}
.pv-link.red{color:var(--danger)}
.pv-foot{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:10px 16px;border-top:1px solid var(--line)}
.pv-msg{color:var(--muted);font-size:calc(14px*var(--fz))}.pv-msg.bad{color:var(--danger)}
.pv-g td small{display:block;color:var(--muted);font-size:calc(13px*var(--fz))}
.pv-tag{display:inline-block;font-size:calc(13px*var(--fz));color:var(--ok);background:var(--ok-light);border-radius:6px;padding:0 7px;margin-left:6px}
.pv-tag.off{color:var(--muted);background:var(--bg)}
@container (max-width:640px){.pv .hide-s{display:none}.pv th,.pv td{padding:6px 4px}}
@media print{.pv-pick,.pv-noprint,.pv-foot{display:none!important}.pv .in{border:0;padding:0}.pv-card{break-inside:avoid;box-shadow:none}}
`;

export function mountInventory(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true, seq = 0, settings = null, state = null, queue = Promise.resolve(), pollTimer = 0;
  const adding = { item: false, cat: false };   // 新增品項／新增分類送出中：回應回來前再按（連點、Enter）一律忽略
  const q = (s) => el.querySelector(s);
  const stores = () => storeOptions(settings, false).filter((x) => x.active !== false);
  const unitName = () => { const s = stores().filter((x) => x.store_id === sel.store)[0]; return s ? s.name || s.store_id : sel.store; };
  const editable = () => !!(state && state.can_write && state.mode === 'hq');
  const canOpening = () => !!(state && state.can_write && (state.mode === 'hq' || state.mode === 'store'));   // 期初所有單位都能填（上月沒有資料時才出現）

  // ---------- 畫面 ----------
  function groupsHtml(s) {
    if (!s.groups || !s.groups.length) return '';
    const open = canOpening(), estOk = canEstimate(s);
    return `<div class="pv-card" data-role="pv-groups"><div class="pv-ch"><h3>寫進本月損益</h3>${typeof s.total === 'number' ? `<b>${esc(cellText(s.total))}</b>` : ''}</div>
      <table class="pv-g"><thead><tr><th>損益科目</th><th class="n">上月庫存盤點</th><th class="n">本月庫存盤點</th></tr></thead><tbody>${s.groups.map((g) => {
        const opening = open && g.opening_allowed
          ? `<input class="in n" inputmode="decimal" data-open="${esc(g.now_id)}" aria-label="${esc(g.name)} 期初" placeholder="期初金額" value="${esc(g.last_source === '期初' ? cellText(g.last_amount) : '')}" data-saved="${esc(g.last_source === '期初' ? cellText(g.last_amount) : '')}">${estOk ? `<label class="pv-est"><input type="checkbox" data-open-est="${esc(g.now_id)}"${g.last_estimate ? ' checked' : ''}>這是估計值</label>` : ''}<small>上月沒有盤點資料：填上個月底實際盤點的金額${estOk ? '；沒有盤點就填估計金額並勾「這是估計值」' : ''}。只有上個月底真的沒有庫存才填 0</small>`
          : `${esc(lastText(g))}`;
        const est = typeof g.now_estimate === 'number' ? cellText(g.now_estimate) : '';
        const now = g.counted ? esc(cellText(g.now_amount))
          : editable() && estOk ? `<input class="in n" inputmode="decimal" data-est="${esc(g.now_id)}" aria-label="${esc(g.name)} 估計金額" placeholder="估計金額" value="${esc(est)}" data-saved="${esc(est)}"><small>${est ? '估計值，沒有實際盤點；之後填了數量就以盤點為準' : '還沒盤點。真的沒有盤點才在這裡填估計金額'}</small>`
            : est ? `${esc(est)}<small>估計值，沒有實際盤點</small>` : '<small>還沒盤點</small>';
        return `<tr data-role="pv-group" data-now="${esc(g.now_id)}"><td>${esc(g.name)}</td><td class="n">${opening}</td><td class="n">${now}</td></tr>`;
      }).join('')}</tbody></table>
      <p class="pv-msg" style="padding:8px 16px;margin:0">上月、本月兩格都有數字才算進損益（只填一格不算）。</p></div>`;
  }

  /** 下拉選單：只列已有的一組（kind pair）；「可新建一組」（kind new）一律不顯示。
   *  例外：這個分類現在算到的就是 kind new 的科目（舊資料）→ 只留它自己，名稱不帶括號，避免選單空掉 */
  function optionsHtml(s, cur) {
    return visibleOptions(s.options, cur).map((o) => `<option value="${esc(o.acc_id)}"${o.acc_id === cur ? ' selected' : ''}>${esc(o.name)}</option>`).join('');
  }

  function catOptionsHtml(s) {
    return (s.cats || []).map((c) => `<option value="${esc(c.cat_id)}">${esc(c.name)}</option>`).join('');
  }

  function itemRowHtml(c, it, open) {
    const dis = open ? '' : ' disabled';
    const f = (k, v, cls, ph) => `<input class="in${cls ? ' ' + cls : ''}" data-f="${k}" value="${esc(v)}" placeholder="${ph || ''}" aria-label="${esc((it.name || '新品項') + ' ' + ({ name: '品名', unit: '單位', price: '單價', qty: '數量', note: '備註' })[k])}"${k === 'price' || k === 'qty' ? ' inputmode="decimal"' : ''}${dis}>`;
    return `<tr data-role="pv-item" data-item="${esc(it.item_id || '')}" data-cat="${esc(c.cat_id)}">
      <td>${f('name', it.name || '', '', '品名')}</td><td class="hide-s">${f('unit', it.unit || '', '', '單位')}</td>
      <td>${f('price', it.item_id ? qtyText(it.price) : '', 'n', '單價')}</td><td>${f('qty', qtyText(it.qty), 'n', it.item_id ? '還沒盤' : '數量')}</td>
      <td class="n">${it.amount === null || it.amount === undefined ? '' : esc(cellText(it.amount))}</td>
      <td class="hide-s">${f('note', it.note || '', '', '備註')}</td>
      <td class="pv-noprint">${open && it.item_id ? `<button type="button" class="pv-link red" data-act="del-item" data-item="${esc(it.item_id)}" aria-label="刪除 ${esc(it.name)}">刪除</button>` : ''}</td></tr>`;
  }

  function catHtml(s, c) {
    const open = editable(), d = diffInfo(c);
    const head = open
      ? `<input class="in" style="max-width:220px" data-cat-name="${esc(c.cat_id)}" value="${esc(c.name)}" data-saved="${esc(c.name)}" aria-label="分類名稱">
         <select class="in" style="max-width:260px" data-cat-acc="${esc(c.cat_id)}" aria-label="${esc(c.name)} 算到哪一組">${optionsHtml(s, c.acc_id)}</select>`
      : `<h3>${esc(c.name)}</h3><span class="pv-msg">算到 ${esc(c.acc_name)}</span>`;
    return `<section class="pv-card${d.warn ? ' warn' : ''}" data-role="pv-cat" data-cat="${esc(c.cat_id)}"><div class="pv-ch">${head}
      ${d.text ? `<span class="pv-diff${d.warn ? ' warn' : ''}" data-role="pv-diff">${d.warn ? '差超過 30%，請再確認：' : ''}${esc(d.text)}</span>` : ''}
      <b>${c.counted ? esc(cellText(c.total)) : '<span class="pv-msg">還沒盤</span>'}</b></div>
      <table><thead><tr><th>品名</th><th class="hide-s">單位</th><th class="n">單價</th><th class="n">數量</th><th class="n">金額</th><th class="hide-s">備註</th><th class="pv-noprint"></th></tr></thead>
      <tbody>${c.items.map((it) => itemRowHtml(c, it, open)).join('')}${open ? itemRowHtml(c, { item_id: '', qty: null, amount: null }, true) : ''}</tbody></table>
      ${open ? `<div class="pv-foot"><button type="button" class="pv-link red" data-act="del-cat" data-cat="${esc(c.cat_id)}">刪除這個分類</button></div>` : ''}</section>`;
  }

  function hqHtml(s) {
    let h = groupsHtml(s);
    h += (s.cats || []).map((c) => catHtml(s, c)).join('');
    if (!s.cats || !s.cats.length) h += noticeHtml(esc, editable() ? '還沒有分類。先在下面新增一個分類，選它要算到哪一組（例如：制服），再新增品項。' : '這個月還沒有盤點。', 'pv-empty');
    if (editable()) {
      h += `<form class="pv-card pv-noprint" data-role="pv-add-item"><div class="pv-ch"><h3>新增品項</h3></div><div class="pv-foot" style="border-top:0">
        <input class="in" style="max-width:200px" data-role="pv-item-name" maxlength="40" placeholder="品名（例如：圍裙）" aria-label="新品項品名">
        <input class="in" style="max-width:90px" data-role="pv-item-unit" maxlength="10" placeholder="單位" aria-label="新品項單位">
        <input class="in n" style="max-width:110px" data-role="pv-item-price" inputmode="decimal" placeholder="單價" aria-label="新品項單價">
        <select class="in" style="max-width:220px" data-role="pv-item-cat" aria-label="這個品項屬於哪個分類"><option value="" selected>請選擇分類</option>${catOptionsHtml(s)}</select>
        <button type="submit" class="btn btn-primary"${adding.item ? ' disabled' : ''}>新增品項</button></div></form>`;
      h += `<form class="pv-card pv-noprint" data-role="pv-add-cat"><div class="pv-ch"><h3>新增分類</h3></div><div class="pv-foot" style="border-top:0">
        <input class="in" style="max-width:220px" data-role="pv-new-name" maxlength="30" placeholder="分類名稱（例如：制服）" aria-label="新分類名稱">
        <select class="in" style="max-width:280px" data-role="pv-new-acc" aria-label="算到哪一組"><option value="" selected>請選擇算到哪一組</option>${optionsHtml(s, '')}</select>
        <button type="submit" class="btn btn-primary"${adding.cat ? ' disabled' : ''}>新增分類</button></div></form>`;
    }
    return h;
  }

  function storeHtml(s) {
    const st = s.store || {}, f = st.finish;
    let h = '';
    if (f) h += `<p class="pv-st" data-role="pv-finish">用的是營運工具 ${esc(taipeiTime(f.at))} 的完成盤點（${esc(taipeiTime(f.fetched_at))} 抓取）</p>`;
    if (s.cats && s.cats.length) {
      h += `<div class="pv-card" data-role="pv-store-cats"><div class="pv-ch"><h3>營運工具的商品類別</h3>${typeof s.total === 'number' ? `<b>${esc(cellText(s.total))}</b>` : ''}</div>
        <table><thead><tr><th>商品類別</th><th class="n">金額</th><th>算到</th></tr></thead><tbody>${s.cats.map((c) => `<tr data-role="pv-store-cat"><td>${esc(c.name)}</td><td class="n">${esc(cellText(c.total))}</td><td>${esc(c.acc_id ? c.acc_name : '不計入')}${c.acc_id && c.auto ? '<span class="pv-tag">自動配對</span>' : ''}${!c.acc_id ? '<span class="pv-tag off">沒有對到科目</span>' : ''}</td></tr>`).join('')}</tbody></table>
        <p class="pv-msg" style="padding:8px 16px;margin:0">金額照營運工具算，這裡不能改；要改請到營運工具重新盤點。${s.is_admin ? '對到哪個科目在 設定 → 門市盤點分類對照 改。' : ''}</p></div>`;
    }
    h += groupsHtml(s);
    return h;
  }

  function render() {
    const b = q('[data-role="pv-body"]');
    if (!b || !state) return;
    const s = state;
    const line = s.note || statusLine(s);
    let h = line ? `<p class="pv-st" data-role="pv-note">${esc(line)}</p>` : '';
    if (s.mode === 'hq') h += hqHtml(s);
    else if (s.mode === 'store') h += storeHtml(s);
    const acts = [];
    if (s.mode === 'store' && s.can_write && s.store && s.store.code && s.month >= s.store.from) acts.push('<button type="button" class="btn soft" data-act="sync">重新抓取</button>');
    if (s.mode !== 'none') acts.push('<button type="button" class="btn soft" data-act="xlsx">匯出 Excel</button>', '<button type="button" class="btn soft" data-act="print">列印</button>');
    h += acts.length ? `<div class="pv-pick pv-noprint">${acts.join('')}<span class="pv-msg" data-role="pv-live" role="status"></span></div>` : '';
    const act = document.activeElement, keep = act && b.contains(act) ? keyOf(act) : '';
    b.innerHTML = h;
    if (keep) { const x = b.querySelector(keep); if (x) x.focus({ preventScroll: true }); }
  }

  /** 重畫後游標回到同一格（下一格）：用 data 屬性找回來 */
  function keyOf(x) {
    const tr = x.closest('[data-role="pv-item"]');
    if (tr && x.dataset.f) return `[data-role="pv-item"][data-item="${tr.dataset.item}"][data-cat="${tr.dataset.cat}"] [data-f="${x.dataset.f}"]`;
    if (x.dataset.open) return `[data-open="${x.dataset.open}"]`;
    if (x.dataset.openEst) return `[data-open-est="${x.dataset.openEst}"]`;
    if (x.dataset.est) return `[data-est="${x.dataset.est}"]`;
    return '';
  }

  async function load() {
    const mine = ++seq, store = sel.store, month = sel.month;
    clearTimeout(pollTimer); pollTimer = 0;
    q('[data-role="pv-body"]').innerHTML = loadingHtml();
    const r = await call(ctx, 'getInventory', { store_id: store, month });
    if (!alive || mine !== seq) return;
    if (!r.ok || !r.data) { q('[data-role="pv-body"]').innerHTML = errorHtml(esc, errText(r)); return; }
    state = r.data;
    render();
  }

  /** 寫入一律排隊（同一頁連續改不會互相蓋）；成功就用後端回的整頁資料重畫。check(新資料)：回一句話＝其實沒做到，顯示它而不是 okText */
  function save(payload, okText, force, check) {
    const store = sel.store, month = sel.month;
    queue = queue.then(async () => {
      if (!force && (!alive || store !== sel.store || month !== sel.month)) return;   // force：切走當下還停在格子裡，照樣存
      const live = q('[data-role="pv-live"]');
      if (live) live.textContent = '存檔中…';
      const r = await call(ctx, 'saveInventory', Object.assign({ store_id: store, month }, payload));
      if (!alive || store !== sel.store || month !== sel.month) { if (!r.ok && alive) ctx.ui.toast(errText(r), 'danger'); return; }
      if (!r.ok) {
        ctx.ui.toast(errText(r), 'danger');
        if (r.error === 'LOCKED' || r.error === 'NOT_FOUND' || r.error === 'CONFLICT') await load();
        else render();
        return false;
      }
      state = r.data;
      render();
      const l2 = q('[data-role="pv-live"]'), bad = check ? check(state) : '';
      if (l2) l2.textContent = bad || okText || '已存';
      if (bad) { ctx.ui.toast(bad, 'danger'); return false; }
      return true;
    }).catch(() => { if (alive) ctx.ui.toast('沒存成功，請再試一次', 'danger'); return false; });
    return queue;   // 解析成 true＝存成功、false＝失敗（已提示）、undefined＝已切走沒送
  }

  /** 新增品項／分類表單送出：送出中擋住再次送出；失敗時把剛填的內容放回重畫後的表單，讓人直接再送 */
  const FORM_FIELDS = { item: ['pv-item-name', 'pv-item-unit', 'pv-item-price', 'pv-item-cat'], cat: ['pv-new-name', 'pv-new-acc'] };
  function submitOnce(kind, form, payload, okText) {
    if (adding[kind]) return;
    adding[kind] = true;
    const btn = form.querySelector('[type=submit]');
    if (btn) btn.disabled = true;
    const vals = FORM_FIELDS[kind].map((r) => { const x = form.querySelector(`[data-role="${r}"]`); return [r, x ? x.value : '']; });
    save(payload, okText).then((ok) => {
      adding[kind] = false;
      const f = q(`[data-role="${kind === 'item' ? 'pv-add-item' : 'pv-add-cat'}"]`);
      if (!f) return;
      if (ok === false) vals.forEach((v) => { const x = f.querySelector(`[data-role="${v[0]}"]`); if (x) x.value = v[1]; });
      const b2 = f.querySelector('[type=submit]');
      if (b2) b2.disabled = false;
    });
  }

  // ---------- 動作 ----------
  function saveItemRow(tr, force) {
    const v = (k) => { const x = tr.querySelector(`[data-f="${k}"]`); return x ? x.value.trim() : ''; };
    const id = tr.dataset.item, name = v('name');
    if (!id && !name) return;                                           // 新增列還沒打品名：先不存
    const price = parseQty(v('price'), '單價'), qty = parseQty(v('qty'), '數量');
    const bad = price.error || qty.error || (!name ? '請輸入品名' : '');
    tr.querySelectorAll('.in').forEach((x) => x.classList.remove('bad'));
    if (bad) {
      const k = price.error ? 'price' : qty.error ? 'qty' : 'name';
      tr.querySelector(`[data-f="${k}"]`).classList.add('bad');
      ctx.ui.toast(bad, 'warn');
      return;
    }
    const cat = (state.cats || []).filter((c) => c.cat_id === tr.dataset.cat)[0];
    const old = cat && id ? cat.items.filter((it) => it.item_id === id)[0] : null;
    const next = { name, unit: v('unit'), price: price.value === null ? 0 : price.value, qty: qty.value, note: v('note') };
    if (old && old.name === next.name && (old.unit || '') === next.unit && old.price === next.price && old.qty === next.qty && (old.note || '') === next.note) return;
    save(Object.assign({ op: 'saveItem', cat_id: tr.dataset.cat }, id ? { item_id: id, base_ver: old ? old.ver || '' : '' } : {}, next), '', force);   // base_ver：別人先改過 → CONFLICT，重新載入
  }

  function itemVer(id) {
    for (const c of (state && state.cats) || []) for (const it of c.items || []) if (it.item_id === id) return it.ver || '';
    return '';
  }

  async function confirmDanger(title, line) {
    const v = await ctx.ui.dialog({ title, body: line, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '刪除', value: 'ok', variant: 'danger' }] });
    return v === 'ok' && alive;
  }

  async function doExport(btn) {
    btn.disabled = true;
    try {
      const X = await loadXlsx();
      const ws = X.utils.aoa_to_sheet(exportRows(state, unitName()));
      const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, ws, '庫存盤點');
      X.writeFile(wb, exportFilename(unitName(), state.month));
    } catch (e) {
      ctx.ui.toast('匯出失敗，請重新整理再試', 'danger');
    } finally { btn.disabled = false; }
  }

  async function doSync(btn) {
    btn.disabled = true;
    const since = new Date().toISOString(), store = sel.store, month = sel.month;
    const r = await call(ctx, 'saveInventory', { store_id: store, month, op: 'syncStore' });
    if (!alive || store !== sel.store || month !== sel.month) return;
    btn.disabled = false;
    if (!r.ok) { ctx.ui.toast(errText(r), 'danger'); return; }
    state = r.data;
    render();
    if (!r.data.queued) { ctx.ui.toast(syncText(r.data.sync_result && r.data.sync_result.code), 'ok'); return; }
    let tries = 0;
    const poll = async () => {
      pollTimer = 0;
      if (!alive || store !== sel.store || month !== sel.month) return;
      const g = await call(ctx, 'getInventory', { store_id: store, month });
      if (!alive || store !== sel.store || month !== sel.month) return;
      if (g.ok && g.data) { state = g.data; render(); }
      const job = g.ok && g.data && g.data.store ? g.data.store.job : null;
      if (jobFinished(job, since)) { ctx.ui.toast(job.status === 'done' ? syncText(g.data.store.sync && g.data.store.sync.code) : '抓取失敗，請稍後再試', job.status === 'done' ? 'ok' : 'danger'); return; }
      if (++tries < 40) pollTimer = setTimeout(poll, 3000);
      else ctx.ui.toast('還在排隊，晚點再回來看', 'warn');
    };
    pollTimer = setTimeout(poll, 2000);
  }

  function syncText(code) {
    return ({ OK: '已抓到最新的完成盤點', NO_FINISH: '營運工具這個月還沒有完成盤點', NOT_CONFIGURED: '營運工具的盤點連線還沒設定', LOCKED: '這個月已定稿，不再抓取' })[code] || '抓取沒有成功（' + (code || '未知') + '），請稍後再試';
  }

  // ---------- 事件 ----------
  async function onClick(e) {
    const t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t || !el.contains(t)) return;
    const a = t.dataset.act;
    if (a === 'pnl-retry') { if (settings) load(); else init(); return; }
    if (!state) return;
    if (a === 'xlsx') doExport(t);
    else if (a === 'print') window.print();
    else if (a === 'sync') doSync(t);
    else if (!editable()) return;
    else if (a === 'del-item') { if (await confirmDanger('刪除這個品項？', '刪除後要重新新增才會回來。')) save({ op: 'deleteItem', item_id: t.dataset.item, base_ver: itemVer(t.dataset.item) }, '已刪除'); }
    else if (a === 'del-cat') { if (await confirmDanger('刪除這個分類？', '分類裡的品項會一起刪除，這個月那一組的本月庫存盤點也會清掉。')) save({ op: 'deleteCat', cat_id: t.dataset.cat }, '已刪除'); }
  }
  function onFocusOut(e) {
    const x = e.target;
    if (!x.classList || !x.classList.contains('in')) return;
    if (x.dataset.open !== undefined) {   // 期初：總部、央廚、門市都可以
      if (!canOpening() || x.value.trim() === x.dataset.saved) return;
      const v = parseAmount(x.value);
      if (v.error) { x.classList.add('bad'); ctx.ui.toast(v.error, 'warn'); return; }
      const box = q(`[data-open-est="${x.dataset.open}"]`), est = !!(box && box.checked) && v.amount > 0;
      save(Object.assign({ op: 'setOpening', now_id: x.dataset.open, amount: v.empty ? null : v.amount }, est ? { estimate: true } : {}), est ? '期初已存（估計值）' : '期初已存', false, est ? (s) => estimateMissing(s, x.dataset.open, 'last_estimate') : null);
      return;
    }
    if (!editable()) return;
    if (x.dataset.est !== undefined) {   // 這個月真的沒盤點：這一組的估計金額；清空＝拿掉
      if (x.value.trim() === x.dataset.saved) return;
      const v = parseAmount(x.value);
      if (v.error) { x.classList.add('bad'); ctx.ui.toast(v.error, 'warn'); return; }
      save({ op: 'setEstimate', now_id: x.dataset.est, amount: v.empty ? null : v.amount }, v.empty ? '已拿掉估計值' : '估計值已存', false, v.empty ? null : (s) => estimateMissing(s, x.dataset.est, 'now_estimate'));
      return;
    }
    const tr = x.closest('[data-role="pv-item"]');
    if (tr) { if (!tr.contains(e.relatedTarget)) saveItemRow(tr); return; }   // 同一列換格子先不存，離開這一列才存
    if (x.dataset.catName !== undefined && x.value.trim() !== x.dataset.saved) {
      const c = state.cats.filter((k) => k.cat_id === x.dataset.catName)[0];
      if (c) save({ op: 'saveCat', cat_id: c.cat_id, name: x.value.trim(), acc_id: c.acc_id });
    }
  }
  function onChange(e) {
    const x = e.target, role = x.getAttribute('data-role');
    if (role === 'pnl-store' || role === 'pnl-month') { if (role === 'pnl-store') sel.store = x.value; else sel.month = x.value; load(); return; }
    if (x.dataset.openEst !== undefined && canOpening()) {   // 格子裡已經有金額：勾／取消當下就存（剛打完還在存的排在後面）；還沒填的等填完一起存
      const box = q(`[data-open="${x.dataset.openEst}"]`), v = parseAmount(box ? box.value : '');
      if (!v.error && v.amount > 0) save(Object.assign({ op: 'setOpening', now_id: x.dataset.openEst, amount: v.amount }, x.checked ? { estimate: true } : {}), x.checked ? '已標成估計值' : '已改成實際盤點', false, x.checked ? (s) => estimateMissing(s, x.dataset.openEst, 'last_estimate') : null);
      return;
    }
    if (x.dataset.catAcc !== undefined && editable()) {
      const c = state.cats.filter((k) => k.cat_id === x.dataset.catAcc)[0];
      if (c) save({ op: 'saveCat', cat_id: c.cat_id, name: c.name, acc_id: x.value });
    }
  }
  function onSubmit(e) {
    const role = e.target.getAttribute('data-role'), f = (r) => e.target.querySelector(`[data-role="${r}"]`);
    if (role === 'pv-add-item') {
      e.preventDefault();
      if (!editable()) return;
      const name = f('pv-item-name').value.trim(), catId = f('pv-item-cat').value, price = parseQty(f('pv-item-price').value, '單價');
      f('pv-item-name').classList.remove('bad'); f('pv-item-cat').classList.remove('bad'); f('pv-item-price').classList.remove('bad');
      if (!name) { f('pv-item-name').classList.add('bad'); ctx.ui.toast('請輸入品名', 'warn'); return; }
      if (!catId) { f('pv-item-cat').classList.add('bad'); ctx.ui.toast(state.cats && state.cats.length ? '請選擇這個品項屬於哪個分類' : '還沒有分類，請先在下面新增分類', 'warn'); return; }
      if (price.error) { f('pv-item-price').classList.add('bad'); ctx.ui.toast(price.error, 'warn'); return; }
      submitOnce('item', e.target, { op: 'saveItem', cat_id: catId, name, unit: f('pv-item-unit').value.trim(), price: price.value === null ? 0 : price.value, qty: null, note: '' }, '已新增品項');
      return;
    }
    if (role !== 'pv-add-cat') return;
    e.preventDefault();
    const name = f('pv-new-name').value.trim(), acc = f('pv-new-acc').value;
    if (!name) { ctx.ui.toast('請輸入分類名稱', 'warn'); return; }
    if (!acc) { f('pv-new-acc').classList.add('bad'); ctx.ui.toast('請選擇這個分類要算到哪一組', 'warn'); return; }
    submitOnce('cat', e.target, { op: 'saveCat', name, acc_id: acc }, '已新增分類');
  }
  function onKeydown(e) {
    const x = e.target;
    if (e.isComposing || e.key !== 'Enter' || !x.classList || !x.classList.contains('in') || x.tagName !== 'INPUT') return;
    if (x.closest('[data-role="pv-add-cat"],[data-role="pv-add-item"]')) return;
    e.preventDefault();
    const cells = Array.from(el.querySelectorAll('input.in:not([disabled])')), next = cells[cells.indexOf(x) + (e.shiftKey ? -1 : 1)];
    if (next) { next.focus(); next.select(); } else x.blur();
  }

  async function init() {
    const mine = ++seq;
    el.innerHTML = loadingHtml();
    const s = await getSettings(ctx);
    if (!alive || mine !== seq) return;
    if (!s.ok || !s.data) { el.innerHTML = errorHtml(esc, errText(s)); return; }
    settings = s.data;
    const list = stores();
    if (!list.length) { el.innerHTML = noticeHtml(esc, '目前沒有你可以看的單位', 'pnl-nostore'); return; }
    settle(list, ctx.params);
    el.innerHTML = `<style data-pnl="inventory">${STYLE}</style><div class="pv" data-role="pv-root"><div class="pv-pick">
      <select aria-label="單位" data-role="pnl-store">${sortUnits(list, (x) => x.store_id).map((x) => `<option value="${esc(x.store_id)}"${x.store_id === sel.store ? ' selected' : ''}>${esc(x.name || x.store_id)}</option>`).join('')}</select>
      ${monthPickerHtml(esc, { value: sel.month, max: currentMonth(), role: 'pnl-month', cls: '' })}</div>
      <div data-role="pv-body"></div></div>`;
    await load();
  }

  const on = [['click', onClick], ['focusout', onFocusOut], ['change', onChange], ['submit', onSubmit], ['keydown', onKeydown]];
  on.forEach((x) => el.addEventListener(x[0], x[1]));
  const offMp = bindMonthPickers(el);
  init();
  return function unmount() {
    offMp();
    const act = document.activeElement;
    if (act && el.contains(act) && act.classList.contains('in')) { const tr = act.closest('[data-role="pv-item"]'); if (tr && editable()) saveItemRow(tr, true); }
    alive = false;
    clearTimeout(pollTimer);
    on.forEach((x) => el.removeEventListener(x[0], x[1]));
  };
}

