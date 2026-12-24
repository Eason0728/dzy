/**
 * 送單（spec §4、§7、§14）：選表單 → 填 → 拍照 → 預覽路線 → 送出。
 * - 請購：品項明細（金額由 apvCalcAmount 算，伺服器會重算並忽略前端金額）、廠商、用途、需求日、照片選填。
 * - 個人代墊（2026-11-18）：支出日、類別、金額、說明、收據照片 1～5 張；錢還給送件人。
 * - 單位請款（2026-11-18）：希望付款日、類別、金額、廠商名稱（可從匯款清單的廠商選）、說明、單據照片 1～5 張。
 * - 單位請款：後端開關開著走固定三關（spec §18，不分金額，沒填金額也能預告）；關著或舊後端照核決權限簽、最後一關財務部主管。個人代墊照 docs/approvals/adv-matrix.md 的表，簽完都進財務部匯款清單。舊「費用請款」只剩退回再送。
 * - 人事異動：離職／調職／調薪；離職要本人簽名（本人送＝簽名板；主管替送＝對象線上簽或附紙本簽名照）。
 * - 差旅餐費（2026-12-13）：出差起訖日、逐筆交通與停車、餐費由系統依出差單自動給；金額全由後端試算（apvTravelQuote），前端不算錢。畫面在 travel-form.js；
 *   只有後端開關（apvTravelCfgGet.on）開著才出現這個分頁；已存在的差旅單被退回後仍可改完再送（不看開關）。
 * - 草稿：請購／請款存 localStorage dzy.u.<id>.apv_draft_<type>；人事單不存（含薪資，spec §14.7）。照片檔號不存進草稿（未綁定 24 小時會被清）。
 * - 送出帶 client_id；失敗重試沿用同一個 client_id（後端同 sender＋client_id 回原單），成功後才換新的。
 * - 改完再送：?resubmit=<單號> → apvGet 帶入內容 → apvResubmit {id, rev, body, files}。
 */
'use strict';

import {
  TYPES, TYPE_LABEL, REMIT_TYPES, PAY_TYPES, CATEGORY, KIND_LABEL, ROLE_LABEL, DEPT_LABEL, calcPurchase, checkExpenseAmount, toNum, money,
  loadDraft, saveDraft, clearDraft, newClientId, errText, isConflict, dateYearRange, dateRangeMsg, DRAFT_TYPES, isMatrixRoute,
  CAT_NEW, CAT_SAVED, CAT_NOTE_MAX, advCatState, resolveAdvCat, loadAdvCats, rememberAdvCat, forgetAdvCat
} from '../lib.js';
import { createPhotoPicker, domOf } from '../widgets.js';
import { routeHtml } from '../route-text.js';
import { routeBodyHtml } from '../route-card.js';
import { ensureSubmitStyle } from '../submit-style.js';
import { uploadSignature } from '../photo.js';
import { mountTravelForm } from './travel-form.js';
import { stateFromDraft, stateFromBody } from '../travel-state.js';

function store() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } }

export function mountSubmit(el, ctx) {
  ensureSubmitStyle();
  const esc = ctx.fmt.esc;
  const userId = ctx.user && ctx.user.id;
  let alive = true;
  let type = 'advance';
  let vendorNames = null;   // 單位請款的廠商名稱建議（apvVendorNames，只讀一次）
  // 送單、上傳收據都要同仁帳號（後端 c.me.opened）；系統帳號（admin 等）先講清楚，免得收據上傳被當成登入過期（2026-11-02）
  const sysAcct = !!(ctx.user && ctx.user.role && ctx.user.role !== 'staff');
  let resub = null;       // {id, rev, step, files:[...]} 改完再送
  let clientId = newClientId();
  let picker = null;      // 照片挑選器
  let pad = null;         // 離職簽名板
  let saveTimer = null;
  let sending = false;
  let dirty = false;      // 有還沒寫進草稿的修改
  let travelCfg = null;   // apvTravelCfgGet 的 data（站名、地標、費率快照、開關 on）；null＝還沒讀到或讀不到
  let tform = null;       // 差旅餐費表單（travel-form.js）

  const today = () => ctx.fmt.date(new Date());
  const DATE_ATTR = () => { const r = dateYearRange(today()); return r ? ` min="${r.min}" max="${r.max}"` : ''; };   // 日期欄只能選今天前後一年（後端同規則）

  // ── 表單 HTML ───────────────────────────────────────
  // 欄位名稱：不寫「必填」，可以不填的才標「選填」（對照 build() 的驗證）；必填欄位加 aria-required
  const lab = (id, text, opt) => `<label class="field-label" for="${id}">${text}${opt ? '<span class="apv-opt">選填</span>' : ''}</label>`;
  const grp = (text, opt) => `<div class="field-label">${text}${opt ? '<span class="apv-opt">選填</span>' : ''}</div>`;
  const REQ = ' aria-required="true"';
  function itemRow(it, i) {
    return `<div class="stack apv-item" data-role="item-row" data-i="${i}">
      <div class="field">${lab(`it-name-${i}`, '品名')}<input class="input" id="it-name-${i}" data-f="name" maxlength="60"${REQ} value="${esc(it.name || '')}"></div>
      <div class="form-grid-2">
        <div class="field">${lab(`it-qty-${i}`, '數量')}<input class="input" id="it-qty-${i}" data-f="qty" type="number" inputmode="decimal" step="0.01" min="0"${REQ} value="${esc(it.qty === undefined ? '' : it.qty)}"></div>
        <div class="field">${lab(`it-unit-${i}`, '單位')}<input class="input" id="it-unit-${i}" data-f="unit" maxlength="8"${REQ} value="${esc(it.unit || '')}"></div>
        <div class="field">${lab(`it-price-${i}`, '單價（元）')}<input class="input" id="it-price-${i}" data-f="price" type="number" inputmode="numeric" step="1" min="0"${REQ} value="${esc(it.price === undefined ? '' : it.price)}"></div>
        <div class="field"><div class="field-label">小計</div><div data-role="subtotal">—</div></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-secondary" data-act="del-item" data-i="${i}">刪除這列</button></div>
    </div>`;
  }
  function purchaseHtml(v) {
    const items = Array.isArray(v.items) && v.items.length ? v.items : [{}];
    return `
      <div class="stack" data-role="items">${items.map(itemRow).join('')}</div>
      <div class="btn-row"><button type="button" class="btn btn-secondary" data-act="add-item">新增品項</button><span class="field-hint">最多 30 列</span></div>
      <div class="card-row"><div class="card-title">合計</div><div data-role="total">NT$ 0</div></div>
      <div class="field">${lab('f-vendor', '廠商', true)}<input class="input" id="f-vendor" data-field="vendor" maxlength="60" value="${esc(v.vendor || '')}"></div>
      <div class="field">${lab('f-purpose', '用途')}<textarea class="input" id="f-purpose" data-field="purpose" rows="2" maxlength="200"${REQ}>${esc(v.purpose || '')}</textarea></div>
      <div class="field">${lab('f-need', '需求日')}<input class="input" id="f-need" data-field="need_date" type="date"${DATE_ATTR()}${REQ} value="${esc(v.need_date || '')}"></div>
      <div class="field">${grp('照片', true)}<div data-role="photo-slot"></div></div>`;
  }
  function expenseHtml(v) {
    const cat = Object.keys(CATEGORY).map((k) => `<option value="${k}"${v.category === k ? ' selected' : ''}>${esc(CATEGORY[k])}</option>`).join('');
    const vendor = v.payee === 'vendor';
    return `
      <div class="apv-row3">
        <div class="field">${lab('f-amount', '金額（元）')}<input class="input" id="f-amount" data-field="amount" type="number" inputmode="numeric" step="1" min="1"${REQ} value="${esc(v.amount === undefined ? '' : v.amount)}"></div>
        <div class="field">${lab('f-date', '支出日')}<input class="input" id="f-date" data-field="spend_date" type="date"${DATE_ATTR()}${REQ} value="${esc(v.spend_date || today())}"></div>
        <div class="field">${lab('f-cat', '類別')}<select class="input" id="f-cat" data-field="category"${REQ}>${cat}</select></div>
      </div>
      <div class="field">${lab('f-desc', '說明')}<textarea class="input" id="f-desc" data-field="desc" rows="2" maxlength="200"${REQ}>${esc(v.desc || '')}</textarea></div>
      <div class="field">${grp('付款對象')}
        <div class="apv-choices"><div class="checkbox-row"><input type="radio" name="payee" id="f-payee-self" value="self" data-field="payee"${vendor ? '' : ' checked'}><label for="f-payee-self">我先代墊，請還給我</label></div>
        <div class="checkbox-row"><input type="radio" name="payee" id="f-payee-vendor" value="vendor" data-field="payee"${vendor ? ' checked' : ''}><label for="f-payee-vendor">直接付給廠商</label></div></div></div>
      <div class="field" data-role="vendor-name"${vendor ? '' : ' hidden'}>${lab('f-vname', '廠商名稱')}<input class="input" id="f-vname" data-field="vendor_name" maxlength="60" value="${esc(v.vendor_name || '')}"></div>
      <div class="field">${grp('收據照片')}<div data-role="photo-slot"></div></div>`;
  }
  function catOptions(v) {
    return Object.keys(CATEGORY).map((k) => `<option value="${k}"${v.category === k ? ' selected' : ''}>${esc(CATEGORY[k])}</option>`).join('');
  }
  /** 個人代墊的類別下拉：既有六項、本機記住的自訂類別、最後「＋ 新增自訂類別」；選了新增就多一個名稱輸入框（2026-12-15） */
  function advCatState_(v) { const saved = loadAdvCats(store(), userId); return { saved, st: advCatState(v, saved) }; }
  function advCatField(v) {
    const { saved, st } = advCatState_(v);
    const opt = (val, label) => `<option value="${esc(val)}"${st.sel === val ? ' selected' : ''}>${esc(label)}</option>`;
    const opts = Object.keys(CATEGORY).map((k) => opt(k, CATEGORY[k])).concat(saved.map((n) => opt(CAT_SAVED + n, n)), [opt(CAT_NEW, '＋ 新增自訂類別')]).join('');
    return `<div class="field">${lab('f-cat', '類別')}<select class="input" id="f-cat" data-field="category"${REQ}>${opts}</select>
          <div data-role="cat-rm"${st.sel.indexOf(CAT_SAVED) === 0 ? '' : ' hidden'}><button type="button" class="apv-link" data-act="rm-cat">從選單移除這個類別</button></div></div>`;
  }
  /** 自訂類別名稱：整列寬，放在「金額、日期、類別」那一列下面（選了「＋ 新增自訂類別」才顯示） */
  function advCatNewField(v) {
    const { st } = advCatState_(v);
    return `<div class="field" data-role="cat-new"${st.sel === CAT_NEW ? '' : ' hidden'}>${lab('f-catnote', `自訂類別名稱（最多 ${CAT_NOTE_MAX} 字）`)}<input class="input" id="f-catnote" data-field="category_note" autocomplete="off"${REQ} value="${esc(st.note)}"></div>`;
  }
  function advanceHtml(v) {
    return `
      <p class="apv-intro">你先墊了錢，請公司還給你。下個月 10 號會將代墊款項撥款到個人帳戶。</p>
      <div class="apv-row3">
        <div class="field">${lab('f-amount', '金額（元）')}<input class="input" id="f-amount" data-field="amount" type="number" inputmode="numeric" step="1" min="1"${REQ} value="${esc(v.amount === undefined ? '' : v.amount)}"></div>
        <div class="field">${lab('f-date', '支出日')}<input class="input" id="f-date" data-field="spend_date" type="date"${DATE_ATTR()}${REQ} value="${esc(v.spend_date || today())}"></div>
        ${advCatField(v)}
      </div>
      ${advCatNewField(v)}
      <div class="field">${lab('f-desc', '說明')}<textarea class="input" id="f-desc" data-field="desc" rows="2" maxlength="200"${REQ}>${esc(v.desc || '')}</textarea></div>
      <div class="field">${grp('收據照片')}<div data-role="photo-slot"></div></div>`;
  }
  /** 選到「新增自訂類別」才顯示名稱框；選到本機記住的項目才顯示「從選單移除」 */
  function syncCat() {
    const root = formEl();
    if (!root || type !== 'advance') return;
    const sel = fieldVal(root, 'category') || '';
    const nw = root.querySelector('[data-role="cat-new"]');
    const rm = root.querySelector('[data-role="cat-rm"]');
    if (nw) nw.hidden = sel !== CAT_NEW;
    if (rm) rm.hidden = sel.indexOf(CAT_SAVED) !== 0;
  }
  function unitpayHtml(v) {
    const opts = (vendorNames || []).map((n) => `<option value="${esc(n)}"></option>`).join('');
    return `
      <p class="apv-intro">請公司直接付錢給廠商。簽完後財務部依廠商帳戶匯款。</p>
      <div class="apv-row3">
        <div class="field">${lab('f-amount', '金額（元）')}<input class="input" id="f-amount" data-field="amount" type="number" inputmode="numeric" step="1" min="1"${REQ} value="${esc(v.amount === undefined ? '' : v.amount)}"></div>
        <div class="field">${lab('f-pdate', '希望付款日')}<input class="input" id="f-pdate" data-field="pay_date" type="date"${DATE_ATTR()}${REQ} value="${esc(v.pay_date || '')}"></div>
        <div class="field">${lab('f-cat', '類別')}<select class="input" id="f-cat" data-field="category"${REQ}>${catOptions(v)}</select></div>
      </div>
      <div class="field">${lab('f-vname', '付款對象：廠商名稱')}<input class="input" id="f-vname" data-field="vendor_name" maxlength="60" list="f-vname-list" autocomplete="off"${REQ} value="${esc(v.vendor_name || '')}"><datalist id="f-vname-list" data-role="vendor-list">${opts}</datalist>
        <p class="field-hint">打字會出現財務部已設定帳戶的廠商；新廠商直接打全名，財務部匯款前會補帳戶。</p></div>
      <div class="field">${lab('f-desc', '說明')}<textarea class="input" id="f-desc" data-field="desc" rows="2" maxlength="200"${REQ}>${esc(v.desc || '')}</textarea></div>
      <div class="field">${grp('單據照片')}<p class="field-hint" style="margin-top:0;margin-bottom:var(--space-2)">報價單、發票或請款單</p><div data-role="photo-slot"></div></div>`;
  }
  async function loadVendorNames() {
    if (vendorNames) return;
    let r;
    try { r = await ctx.api.call('approvals', 'apvVendorNames', {}); } catch (e) { return; }
    if (!alive || !r || !r.ok || !r.data) return;
    vendorNames = Array.isArray(r.data.names) ? r.data.names : [];
    const dl = el.querySelector('[data-role="vendor-list"]');
    if (dl) dl.innerHTML = vendorNames.map((n) => `<option value="${esc(n)}"></option>`).join('');
  }
  function personnelHtml(v) {
    const kind = v.kind || 'leave';
    const mode = v.mode || 'self';          // leave：self 本人送｜other 主管替送
    const signMode = v.signMode || 'online'; // other：online 對象線上簽｜paper 附紙本
    const sel = (k) => `<option value="${k}"${kind === k ? ' selected' : ''}>${esc(KIND_LABEL[k])}</option>`;
    const needSubject = !(kind === 'leave' && mode === 'self');
    const from = v.from || {};
    const to = v.to || {};
    // 原本／改成：用小標題分段（不再是卡片包卡片）；原單位、原職稱、原薪資、新職稱可以不填，其餘必填（對照 build()）
    return `
      <div class="form-grid-2">
        <div class="field">${lab('f-kind', '種類')}<select class="input" id="f-kind" data-field="kind" data-rerender="1"${REQ}>${sel('leave')}${sel('transfer')}${sel('raise')}</select></div>
        <div class="field">${lab('f-eff', kind === 'leave' ? '最後上班日' : '生效日')}<input class="input" id="f-eff" data-field="effective" type="date"${DATE_ATTR()}${REQ} value="${esc(v.effective || '')}">${kind === 'leave' ? '<p class="field-hint">填最後一天上班的日期</p>' : ''}</div>
      </div>
      ${kind === 'leave' ? `<div class="field">${grp('誰要離職')}
        <div class="apv-choices"><div class="checkbox-row"><input type="radio" name="mode" id="f-mode-self" value="self" data-field="mode" data-rerender="1"${mode === 'self' ? ' checked' : ''}><label for="f-mode-self">我自己</label></div>
        <div class="checkbox-row"><input type="radio" name="mode" id="f-mode-other" value="other" data-field="mode" data-rerender="1"${mode === 'other' ? ' checked' : ''}><label for="f-mode-other">替同仁送（主管／人資）</label></div></div></div>` : ''}
      ${needSubject ? `<div class="field">${lab('f-subject', '對象同仁編號（DZY）')}<input class="input" id="f-subject" data-field="subject" maxlength="12" placeholder="DZY9xx"${REQ} value="${esc(v.subject || '')}"></div>` : ''}
      <section class="apv-sec" aria-labelledby="apv-sec-from"><h3 class="apv-sec-title" id="apv-sec-from">原本</h3><div class="form-grid-2">
        <div class="field">${lab('f-fu', '單位', true)}<input class="input" id="f-fu" data-field="from_unit" maxlength="30" value="${esc(from.unit || '')}"></div>
        <div class="field">${lab('f-ft', '職稱', true)}<input class="input" id="f-ft" data-field="from_title" maxlength="30" value="${esc(from.title || '')}"></div>
        ${kind === 'raise' ? `<div class="field">${lab('f-fp', '薪資（元）', true)}<input class="input" id="f-fp" data-field="from_pay" type="number" inputmode="numeric" min="0" value="${esc(from.pay === undefined ? '' : from.pay)}"></div>` : ''}
      </div></section>
      ${kind === 'leave' ? '' : `<section class="apv-sec" aria-labelledby="apv-sec-to"><h3 class="apv-sec-title" id="apv-sec-to">改成</h3><div class="form-grid-2">
        ${kind === 'transfer' ? `<div class="field">${lab('f-tu', '新單位')}<input class="input" id="f-tu" data-field="to_unit" maxlength="30"${REQ} value="${esc(to.unit || '')}"></div>
        <div class="field">${lab('f-tt', '新職稱', true)}<input class="input" id="f-tt" data-field="to_title" maxlength="30" value="${esc(to.title || '')}"></div>` : `<div class="field">${lab('f-tp', '新薪資（元）')}<input class="input" id="f-tp" data-field="to_pay" type="number" inputmode="numeric" min="1"${REQ} value="${esc(to.pay === undefined ? '' : to.pay)}"></div>`}
      </div></section>`}
      <div class="field">${lab('f-reason', '原因')}<textarea class="input" id="f-reason" data-field="reason" rows="2" maxlength="300"${REQ}>${esc(v.reason || '')}</textarea></div>
      ${kind === 'leave' && mode === 'self' ? `<div class="field">${grp('本人簽名')}
        <canvas class="apv-pad" data-role="sign-pad" aria-label="本人簽名板（用手指或滑鼠在框內簽名）"></canvas>
        <div class="btn-row apv-pad-bar"><button type="button" class="btn btn-secondary" data-act="clear-sign">清除重簽</button></div></div>` : ''}
      ${kind === 'leave' && mode === 'other' ? `<div class="field">${grp('本人簽名怎麼取得')}
        <div class="checkbox-row"><input type="radio" name="signmode" id="f-sm-online" value="online" data-field="signMode" data-rerender="1"${signMode === 'online' ? ' checked' : ''}><label for="f-sm-online">對象已有帳號，送出後由他本人在線上簽名</label></div>
        <div class="checkbox-row"><input type="radio" name="signmode" id="f-sm-paper" value="paper" data-field="signMode" data-rerender="1"${signMode === 'paper' ? ' checked' : ''}><label for="f-sm-paper">對象沒有帳號，附紙本簽名照（1～2 張）</label></div></div>` : ''}
      ${kind === 'leave' && mode === 'other' && signMode === 'paper' ? `<div class="field">${grp('紙本簽名照片')}<div data-role="photo-slot"></div></div>` : ''}`;
  }

  // ── 收集／帶入 ──────────────────────────────────────
  const formEl = () => el.querySelector('[data-role="form"]');
  function fieldVal(root, name) {
    const nodes = root.querySelectorAll(`[data-field="${name}"]`);
    if (!nodes.length) return undefined;
    if (nodes[0].type === 'radio') { const c = Array.from(nodes).find((n) => n.checked); return c ? c.value : ''; }
    return nodes[0].value;
  }
  function collect() {
    const root = formEl();
    if (!root) return {};
    const g = (n) => fieldVal(root, n);
    if (type === 'travel') return tform ? tform.draft() : {};
    if (type === 'purchase') {
      const items = Array.from(root.querySelectorAll('[data-role="item-row"]')).map((r) => ({
        name: r.querySelector('[data-f="name"]').value.trim(), qty: r.querySelector('[data-f="qty"]').value,
        unit: r.querySelector('[data-f="unit"]').value.trim(), price: r.querySelector('[data-f="price"]').value
      }));
      return { items, vendor: g('vendor'), purpose: g('purpose'), need_date: g('need_date') };
    }
    if (type === 'expense') {
      return { spend_date: g('spend_date'), category: g('category'), amount: g('amount'), desc: g('desc'), payee: g('payee'), vendor_name: g('vendor_name'), purchase_id: g('purchase_id') };
    }
    if (type === 'advance') return { spend_date: g('spend_date'), category: g('category'), category_note: g('category') === CAT_NEW ? (g('category_note') || '') : '', amount: g('amount'), desc: g('desc') };   // category 是下拉的值（含「新增自訂」「記住的自訂」的內部值），送出前由 build() 換成後端要的
    if (type === 'unitpay') return { pay_date: g('pay_date'), category: g('category'), amount: g('amount'), desc: g('desc'), vendor_name: g('vendor_name') };
    return {
      kind: g('kind'), mode: g('mode'), signMode: g('signMode'), subject: g('subject'), effective: g('effective'), reason: g('reason'),
      from: { unit: g('from_unit'), title: g('from_title'), pay: g('from_pay') },
      to: { unit: g('to_unit'), title: g('to_title'), pay: g('to_pay') }
    };
  }

  function updateTotals() {
    const root = formEl();
    if (!root || type !== 'purchase') return;
    const vals = collect().items;
    const rowsEls = root.querySelectorAll('[data-role="item-row"]');
    const filled = vals.map((it) => ({ qty: it.qty, price: it.price }));
    const calc = calcPurchase(filled);
    rowsEls.forEach((r, i) => {
      const s = calc.subtotals && calc.subtotals[i];
      r.querySelector('[data-role="subtotal"]').textContent = calc.ok && typeof s === 'number' ? money(s) : '—';
    });
    const tot = root.querySelector('[data-role="total"]');
    if (tot) tot.textContent = calc.ok ? `NT$ ${money(calc.amount)}` : 'NT$ —（數量、單價要填正確）';
  }

  function scheduleSave() {
    if (DRAFT_TYPES.indexOf(type) === -1 || resub) return;
    clearTimeout(saveTimer);
    dirty = true;
    saveTimer = setTimeout(() => { dirty = false; saveDraft(store(), userId, type, collect()); }, 400);
  }

  // ── 畫面 ────────────────────────────────────────────
  function teardownWidgets() {
    if (picker) { picker.destroy(); picker = null; }
    if (pad && typeof pad.destroy === 'function') pad.destroy();
    pad = null;
    if (tform) { tform.destroy(); tform = null; }
  }
  function setSendState(st) {
    const btn = el.querySelector('[data-role="send-btn"]');
    if (!btn) return;
    btn.disabled = !(st && st.canSend);
    const pv = el.querySelector('[data-act="preview"]');
    if (pv) pv.disabled = !(st && st.canSend);
  }
  const PHOTO_HINT = { purchase: '最多 5 張', expense: '至少 1 張，最多 5 張', advance: '至少 1 張，最多 5 張', unitpay: '至少 1 張，最多 5 張', personnel: '請附 1～2 張' };
  function renderForm(v, keepPhotos) {
    const keep = keepPhotos && picker ? picker.ids().map((id) => ({ id })) : (v.__files || []);
    teardownWidgets();
    const root = formEl();
    if (type === 'travel') {
      root.innerHTML = '';
      setSendState({ canSend: false });
      tform = mountTravelForm(root, ctx, {
        cfg: travelCfg || {}, state: v.__state || stateFromDraft(v, today()), resub, today: today(),
        onState: setSendState, onDraft: scheduleSave, onRoute: onTravelRoute
      });
      return;
    }
    root.innerHTML = type === 'purchase' ? purchaseHtml(v) : type === 'expense' ? expenseHtml(v) : type === 'advance' ? advanceHtml(v) : type === 'unitpay' ? unitpayHtml(v) : personnelHtml(v);
    if (type === 'unitpay') loadVendorNames();
    const slot = root.querySelector('[data-role="photo-slot"]');
    if (slot) {
      picker = createPhotoPicker(ctx, { initial: keep, label: type === 'unitpay' ? '拍單據／選照片' : PAY_TYPES.indexOf(type) !== -1 ? '拍收據／選照片' : '拍照／選照片', hint: PHOTO_HINT[type] || '' });
      slot.appendChild(picker.el);
    }
    const cv = root.querySelector('[data-role="sign-pad"]');
    if (cv) pad = ctx.ui.signaturePad(cv);
    updateTotals();
    scheduleRoute();   // 草稿帶回來的金額、人事異動預設的種類也要預告誰要簽
  }
  /** 送單分頁：差旅餐費只有後端開關開著才列（舊單再送不走這裡） */
  function tabsHtml() {
    return TYPES.filter((t) => t.id !== 'travel' || (travelCfg && travelCfg.on === true))
      .map((t) => `<button type="button" class="apv-tab" data-type="${t.id}" aria-pressed="${t.id === type}">${esc(t.name)}</button>`).join('');
  }
  async function loadTravelCfg() {
    let r;
    try { r = await ctx.api.call('approvals', 'apvTravelCfgGet', {}); } catch (e) { return null; }
    if (!alive || !r || !r.ok || !r.data || r.dryrun || r.data.dryRun) return null;
    travelCfg = r.data;
    return travelCfg;
  }
  function draw() {
    const locked = !!resub;
    el.innerHTML = `<div class="apv-sub" data-role="apv-submit">
      ${locked ? `<div class="apv-resub" data-role="resub-head"><h2 class="apv-resub-title">改完再送　${esc(resub.id)}</h2><p class="text-muted">這張單被退回了，改好內容後再送出，會從第一關重新簽。</p></div>`
        : `<div class="apv-tabs" data-role="type-tabs" role="group" aria-label="單種">${tabsHtml()}</div>`}
      <div class="apv-grid">
        <section class="apv-card apv-formcard" aria-label="${esc(TYPE_LABEL[type] || '送單')}表單">
          ${sysAcct ? '<p class="apv-sys" data-role="sys-acct-note">你現在用的是系統帳號，不是同仁帳號：不能送單，也不能上傳收據。要送單請改用 DZY 開頭的同仁帳號登入。</p>' : ''}
          <div class="apv-form" data-role="form"></div>
        </section>
        <aside class="apv-card apv-route" data-role="route-card" aria-labelledby="apv-route-h"><div class="apv-route-in">
          <h2 class="apv-route-title" id="apv-route-h">送出後會經過</h2>
          <div data-role="route-body"></div>
          <div class="apv-route-act"><button type="button" class="apv-link" data-act="preview">預覽簽核路線</button></div>
        </div></aside>
        <div class="apv-card apv-foot"><div class="apv-foot-in">
          <div class="apv-foot-l"><p data-role="draft-note"></p>${!locked && DRAFT_TYPES.indexOf(type) !== -1 ? '<button type="button" class="apv-link" data-act="clear-draft">清除草稿</button>' : ''}</div>
          <div class="apv-foot-r"><p class="apv-msg" data-role="send-msg" role="alert"></p>
            <button type="button" class="btn btn-primary apv-send" data-act="send" data-role="send-btn">${resub ? '再送出' : '送出'}</button></div>
        </div></div>
      </div></div>`;
    paintRoute();
  }
  function showType(newType) {
    type = newType;
    clientId = newClientId();
    resetRoute();
    draw();
    let v = {};
    const note = el.querySelector('[data-role="draft-note"]');
    if (!resub && DRAFT_TYPES.indexOf(type) !== -1) {
      const d = loadDraft(store(), userId, type);
      if (d) { v = d; note.textContent = '已帶入上次沒送出的草稿（照片要重新附）。'; }
      else note.textContent = '填到一半離開也沒關係，內容會自動存成草稿（照片要重新附）。';
    }
    if (type === 'personnel') note.textContent = '人事異動含個資，不存草稿，離開畫面會清空。';
    renderForm(v, false);
  }

  // ── 驗證與組 payload ────────────────────────────────
  function build() {
    const v = collect();
    const files = picker ? picker.ids() : [];
    const warn = (m) => ({ error: m });
    if (type === 'travel') {
      if (!tform) return warn('差旅餐費表單還沒準備好');
      const t = tform.build();
      if (t.error) return warn(t.error);
      return { amount: t.amount, route: t.route, payload: { body: t.body, files: t.files } };   // 金額與路線都是後端試算回來的
    }
    if (picker && picker.busy()) return warn('照片還在上傳，請稍等');
    if (type === 'purchase') {
      const items = v.items.filter((it) => it.name || it.qty !== '' || it.price !== '' || it.unit);
      if (!items.length) return warn('請至少填一個品項');
      if (items.length > 30) return warn('品項最多 30 列');
      for (let i = 0; i < items.length; i++) {
        if (!items[i].name) return warn(`第 ${i + 1} 個品項沒填品名`);
        if (!items[i].unit) return warn(`第 ${i + 1} 個品項沒填單位`);
      }
      const calc = calcPurchase(items);
      if (!calc.ok) return warn('數量或單價不對（數量最多兩位小數，單價要是整數元，都要大於 0）');
      if (!v.purpose.trim()) return warn('請填用途');
      if (!v.need_date) return warn('請選需求日');
      { const dm = dateRangeMsg('需求日', v.need_date, today()); if (dm) return warn(dm); }
      return { amount: calc.amount, payload: {
        body: { items: items.map((it) => ({ name: it.name, qty: toNum(it.qty), unit: it.unit, price: toNum(it.price) })), ...(v.vendor.trim() ? { vendor: v.vendor.trim() } : {}), purpose: v.purpose.trim(), need_date: v.need_date },
        files }, previewExtra: { amount: calc.amount } };
    }
    if (type === 'expense') {
      if (!v.spend_date) return warn('請選支出日');
      { const dm = dateRangeMsg('支出日', v.spend_date, today()); if (dm) return warn(dm); }
      if (!checkExpenseAmount(v.amount)) return warn('金額要是 1 以上的整數元');
      if (!v.desc.trim()) return warn('請填說明');
      if (v.payee === 'vendor' && !v.vendor_name.trim()) return warn('請填廠商名稱');
      if (!files.length) return warn('費用請款至少要附一張收據照片');
      const b = { spend_date: v.spend_date, category: v.category, amount: toNum(v.amount), desc: v.desc.trim(), payee: v.payee || 'self' };
      if (b.payee === 'vendor') b.vendor_name = v.vendor_name.trim();
      if ((v.purchase_id || '').trim()) b.purchase_id = v.purchase_id.trim();   // 欄位已拿掉（請購停用），只剩舊單再送時帶回的值
      return { amount: b.amount, payload: { body: b, files }, previewExtra: { amount: b.amount } };
    }
    if (type === 'advance' || type === 'unitpay') {
      const isU = type === 'unitpay';
      if (isU ? !v.pay_date : !v.spend_date) return warn(isU ? '請選希望付款日' : '請選支出日');
      { const dm = dateRangeMsg(isU ? '希望付款日' : '支出日', isU ? v.pay_date : v.spend_date, today()); if (dm) return warn(dm); }
      if (!checkExpenseAmount(v.amount)) return warn('金額要是 1 以上的整數元');
      if (isU && !(v.vendor_name || '').trim()) return warn('請填廠商名稱');
      if (!v.desc.trim()) return warn('請填說明');
      if (!files.length) return warn(isU ? '單位請款至少要附一張單據照片' : '個人代墊至少要附一張收據照片');
      let cat = { category: v.category };
      if (!isU) { cat = resolveAdvCat(v.category, v.category_note); if (cat.error) return warn(cat.error); }   // 自訂類別：category 送 other、名稱放 category_note；自訂內部值不會送到後端
      else if (!Object.prototype.hasOwnProperty.call(CATEGORY, v.category)) return warn('請選類別');
      const b = { ...cat, amount: toNum(v.amount), desc: v.desc.trim() };
      if (isU) { b.pay_date = v.pay_date; b.vendor_name = v.vendor_name.trim().replace(/\s+/g, ' '); } else b.spend_date = v.spend_date;
      return { amount: b.amount, payload: { body: b, files }, previewExtra: { amount: b.amount } };
    }
    // personnel
    const kind = v.kind || 'leave';
    const self = kind === 'leave' && (v.mode || 'self') === 'self';
    const subject = (v.subject || '').trim().toUpperCase();
    if (!self && !/^DZY\d{3,}$/.test(subject)) return warn('請填對象同仁的 DZY 編號');
    if (!v.effective) return warn(kind === 'leave' ? '請選最後上班日' : '請選生效日');
    { const dm = dateRangeMsg(kind === 'leave' ? '最後上班日' : '生效日', v.effective, today()); if (dm) return warn(dm); }
    if (!v.reason.trim()) return warn('請填原因');
    const b = { kind, effective: v.effective, from: {}, to: {}, reason: v.reason.trim() };
    if (v.from.unit.trim()) b.from.unit = v.from.unit.trim();
    if (v.from.title.trim()) b.from.title = v.from.title.trim();
    if (kind === 'transfer') {
      if (!v.to.unit.trim()) return warn('請填新單位');
      b.to.unit = v.to.unit.trim();
      if (v.to.title.trim()) b.to.title = v.to.title.trim();
    }
    if (kind === 'raise') {
      if (!(toNum(v.to.pay) >= 1)) return warn('請填新薪資（數字）');
      b.to.pay = toNum(v.to.pay);
      if (v.from.pay !== '' && v.from.pay !== undefined) { if (!(toNum(v.from.pay) >= 0)) return warn('原薪資要是數字'); b.from.pay = toNum(v.from.pay); }
    }
    let needSign = false;
    if (kind === 'leave') {
      if (self) { if (!pad || pad.isEmpty()) return warn('請先簽名'); needSign = true; }
      else if ((v.signMode || 'online') === 'paper') {
        if (!files.length || files.length > 2) return warn('請附 1～2 張紙本簽名照');
        b.paper_files = files;
      }
    }
    return { amount: undefined, needSign, payload: { body: b, files: kind === 'leave' && !self && (v.signMode || 'online') === 'paper' ? files : [], ...(self ? {} : { subject }) },
      previewExtra: { kind, ...(self ? {} : { subject }) } };
  }

  function routeText(data) { return routeHtml(data, type, esc); }

  // ── 送出後會經過（右欄）：資料一律是後端 apvRoutePreview（差旅是試算）回的路線，前端不自己推算誰簽 ──
  // 個人代墊沿用 2026-12-14 的金額預告（延遲查詢、舊回應不覆蓋新回應、後端沒回 matrix 就不顯示步驟）；
  // 舊費用請款、請購：有金額就問；單位請款（2026-12-23 固定三關）：沒填金額也問一次，後端沒有固定三關（回 bad_amount 或沒有 data.unitpay）就回到「有金額才問」；人事異動：選好種類（替人送要先填好對象編號）就問。資料不夠就寫說明，不留空白。
  let route = { kind: 'idle' };   // idle｜loading｜ok｜error｜off；ok／loading 時 route.route 是後端回的路線
  let routeTimer = null;
  let routeSeq = 0;
  let routeMatrixOff = false;     // 個人代墊：讀過一次沒有 matrix（開關關著）→ 這個畫面不再問
  let routeNoAmountOff = false;   // 單位請款：後端不收「沒填金額」的預告（舊後端、固定三關開關關著）→ 這個畫面沒金額就不再問
  function resetRoute() { clearTimeout(routeTimer); routeSeq++; route = { kind: 'idle' }; }
  function paintRoute() {
    const box = el.querySelector('[data-role="route-body"]');
    if (!box) return;
    const html = routeBodyHtml(type, route, esc);
    const hint = type === 'advance' && route.route && isMatrixRoute(route.route) && (route.kind === 'ok' || route.kind === 'loading');
    box.innerHTML = hint ? `<div data-role="adv-route-hint">${html}</div>` : html;
  }
  function onTravelRoute(st) { if (type === 'travel') { route = st; paintRoute(); } }
  /** 現在填的資料夠不夠問後端：夠就回 payload 的其他欄位（同 build() 的 previewExtra），不夠回 null */
  function routeExtra() {
    if (type === 'travel' || !formEl()) return null;
    const v = collect();
    if (type === 'advance' || type === 'unitpay' || type === 'expense') {
      const amount = toNum(v.amount);
      if (Number.isInteger(amount) && amount >= 1) return { amount };
      return type === 'unitpay' && !routeNoAmountOff ? {} : null;   // {}＝不帶金額問固定三關
    }
    if (type === 'purchase') {
      const items = v.items.filter((it) => it.name || it.qty !== '' || it.price !== '' || it.unit);
      const calc = items.length ? calcPurchase(items) : null;
      return calc && calc.ok ? { amount: calc.amount } : null;
    }
    const kind = v.kind || 'leave';
    if (kind === 'leave' && (v.mode || 'self') === 'self') return { kind };
    const subject = (v.subject || '').trim().toUpperCase();
    return /^DZY\d{3,}$/.test(subject) ? { kind, subject } : null;
  }
  function scheduleRoute() {
    clearTimeout(routeTimer);
    routeSeq++;   // 還沒回來的舊查詢作廢：舊回應不覆蓋新回應
    if (type === 'travel') return;
    if (type === 'advance' && routeMatrixOff) { route = { kind: 'off' }; paintRoute(); return; }
    const extra = routeExtra();
    if (!extra) { route = { kind: 'idle' }; paintRoute(); return; }
    if (route.route) { route = { ...route, kind: 'loading' }; paintRoute(); }   // 舊結果淡色保留，等新的
    else if (noAmountProbe(extra)) { route = { kind: 'idle' }; paintRoute(); }
    routeTimer = setTimeout(runRoute, 450);
  }
  /** 單位請款沒帶金額的試問：舊後端會拒絕，所以等回應期間畫面維持「填完金額後會顯示誰要簽」，失敗也不顯示錯誤 */
  const noAmountProbe = (extra) => type === 'unitpay' && extra.amount === undefined;
  async function runRoute() {
    if (!alive || type === 'travel') return;
    const extra = routeExtra();
    if (!extra) { route = { kind: 'idle' }; paintRoute(); return; }
    const my = ++routeSeq;
    const myType = type;
    const probe = noAmountProbe(extra);
    if (!probe || route.route) { route = { ...route, kind: 'loading' }; paintRoute(); }
    let r;
    try { r = await ctx.api.call('approvals', 'apvRoutePreview', { type: myType, ...extra }); } catch (e) { r = null; }
    if (!alive || my !== routeSeq || myType !== type) return;
    if (myType === 'unitpay') {
      const got = !!(r && r.ok && r.data && !r.dryrun);
      const fixed = got && !!r.data.unitpay;
      if ((got && !fixed) || (probe && r && !r.ok && r.error === 'bad_amount')) routeNoAmountOff = true;
      if (probe && !fixed) { route = { kind: 'idle' }; paintRoute(); return; }
    }
    if (!r || !r.ok || !r.data || r.dryrun) { route = { kind: 'error', msg: r && !r.dryrun && !r.ok ? errText(r) : '' }; paintRoute(); return; }
    if (myType === 'advance' && !isMatrixRoute(r.data)) { routeMatrixOff = true; route = { kind: 'off' }; paintRoute(); return; }
    route = { kind: 'ok', route: r.data, amount: extra.amount, amountText: extra.amount === undefined ? '' : money(extra.amount) };
    paintRoute();
  }
  async function previewRoute(extra) {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('approvals', 'apvRoutePreview', { type, ...extra }); } finally { ctx.ui.loading(false); }
    return r;
  }

  async function onPreview() {
    const b = build();
    if (b.error) { ctx.ui.toast(b.error, 'warn'); return; }
    const r = b.route ? { ok: true, data: b.route } : await previewRoute(b.previewExtra);
    if (!alive) return;
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); return; }
    await ctx.ui.dialog({ title: '簽核路線', body: domOf(routeText(r.data)), actions: [{ label: '知道了', value: null, variant: 'primary' }] });
  }

  async function onSend() {
    if (sending) return;
    const msg = el.querySelector('[data-role="send-msg"]');
    msg.textContent = '';
    const b = build();
    if (b.error) { msg.textContent = b.error; ctx.ui.toast(b.error, 'warn'); return; }
    sending = true;
    try {
      const pv = b.route ? { ok: true, data: b.route } : await previewRoute(b.previewExtra);   // 差旅單的路線跟著試算一起回來
      if (!alive) return;
      if (!pv || !pv.ok) { msg.textContent = errText(pv); ctx.ui.toast(errText(pv), 'danger'); return; }
      const amountLine = b.amount !== undefined ? `<p>金額 NT$ ${esc(money(b.amount))}</p>` : '';
      const go = await ctx.ui.dialog({ title: `確認送出${TYPE_LABEL[type]}？`, body: domOf(`${amountLine}${routeText(pv.data)}`),
        actions: [{ label: '再檢查', value: null, variant: 'secondary' }, { label: '確定送出', value: 'ok', variant: 'primary' }] });
      if (go !== 'ok' || !alive) return;
      const body = b.payload.body;
      let files = b.payload.files;
      if (b.needSign) {
        ctx.ui.loading(true);
        let up;
        try { up = await uploadSignature(pad.toDataURL()); } finally { ctx.ui.loading(false); }
        if (!up.ok) { msg.textContent = errText({ error: up.error }); ctx.ui.toast(errText({ error: up.error }), 'danger'); return; }
        body.sign_file = up.id;
        files = files.concat([up.id]);
      }
      ctx.ui.loading(true);
      let r;
      try {
        r = resub
          ? await ctx.api.call('approvals', 'apvResubmit', { id: resub.id, rev: resub.rev, step: resub.step, body, files })
          : await ctx.api.call('approvals', 'apvSubmit', { client_id: clientId, type, body, files, ...(b.payload.subject ? { subject: b.payload.subject } : {}) });
      } finally { ctx.ui.loading(false); }
      if (!alive) return;
      if (!r || !r.ok) {
        const t = errText(r);
        msg.textContent = t;
        ctx.ui.toast(t, isConflict(r) ? 'warn' : 'danger');
        return;
      }
      if (r.dryrun) { ctx.ui.toast('試跑模式，未真的送出', 'info'); return; }
      clearTimeout(saveTimer);
      dirty = false;      // 送成功了：不要讓還沒到期的存草稿計時器或離開時的補存把草稿寫回去
      clearDraft(store(), userId, type);
      if (type === 'advance' && body.category_note) rememberAdvCat(store(), userId, body.category_note);   // 下次直接列在下拉；寫不進去也不影響送單
      clientId = newClientId();
      ctx.ui.toast(`已送出${r.data && r.data.id ? `，單號 ${r.data.id}` : ''}`, 'ok');
      ctx.nav('mine', {});
    } finally { sending = false; }
  }

  // ── 事件 ────────────────────────────────────────────
  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const tb = t.closest('[data-type]');
    if (tb && !resub) { if (tb.getAttribute('data-type') !== type) showType(tb.getAttribute('data-type')); return; }
    const b = t.closest('[data-act]');
    if (!b) return;
    const a = b.getAttribute('data-act');
    if (a === 'add-item') {
      const items = el.querySelector('[data-role="items"]');
      if (items.children.length >= 30) { ctx.ui.toast('品項最多 30 列', 'warn'); return; }
      items.insertAdjacentHTML('beforeend', itemRow({}, items.children.length));
      scheduleSave();
    } else if (a === 'del-item') {
      const items = el.querySelector('[data-role="items"]');
      if (items.children.length <= 1) { ctx.ui.toast('至少留一列', 'warn'); return; }
      b.closest('[data-role="item-row"]').remove();
      updateTotals();
      scheduleSave();
    } else if (a === 'clear-sign') { if (pad) pad.clear(); }
    else if (a === 'clear-draft') { clearDraft(store(), userId, type); showType(type); ctx.ui.toast('草稿已清除', 'ok'); }
    else if (a === 'rm-cat') {
      const cur = fieldVal(formEl(), 'category') || '';
      if (cur.indexOf(CAT_SAVED) !== 0) return;
      forgetAdvCat(store(), userId, cur.slice(CAT_SAVED.length));
      const v = collect();
      v.category = CAT_NEW; v.category_note = '';   // 移除後回到「新增自訂類別」，要不要換成別的由送單人決定
      renderForm(v, true);
      scheduleSave();
    } else if (a === 'preview') onPreview();
    else if (a === 'send') onSend();
  }
  function onInput(e) {
    const t = e.target;
    if (t && t.type === 'file') return;   // 選照片不是改欄位
    if (t && t.getAttribute && t.getAttribute('data-field') === 'payee') {
      const vn = el.querySelector('[data-role="vendor-name"]');
      if (vn) vn.hidden = fieldVal(formEl(), 'payee') !== 'vendor';
    }
    if (t && t.getAttribute && t.getAttribute('data-field') === 'category') syncCat();
    updateTotals();
    scheduleSave();
    const fld = t && t.getAttribute ? (t.getAttribute('data-field') || t.getAttribute('data-f')) : null;
    if (fld === 'amount' || fld === 'kind' || fld === 'subject' || fld === 'mode' || fld === 'qty' || fld === 'price' || fld === 'name' || fld === 'unit') scheduleRoute();
  }
  function onChange(e) {
    const t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-field') === 'category') syncCat();
    if (t && t.getAttribute && t.getAttribute('data-rerender') === '1') {
      const v = collect();
      if (v.kind !== 'leave') { v.mode = 'self'; }
      renderForm(v, true);
    }
  }
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);

  // ── 開場 ────────────────────────────────────────────
  async function start() {
    const rid = ctx.params && ctx.params.resubmit;
    if (!rid) {
      showType('advance');
      // 差旅餐費分頁要等後端告知開關；讀到開著才補上分頁（不擋第一個畫面）
      loadTravelCfg().then((c) => { const tabs = el.querySelector('[data-role="type-tabs"]'); if (alive && c && tabs && !resub) tabs.innerHTML = tabsHtml(); });
      return;
    }
    el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
    const r = await ctx.api.call('approvals', 'apvGet', { id: rid });
    if (!alive) return;
    if (!r || !r.ok || !r.data || !r.data.form) {
      el.innerHTML = `<div class="card" data-role="apv-error"><p class="text-muted">${esc(errText(r))}</p></div>`;
      return;
    }
    const f = r.data.form;
    if (!(f.can && f.can.resubmit)) {
      el.innerHTML = '<div class="card"><p class="text-muted">這張單現在不能改完再送</p></div>';
      return;
    }
    resub = { id: f.id, rev: f.rev, step: f.step };
    type = f.type;
    if (type === 'travel') {
      el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
      if (!(await loadTravelCfg())) { if (alive) el.innerHTML = '<div class="card" data-role="apv-error"><p class="text-muted">讀不到差旅設定（站名、地標），請稍後再試</p></div>'; return; }
      if (!alive) return;
    }
    draw();
    const b = f.body || {};
    let v = b;
    if (type === 'personnel') {
      v = { kind: b.kind, effective: b.effective, reason: b.reason, from: b.from || {}, to: b.to || {}, subject: f.subject && f.subject.emp,
        mode: f.subject && f.subject.emp ? 'other' : 'self', signMode: b.paper_files && b.paper_files.length ? 'paper' : 'online' };
      if (b.paper_files) v.__files = b.paper_files.map((id) => ({ id }));
    } else if (type === 'travel') {
      v = { __state: stateFromBody(b, travelCfg) };
    } else {
      v = { ...b, __files: (f.files || []).filter((x) => x.kind === 'receipt').map((x) => ({ id: x.id })) };
    }
    renderForm(v, false);
  }
  start();

  return () => {
    alive = false;
    clearTimeout(saveTimer);
    clearTimeout(routeTimer);
    routeSeq++;
    if (dirty && !resub && DRAFT_TYPES.indexOf(type) !== -1) saveDraft(store(), userId, type, collect());   // 離開前把最後幾秒的修改存下來
    el.removeEventListener('click', onClick);
    el.removeEventListener('input', onInput);
    el.removeEventListener('change', onChange);
    teardownWidgets();
  };
}
