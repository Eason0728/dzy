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
 * - 個人代墊「費用歸屬單位」與一次送多張（2026-12-28；docs/approvals/adv-cost-unit.md）：背景讀 apvCostUnits，有得選的人才多欄位與「再加一筆」（插進畫面，
 *   其他人的 HTML 與 payload 不變）；多張的狀態與逐張送在 ../adv-batch.js，這裡只接畫面。
 * - 單位請款同一套（2027-01-02；docs/approvals/unitpay-cost-unit.md 第 4 節）：看 apvCostUnits 回的 unitpay 能力旗標（舊後端沒有＝整組不顯示、payload 不變）：
 *   cost_unit 歸屬單位、batch_max 一次多張（每張帶 batch:{n,i}）、custom_category 自訂類別。
 *   有旗標時預告、送出、再送一律帶畫面上的歸屬單位代碼（自己單位也帶）：畫面開著時調職，後端才知道他選的是哪個單位；回應的 charge_unit 一律核對。
 * - 單張送出結果不明（個人代墊、單位請款；第 7 節）：送出當下就把 client_id 與內容快照存進草稿（adv-batch.js 的一筆），重新整理、切單種、
 *   離開畫面回來都鎖住那一筆、用原 client_id 再問，直到確定收下、確定沒收到、或按「清除草稿」放棄。同一畫面裡：個人代墊表單照舊可改
 *   （後端會比內容，不同回衝突）；單位請款當場鎖住（後端不比內容，改了也不會生效）。
 * - 結果不明的記號（2026-12-29；docs/approvals/adv-cost-unit.md 第 13 節）：四種單送出前都記下 client_id 與內容指紋（不在草稿裡，登出不會清），
 *   拿到確定結果才清、只認 24 小時；差旅、人事異動逾時後換單種、重新整理也沿用同一個 client_id。從記號帶出來的遇到衝突，可當另一筆送。
 */
'use strict';

import {
  TYPES, TYPE_LABEL, REMIT_TYPES, PAY_TYPES, CATEGORY, KIND_LABEL, ROLE_LABEL, DEPT_LABEL, calcPurchase, checkExpenseAmount, toNum, money,
  loadDraft, saveDraft, clearDraft, UNITPAY_V2, hasUnsure, groupPrint, seenOldKey, newClientId, errText, isConflict, DRAFT_TYPES, isMatrixRoute,
  CAT_NEW, CAT_SAVED, CAT_NOTE_MAX, advCatState, resolveAdvCat, loadAdvCats, rememberAdvCat, forgetAdvCat, unitLabel,
  GONE_STATUS, goneText, loadUnsure, saveUnsure, clearUnsure, contentPrint
} from '../lib.js';
import {
  MAX_ENTRIES, DUP_CODE, UNSURE_TEXT, newEntry, unitEntry, renewEntry, isEditable, pendingOf, openOf, entryBody, payloadOf, classify, runBatch, draftOf, fromDraft, patchDraft, warnText, conflictText
} from '../adv-batch.js';
import { stepView } from '../route-card.js';
import { createPhotoPicker, domOf } from '../widgets.js';
import { routeHtml } from '../route-text.js';
import { routeBodyHtml } from '../route-card.js';
import { ensureSubmitStyle } from '../submit-style.js';
import { uploadSignature, MAX_PHOTOS, MAX_PAPER_PHOTOS } from '../photo.js';
import { mountTravelForm } from './travel-form.js';
import { stateFromDraft, stateFromBody } from '../travel-state.js';

/** 單張送出結果不明時要留 client_id 與快照的單種（差旅、人事異動不在內） */
const KEEP_TYPES = ['advance', 'unitpay'];
/** apvCostUnits 回這些＝後端明確表示這個人沒有這項（很舊的後端、系統帳號），照舊畫面做；其他錯誤＝還不知道 */
const NO_CAPS = ['不支援的操作', 'forbidden'];
/** apvCostUnits 超過這麼久沒回來：等待畫面改口並給重試鈕 */
const SLOW_MS = 8000;
const OLD_TEXT = {
  unsure: (mine) => `另有一筆請款不確定有沒有送出，請先到${mine}確認，避免同一筆送兩次。`,
  draft: (mine) => `換新版前有一份沒送完的請款，沒有帶過來。請先到${mine}確認沒有送過，再重新填寫。`
};
/** 後端回這些＝確定沒建單（差旅的試算錯誤等）；之前就不確定的那一次不靠這張表解除 */
const NEVER_SENT = ['conflict', 'dup_item', 'meal_dup', 'trip_stale', 'cfg_bad', 'trip_refresh', 'trip_unavailable'];
/** 衝突或原單撤回後「另送一張」要重做哪些事 */
const AGAIN_HINT = { advance: '照片要重新附', unitpay: '單據要重新附', personnel: '紙本簽名照要重附、本人離職要重新簽名', travel: '收據要重附、距離要重查' };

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
  let carriedId = '';     // 從記號帶出來的 client_id（換單種、重新整理、重登之後）：衝突時手上填的可能是另一筆
  let picker = null;      // 照片挑選器
  let pad = null;         // 離職簽名板
  let saveTimer = null;
  let sending = false;
  let screen = 0;          // 每換一次畫面（單種、清草稿）加 1：回應回來時認得「還是不是送出時那一張」
  let dirty = false;      // 有還沒寫進草稿的修改
  let travelCfg = null;   // apvTravelCfgGet 的 data（站名、地標、費率快照、開關 on）；null＝還沒讀到或讀不到
  let tform = null;       // 差旅餐費表單（travel-form.js）
  // ── 費用歸屬單位與一次送多張（個人代墊、單位請款）──
  let cost = null;        // apvCostUnits：{state:'loading'|'ok'|'fail', on, own, units, unitpay（能力旗標；舊後端＝null）}
  let waiting = false;    // 單位請款：還不知道後端有沒有 unitpay 能力旗標（不知道該用哪一組草稿），先不畫表單
  let costSeq = 0;        // 第幾次讀 apvCostUnits：重試後，晚回的舊結果不算數
  let slowTimer = null;
  let costDropped = false; // 單位請款：草稿帶回的歸屬單位現在不能選了（確認框也要講）
  let pendingCost = '';   // 草稿／舊單帶回的歸屬單位，欄位還沒出現前先記著
  let priorCost = null;   // 改完再送：原單的 cost_unit（{unit, unit_name, brand_name}）
  let batch = null;       // 一次多張、或從草稿帶回的不確定那一筆（adv-batch.js）；null＝單筆表單
  let held = null;        // 單筆表單送出中／結果不明：草稿要存的那一筆快照（含 client_id），不是畫面上改過的內容
  let singleUnsure = false;   // 單筆送出後不確定有沒有送出（之後按「再加一筆」，第 1 筆要鎖住）
  let singleSent = [];        // 那次不確定的送出帶的照片檔號（變成第 1 筆時帶過去，給後端比對）
  let singleSentForm = null;  // 那次不確定的送出當下的欄位：變成第 1 筆時用這份，事後清掉或改掉的不算
  let singlePrevId = '';      // 單筆按過「另送一張」的原單號：照片要重附
  const pickers = new Map();  // 多張：client_id → 照片挑選器

  const today = () => ctx.fmt.date(new Date());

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
      <div class="field">${lab('f-need', '需求日')}<input class="input" id="f-need" data-field="need_date" type="date"${REQ} value="${esc(v.need_date || '')}"></div>
      <div class="field">${grp('照片', true)}<div data-role="photo-slot"></div></div>`;
  }
  function expenseHtml(v) {
    const cat = Object.keys(CATEGORY).map((k) => `<option value="${k}"${v.category === k ? ' selected' : ''}>${esc(CATEGORY[k])}</option>`).join('');
    const vendor = v.payee === 'vendor';
    return `
      <div class="apv-row3">
        <div class="field">${lab('f-amount', '金額（元）')}<input class="input" id="f-amount" data-field="amount" type="number" inputmode="numeric" step="1" min="1"${REQ} value="${esc(v.amount === undefined ? '' : v.amount)}"></div>
        <div class="field">${lab('f-date', '支出日')}<input class="input" id="f-date" data-field="spend_date" type="date"${REQ} value="${esc(v.spend_date || today())}"></div>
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
        <div class="field">${lab('f-date', '支出日')}<input class="input" id="f-date" data-field="spend_date" type="date"${REQ} value="${esc(v.spend_date || today())}"></div>
        ${advCatField(v)}
      </div>
      ${advCatNewField(v)}
      <div class="field">${lab('f-desc', '說明')}<textarea class="input" id="f-desc" data-field="desc" rows="2" maxlength="200"${REQ}>${esc(v.desc || '')}</textarea></div>
      <div class="field">${grp('收據照片')}<div data-role="photo-slot"></div></div>`;
  }
  /** 選到「新增自訂類別」才顯示名稱框；選到本機記住的項目才顯示「從選單移除」 */
  function syncCat() {
    const root = formEl();
    if (!root || KEEP_TYPES.indexOf(type) === -1) return;
    const sel = fieldVal(root, 'category') || '';
    const nw = root.querySelector('[data-role="cat-new"]');
    const rm = root.querySelector('[data-role="cat-rm"]');
    if (nw) nw.hidden = sel !== CAT_NEW;
    if (rm) rm.hidden = sel.indexOf(CAT_SAVED) !== 0;
  }
  const isCustomSel = (sel) => sel === CAT_NEW || String(sel).indexOf(CAT_SAVED) === 0;
  /** 單位請款的類別欄與自訂名稱欄。後端收自訂類別＝跟個人代墊同一套；不收（舊後端、還沒讀到）＝原本的下拉，
   *  手上已經是自訂類別（草稿、退回再送）就留著那一項與名稱，不默默變成別的類別 */
  function unitCatFields(v) {
    if (customOk()) return [advCatField(v), advCatNewField(v)];
    const st = advCatState(v, []);
    const held = st.sel === CAT_NEW ? `<option value="${CAT_NEW}" selected>${esc(st.note || '自訂類別')}</option>` : '';
    return [`<div class="field">${lab('f-cat', '類別')}<select class="input" id="f-cat" data-field="category"${REQ}>${catOptions(held ? {} : v)}${held}</select></div>`, held ? advCatNewField(v) : ''];
  }
  function unitpayHtml(v) {
    const opts = (vendorNames || []).map((n) => `<option value="${esc(n)}"></option>`).join('');
    const [catField, catNew] = unitCatFields(v);
    return `
      <p class="apv-intro">請公司直接付錢給廠商。簽完後財務部依廠商帳戶匯款。</p>
      <div class="apv-row3">
        <div class="field">${lab('f-amount', '金額（元）')}<input class="input" id="f-amount" data-field="amount" type="number" inputmode="numeric" step="1" min="1"${REQ} value="${esc(v.amount === undefined ? '' : v.amount)}"></div>
        <div class="field">${lab('f-date', '費用日期')}<input class="input" id="f-date" data-field="spend_date" type="date"${REQ} value="${esc(v.spend_date || '')}"><p class="field-hint">費用實際發生的那天</p></div>
        <div class="field">${lab('f-pdate', '希望付款日')}<input class="input" id="f-pdate" data-field="pay_date" type="date"${REQ} value="${esc(v.pay_date || '')}"></div>
        ${catField}
      </div>${catNew ? `\n      ${catNew}` : ''}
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
        <div class="field">${lab('f-eff', kind === 'leave' ? '最後上班日' : '生效日')}<input class="input" id="f-eff" data-field="effective" type="date"${REQ} value="${esc(v.effective || '')}">${kind === 'leave' ? '<p class="field-hint">填最後一天上班的日期</p>' : ''}</div>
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
    if (type === 'advance') {   // category 是下拉的值（含「新增自訂」「記住的自訂」的內部值），送出前由 build() 換成後端要的
      const out = { spend_date: g('spend_date'), category: g('category'), category_note: g('category') === CAT_NEW ? (g('category_note') || '') : '', amount: g('amount'), desc: g('desc') };
      const cu = g('cost_unit');
      if (cu !== undefined) out.cost_unit = cu;   // 欄位有出現才有這個鍵
      return out;
    }
    if (type === 'unitpay') {
      const out = { spend_date: g('spend_date'), pay_date: g('pay_date'), category: g('category'), amount: g('amount'), desc: g('desc'), vendor_name: g('vendor_name') };
      if (out.category === CAT_NEW) out.category_note = g('category_note') || '';
      const cu = g('cost_unit');
      if (cu !== undefined) out.cost_unit = cu;
      return out;
    }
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
    saveTimer = setTimeout(() => { dirty = false; writeDraft(); }, 400);
  }
  /** 現在畫面上的內容寫進草稿。歸屬單位只記「別的單位」（自己單位＝預設，不存） */
  function writeDraft() {
    if (waiting) return;
    if (batch) {
      syncBatch();
      if (openOf(batch).length) saveDraft(store(), userId, keyType(type), draftOf(batch));
      else clearDraft(store(), userId, keyType(type));
      return;
    }
    if (held) { saveDraft(store(), userId, keyType(type), draftOf([held])); return; }
    const v = collect();
    if (KEEP_TYPES.indexOf(type) !== -1) {
      if (v.cost_unit !== undefined) { if (cost && cost.own && v.cost_unit === cost.own.unit) delete v.cost_unit; }
      else if (pendingCost) v.cost_unit = pendingCost;   // 可選單位還沒讀到：不要把草稿裡原本選的弄丟
      if (type === 'advance' && singlePrevId) v.prev_id = singlePrevId;   // 「另送一張」的原單號：重新整理後照樣提示重附照片（舊草稿沒這欄＝不提示）
    }
    saveDraft(store(), userId, keyType(type), v);
  }
  /** 單張送出當下的快照（狀態＝不確定；畫面上之後改的內容不算） */
  function pendingEntry(t, cid, v, files, prevId) {
    const e = (t === 'unitpay' ? unitEntry : newEntry)(cid, { ...v, cost_unit: otherUnit(v.cost_unit) });
    return Object.assign(e, { status: 'unsure', msg: UNSURE_TEXT, sent_files: files.slice(), prev_id: prevId || '' });
  }

  // ── 費用歸屬單位 ────────────────────────────────────
  /** 單位請款的能力旗標；舊後端、還沒讀到、讀不到都是 null（＝不顯示任何新選項、不送新欄位） */
  const unitCaps = () => (cost && cost.state === 'ok' && cost.unitpay) || null;
  /** 知不知道後端有沒有能力旗標：讀到了，或後端明確表示沒有這件事（sure）。逾時、斷線＝還不知道 */
  const capKnown = () => !!cost && (cost.state === 'ok' || cost.sure === true);
  /** 草稿、不確定記號用哪一組（lib.js UNITPAY_V2） */
  const keyType = (t) => (t === 'unitpay' && unitCaps() ? UNITPAY_V2 : t);
  /** 能力還不知道時單位請款那一頁只有這一段：沒有輸入欄，就不會有打到一半的字、也不會讀寫任何一組草稿 */
  function paintWait() {
    const box = waiting && formEl();
    if (!box) return;
    box.innerHTML = cost && cost.state === 'fail'
      ? '<p class="text-muted" data-role="cap-fail">讀不到送單設定，請按「重試」。上次沒送完的內容還在。</p><div class="btn-row"><button type="button" class="btn btn-secondary" data-act="reload-cap">重試</button></div>'
      : cost && cost.slow
        ? '<p class="text-muted" data-role="cap-slow">讀取比較慢，請稍候，或按重試</p><div class="btn-row"><button type="button" class="btn btn-secondary" data-act="reload-cap">重試</button></div>'
        : '<p class="text-muted" data-role="cap-wait">讀取中…</p>';
  }
  // ── 舊分頁那一組（只讀）：有旗標時不接手它的任何內容，只提醒先到「我的單」核對 ──
  let seenHere = '';   // 按過「知道了」的舊內容雜湊（寫不進儲存空間時，至少這個畫面不再跳）
  function oldState() {
    const s = store();
    if (!s || type !== 'unitpay' || resub || waiting || keyType(type) !== UNITPAY_V2) return { kind: '' };
    const marked = hasUnsure(s, userId, 'unitpay');
    const draft = loadDraft(s, userId, 'unitpay');
    // 可能已送出＝24 小時內的逾時記號，或鎖住的快照；其他＝沒按過送出、或已被明確拒絕的草稿
    const kind = marked || (fromDraft(draft) || []).some((e) => !isEditable(e)) ? 'unsure' : draft ? 'draft' : '';
    return kind ? { kind, marked, print: groupPrint(s, userId, 'unitpay') } : { kind: '' };
  }
  function seenOld(print) {
    if (print === seenHere) return true;
    try { return store().getItem(seenOldKey(userId)) === print; } catch (e) { return false; }
  }
  /** 重新讀一次、照結果放上或拿掉送出鈕上方的提醒 */
  function paintOld() {
    const had = el.querySelector('[data-role="old-unsure"]');
    if (had) had.remove();
    const st = oldState();
    if (st.kind && !seenOld(st.print)) {
      el.querySelector('.apv-foot-in').insertAdjacentHTML('beforebegin', `<div class="apv-sys apv-old" data-role="old-unsure" data-print="${esc(st.print)}" role="status"><p>${OLD_TEXT[st.kind]('<button type="button" class="apv-link" data-act="see-mine">『我的單』</button>')}</p><button type="button" class="apv-link" data-act="seen-old">知道了</button></div>`);
    }
    return st;
  }
  /** 確認框那一句：逾時記號還有效時，按過「知道了」也照樣提醒 */
  function oldConfirmLine() {
    const st = paintOld();
    return st.kind && (st.marked || !seenOld(st.print)) ? `<p data-role="confirm-old"><strong>${OLD_TEXT[st.kind]('『我的單』')}</strong></p>` : '';
  }
  const unitCanPick = () => !!(unitCaps() && unitCaps().cost_unit === true);
  const customOk = () => type === 'advance' || !!(unitCaps() && unitCaps().custom_category === true);
  const customWhy = () => (cost && cost.state === 'ok' ? '目前不能用自訂類別，請重新選類別'
    : cost && cost.state === 'loading' ? '正在讀取可用的類別，請稍等一下再送' : '讀不到可用的類別，請重新整理後再送（或重新選類別）');
  /** 一次最多幾張（單位請款看後端給的 batch_max，沒有旗標＝1） */
  const batchMax = () => (type === 'advance' ? MAX_ENTRIES : Math.min(MAX_ENTRIES, (unitCaps() && unitCaps().batch_max) || 1));
  /** 下拉裡自己單位以外可以選的 */
  const pickUnits = () => (type === 'unitpay' && !unitCanPick() ? [] : cost.units);
  /** 欄位要不要出現：有別的單位可選（或改完再送的舊單本來就歸別的單位） */
  function costShown() {
    if (!cost || cost.state !== 'ok') return false;
    if (type === 'advance') return !!(cost.on && (cost.units.length || (resub && priorCost)));
    if (type === 'unitpay') return !!(cost.unitpay && ((unitCanPick() && cost.units.length) || (resub && priorCost)));
    return false;
  }
  const canAddEntry = () => !resub && (type === 'unitpay' ? batchMax() > 1 : costShown() && cost.units.length > 0);
  /** 單位請款退回再送、現在不能改選別的單位：原單的歸屬照舊可以留著（收不收由後端決定，沒改就不帶） */
  const keptPrior = (code) => type === 'unitpay' && !!resub && !!priorCost && priorCost.unit === code && !unitCanPick();
  /** 單位請款：還沒設單位會計的「別的單位」不能選（清單由後端給，沒給＝空）；自己單位、個人代墊不受影響 */
  const noAcct = (code) => {
    const list = type === 'unitpay' && unitCaps() && unitCaps().no_acct;
    return Array.isArray(list) && !!code && list.indexOf(code) !== -1 && !(cost.own && code === cost.own.unit);
  };
  const noAcctText = (code) => `「${unitName(code)}」還沒設單位會計，請改選別的單位`;
  const isStaleCost = (code) => !!(code && cost && cost.own && code !== cost.own.unit && !pickUnits().some((u) => u.unit === code) && !keptPrior(code));
  function costFieldHtml(sel, id, attr) {
    const own = cost.own;
    const list = [[own.unit, `${unitLabel(own)}（我的單位）`]].concat(pickUnits().map((u) => [u.unit, unitLabel(u)]));
    if (isStaleCost(sel)) list.push([sel, `${priorCost && priorCost.unit === sel ? unitLabel(priorCost) : '先前選的單位'}（目前不在你負責的範圍，請重選）`]);
    else if (sel && keptPrior(sel) && sel !== own.unit) list.push([sel, `${unitLabel(priorCost)}（原單的單位）`]);
    const cur = sel || own.unit;
    const hint = type === 'unitpay' ? '選別的單位時，由那個單位的會計簽核與匯款；錢一樣付給廠商。' : '替別的單位先墊的錢選那個單位；款項一樣匯給你。';
    return `<div class="field" data-role="cost-unit">${lab(id, '費用歸屬單位')}<select class="input" id="${id}" ${attr}>${list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}${noAcct(v) ? ' disabled' : ''}>${esc(t)}${noAcct(v) ? '（還沒設單位會計）' : ''}</option>`).join('')}</select>
      <p class="field-hint">${hint}</p>
      <p class="field-hint apv-cost-pnl" data-role="cost-pnl"${noPnl(cur) ? '' : ' hidden'}>這個單位沒有損益表，不會自動進損益</p></div>`;
  }
  function noPnl(code) {
    const u = code === cost.own.unit ? cost.own : cost.units.find((x) => x.unit === code);
    return !!u && u.pnl === false;
  }
  function syncCostHint(sel) {
    const box = sel && sel.closest('[data-role="cost-unit"]');
    const p = box && box.querySelector('[data-role="cost-pnl"]');
    if (p) p.hidden = !noPnl(sel.value);
  }
  const addBtnHtml = () => `<div class="btn-row" data-role="add-entry-row"><button type="button" class="btn btn-secondary" data-act="add-entry">＋ 再加一筆</button><span class="field-hint">最多 ${batchMax()} 筆，每筆拆成一張單</span></div>`;
  /** 單位請款：能力旗標晚到時，把原本的類別下拉換成含自訂類別的那一套（跟個人代墊同一個元件） */
  function applyCustomCat(root) {
    if (!customOk() || root.querySelector('[data-role="cat-rm"]')) return;
    const sel = root.querySelector('[data-field="category"]');
    if (!sel) return;
    const v = collect();
    const held = root.querySelector('[data-role="cat-new"]');
    if (held) held.remove();
    sel.closest('.field').outerHTML = advCatField(v);
    root.querySelector('[data-field="vendor_name"]').closest('.field').insertAdjacentHTML('beforebegin', advCatNewField(v));
  }
  /** 可選單位讀到之後把欄位插進單筆表單（不重畫整張表單：照片、游標都留著）。沒得選＝一個字都不加 */
  function applyCost() {
    const root = formEl();
    if (!root || KEEP_TYPES.indexOf(type) === -1 || batch) return;
    if (type === 'unitpay') applyCustomCat(root);
    if (!costShown()) {
      if (pendingCost && cost && cost.state === 'ok' && !resub) {
        const note = el.querySelector('[data-role="draft-note"]');
        if (note) note.textContent = type === 'unitpay' ? '目前單位請款只能算在自己的單位，這張會算在你自己的單位。' : '目前不能替別的單位代墊，這張會算在你自己的單位。';
        pendingCost = '';
        costDropped = type === 'unitpay';
      }
    } else if (!root.querySelector('[data-role="cost-unit"]')) {
      const desc = root.querySelector('[data-field="desc"]');
      if (!desc) return;
      desc.closest('.field').insertAdjacentHTML('beforebegin', costFieldHtml(pendingCost, 'f-cost', 'data-field="cost_unit"'));
      pendingCost = '';
    }
    if (canAddEntry() && !root.querySelector('[data-role="add-entry-row"]')) root.insertAdjacentHTML('beforeend', addBtnHtml());
  }
  async function loadCost(again) {
    if (!again && cost && cost.state !== 'fail') return;   // 誰能選由後端決定（系統帳號後端回 forbidden → 當成沒得選）
    const wasSure = !!(cost && cost.sure);
    cost = { state: 'loading', sure: wasSure };
    const seq = ++costSeq;
    paintWait();
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => { if (alive && seq === costSeq) { cost.slow = true; paintWait(); } }, SLOW_MS);
    let r;
    try { r = await ctx.api.call('approvals', 'apvCostUnits', {}); } catch (e) { r = null; }
    if (!alive || seq !== costSeq) return;
    clearTimeout(slowTimer);
    const d = r && r.ok && !r.dryrun && r.data && !r.data.dryRun ? r.data : null;
    cost = d && d.own ? { state: 'ok', on: d.on === true, own: d.own, units: Array.isArray(d.units) ? d.units : [], unitpay: d.unitpay && typeof d.unitpay === 'object' ? d.unitpay : null }
      : { state: 'fail', sure: wasSure || !!(r && (r.dryrun || (r.data && r.data.dryRun) || NO_CAPS.indexOf(r.error) !== -1)) };
    if (waiting) { if (capKnown()) showType(type); else paintWait(); return; }
    if (KEEP_TYPES.indexOf(type) === -1 || !formEl()) return;
    if (batch) { syncBatch(); renderBatch(); return; }
    applyCost();
    if (type === 'unitpay') scheduleRoute();   // 歸屬單位這時才定得下來，預告要跟著看那個單位的會計
  }
  /** 送出用的 cost_unit：欄位沒出現＝undefined（payload 不帶這個鍵）；有問題回 {error} */
  function costForPayload(v) {
    if (v.cost_unit !== undefined) {
      if (isStaleCost(v.cost_unit)) return { error: '費用歸屬單位目前不在你負責的範圍，請重選' };
      return { value: v.cost_unit };
    }
    if (type === 'unitpay' && unitCaps()) return { value: cost.own.unit };   // 沒有欄位可選＝自己單位，照樣講明是哪個單位
    if (type === 'unitpay' && resub && priorCost) return { error: costWaitText() };   // 原單歸別的單位，不帶的話後端不收
    if (pendingCost && !resub && !(cost && cost.state === 'ok')) return { error: costWaitText() };
    return {};
  }
  const costWaitText = () => (cost && cost.state === 'loading' ? '正在讀取可選的費用歸屬單位，請稍等一下再送' : '讀不到可選的費用歸屬單位，請重新整理後再送（或清除草稿改算自己的單位）');
  /** 這次送的「別的單位」代碼；歸自己＝'' */
  const otherUnit = (code) => (code && cost && cost.own && code !== cost.own.unit ? code : '');
  /** 單位請款這張實際算哪個「別的單位」（預告、確認框、核對回應都用它）：欄位選的；欄位還沒出現＝草稿帶回的或原單的 */
  function unitCost(v) {
    if (v.cost_unit !== undefined) return otherUnit(v.cost_unit);
    const held = pendingCost || (resub && priorCost ? priorCost.unit : '');
    return held && !(cost && cost.own && held === cost.own.unit) ? held : '';
  }
  /** 單位請款預告要帶的歸屬單位，跟送出帶的是同一個代碼（不然預告的會計跟實際的可能不同）；沒有旗標＝不帶 */
  function unitCostExtra(v) {
    const code = unitCost(v) || (unitCaps() ? cost.own.unit : '');
    return code ? { cost_unit: code } : {};
  }
  /** 單位請款：回應記的歸屬單位跟這次送的（sent＝body.cost_unit）不同就回 {echo}，相同回 null。charge_unit＝後端實際存的；沒有（舊後端）就看 cost_unit */
  function unitCostWrong(sent, r) {
    const d = (r && r.data) || {};
    const real = d.charge_unit && d.charge_unit.unit;
    if (sent && real && real !== sent) return { echo: real };
    const echo = d.cost_unit || '';
    return otherUnit(echo) === otherUnit(sent) ? null : { echo };
  }
  /** 內容指紋：單位請款的自己單位代碼不算（改版前存的記號沒有這個鍵，不能因此當成改過內容） */
  function printOf(t, body, subject) {
    if (t !== 'unitpay' || !body.cost_unit || otherUnit(body.cost_unit)) return contentPrint(body, subject);
    const b = { ...body };
    delete b.cost_unit;
    return contentPrint(b, subject);
  }
  const unitName = (code) => {
    const prior = priorCost && priorCost.unit === code ? unitLabel(priorCost) : '';
    if (!cost || !cost.own) return prior;
    if (!code || code === cost.own.unit) return unitLabel(cost.own);
    return unitLabel(cost.units.find((u) => u.unit === code)) || prior || code;
  };

  // ── 一次送多張：畫面 ────────────────────────────────
  function newPicker(cid) {
    let p = pickers.get(cid);
    if (!p) { p = createPhotoPicker(ctx, { label: type === 'unitpay' ? '拍單據／選照片' : '拍收據／選照片', hint: PHOTO_HINT[type], onChange: () => onPhotos(p) }); pickers.set(cid, p); }
    return p;
  }
  /** 補了欄位或照片：清掉「第 N 筆沒填好」的提示（只清還沒送過的那筆；後端退回的原因留著） */
  function clearPlanError(row) {
    if (!row || row.getAttribute('data-status') !== 'new') return;
    const em = row.querySelector('[data-role="entry-msg"]');
    if (!em || !em.textContent) return;
    em.textContent = '';
    const msg = el.querySelector('[data-role="send-msg"]');
    if (msg && /^第 \d+ 筆：/.test(msg.textContent)) msg.textContent = '';
  }
  function destroyPickers() { pickers.forEach((p) => p.destroy()); pickers.clear(); }
  /** 另送一張之後的提示；補上照片就收起（沒照片不能送，靠原本的必填檢查） */
  const photoAgainHtml = (id, hidden) => `<p class="apv-entry-msg" data-role="photo-again"${hidden ? ' hidden' : ''}>原本的照片已附在${id ? `單號 ${esc(id)}` : '原單'}，這張請重新附照片</p>`;
  function togglePhotoAgain(scope, pk) {
    const note = scope && scope.querySelector('[data-role="photo-again"]');
    if (note && pk) note.hidden = pk.count() > 0;
  }
  /** 照片增減（單張與多張共用：單張的挑選器按「再加一筆」會搬進第 1 筆，所以用元素找它現在在哪一筆；client_id 也可能換新） */
  function onPhotos(pk) {
    const row = pk && pk.el.closest && pk.el.closest('[data-role="adv-entry"]');
    togglePhotoAgain(row || formEl(), pk);
    clearPlanError(row);
  }
  const ENTRY_TAG = { new: ['', ''], failed: ['沒送出', 'tag-danger'], unsure: ['不確定有沒有送出', 'tag-warn'], sent: ['已送出', 'tag-ok'], warn: ['已送出・要處理', 'tag-danger'], conflict: ['未送出', 'tag-danger'] };
  function entryHtml(e, i) {
    const attempted = batch.some((x) => x.status !== 'new');
    const tag = e.sending ? ['送出中…', 'tag-info'] : e.status === 'new' && attempted ? ['還沒送', 'tag-warn'] : ENTRY_TAG[e.status] || ['', ''];
    const editable = isEditable(e) && !e.sending && !sending;
    const msg = e.msg ? `<p class="apv-entry-msg${e.status === 'unsure' ? ' is-warn' : ''}" data-role="entry-msg">${esc(e.msg)}</p>` : '<p class="apv-entry-msg" data-role="entry-msg"></p>';
    const head = `<div class="apv-entry-head"><h3 class="apv-sec-title">${batch.length === 1 ? '這一筆' : `第 ${i + 1} 筆`}</h3>
      ${tag[0] ? `<span class="tag ${tag[1]}" data-role="entry-tag">${esc(tag[0])}${e.id && (e.status === 'sent' || e.status === 'warn') ? ` ${esc(e.id)}` : ''}</span>` : ''}
      ${editable && batch.length > 1 ? `<button type="button" class="apv-link" data-act="del-entry" data-cid="${esc(e.client_id)}" aria-label="刪除第 ${i + 1} 筆">刪除這筆</button>` : ''}</div>`;
    const open = `<section class="apv-entry" data-role="adv-entry" data-cid="${esc(e.client_id)}" data-status="${esc(e.status)}">${head}${msg}`;
    if (!editable) {   // 鎖住：只列內容
      const isU = type === 'unitpay';
      const cat = resolveAdvCat(e.category, e.category_note);
      const p = pickers.get(e.client_id);
      const kv = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
      return `${open}<dl class="apv-entry-dl">${kv('金額', `NT$ ${esc(money(toNum(e.amount)))}`)}${isU ? kv('費用日期', esc(e.spend_date || '—')) + kv('希望付款日', esc(e.pay_date)) : kv('支出日', esc(e.spend_date))}${kv('類別', esc(cat.category_note || CATEGORY[cat.category] || ''))}${isU ? kv('廠商名稱', esc(e.vendor_name)) : ''}${e.cost_unit && cost && cost.own ? kv('費用歸屬單位', esc(unitName(e.cost_unit))) : ''}${kv('說明', esc(e.desc))}${p && p.count() ? kv(isU ? '單據照片' : '收據照片', `${p.count()} 張`) : ''}</dl>
      ${e.status === 'unsure' && !e.sending ? '<p class="field-hint">內容不能改：重送時會先問系統上次有沒有收到，收到了不會多一張。</p>' : ''}${e.status === 'conflict' && !sending ? conflictActions(e) : ''}</section>`;
    }
    const k = e.client_id;
    const isU = type === 'unitpay';
    const full = customOk();   // 單位請款的後端不收自訂類別時：只有原本的類別，手上已是自訂的那一項照留
    const { saved, st } = advCatState_({ category: e.category, category_note: e.category_note });
    const opt = (val, label) => `<option value="${esc(val)}"${st.sel === val || (!full && val === CAT_NEW && isCustomSel(st.sel)) ? ' selected' : ''}>${esc(label)}</option>`;
    const extra = full ? saved.map((n) => opt(CAT_SAVED + n, n)).concat([opt(CAT_NEW, '＋ 新增自訂類別')]) : isCustomSel(st.sel) ? [opt(CAT_NEW, st.note || '自訂類別')] : [];
    const cats = Object.keys(CATEGORY).map((c) => opt(c, CATEGORY[c])).concat(extra).join('');
    const showNote = st.sel === CAT_NEW || (!full && isCustomSel(st.sel));
    const date = (name, id, label, val) => `<div class="field">${lab(`${id}-${k}`, label)}<input class="input" id="${id}-${esc(k)}" data-bf="${name}" type="date"${REQ} value="${esc(val)}"></div>`;
    return `${open}
      <div class="apv-row3">
        <div class="field">${lab(`e-amt-${k}`, '金額（元）')}<input class="input" id="e-amt-${esc(k)}" data-bf="amount" type="number" inputmode="numeric" step="1" min="1"${REQ} value="${esc(e.amount)}"></div>
        ${date('spend_date', 'e-date', isU ? '費用日期' : '支出日', e.spend_date)}
        ${isU ? date('pay_date', 'e-pdate', '希望付款日', e.pay_date) : ''}
        <div class="field">${lab(`e-cat-${k}`, '類別')}<select class="input" id="e-cat-${esc(k)}" data-bf="category"${REQ}>${cats}</select></div>
      </div>
      <div class="field" data-bf-role="cat-new"${showNote ? '' : ' hidden'}>${lab(`e-note-${k}`, `自訂類別名稱（最多 ${CAT_NOTE_MAX} 字）`)}<input class="input" id="e-note-${esc(k)}" data-bf="category_note" autocomplete="off" value="${esc(st.note)}"></div>
      ${isU ? `<div class="field">${lab(`e-vname-${k}`, '付款對象：廠商名稱')}<input class="input" id="e-vname-${esc(k)}" data-bf="vendor_name" maxlength="60" list="f-vname-list" autocomplete="off"${REQ} value="${esc(e.vendor_name || '')}"></div>` : ''}
      ${costShown() ? costFieldHtml(e.cost_unit, `e-cost-${esc(k)}`, 'data-bf="cost_unit"') : ''}
      <div class="field">${lab(`e-desc-${k}`, '說明')}<textarea class="input" id="e-desc-${esc(k)}" data-bf="desc" rows="2" maxlength="200"${REQ}>${esc(e.desc)}</textarea></div>
      <div class="field">${grp(isU ? '單據照片' : '收據照片')}${e.prev_id ? photoAgainHtml(e.prev_id, !!(pickers.get(k) && pickers.get(k).count())) : ''}<div data-role="entry-photo"></div></div></section>`;
  }
  /** 把畫面上的欄位收回 batch（鎖住的那幾筆沒有欄位，不動） */
  function syncBatch() {
    const root = formEl();
    if (!root || !batch) return;
    batch.forEach((e) => {
      const row = root.querySelector(`[data-role="adv-entry"][data-cid="${e.client_id}"]`);
      if (!row || !row.querySelector('[data-bf="amount"]')) return;
      const g = (n) => { const x = row.querySelector(`[data-bf="${n}"]`); return x ? x.value : undefined; };
      e.amount = g('amount'); e.spend_date = g('spend_date'); e.category = g('category'); e.desc = g('desc');
      e.category_note = e.category === CAT_NEW ? (g('category_note') || '') : '';
      if (type === 'unitpay') { e.pay_date = g('pay_date'); e.vendor_name = g('vendor_name'); }
      const cu = g('cost_unit');
      if (cu !== undefined) e.cost_unit = cost && cost.own && cu === cost.own.unit ? '' : cu;
    });
  }
  /** 鎖住、沒送出那一筆下面的說明與按鈕 */
  function conflictActions(e) {
    const gone = GONE_STATUS.indexOf(e.was) !== -1;
    const btn = (act, style, text) => `<button type="button" class="btn btn-${style}" data-act="${act}" data-cid="${esc(e.client_id)}">${text}</button>`;
    const drop = btn('drop-entry', 'secondary', '放棄這筆');
    let hint = '原單收到的是之前送的內容，上面這份沒有送出。另送一張要重新附照片。';
    let buttons = btn('renew-entry', 'primary', '以新內容另送一張') + drop;
    if (gone) {
      hint = `原單已經${e.was === 'voided' ? '作廢' : '撤回'}，沒有單在簽。要送請按「以這份內容送新的一張」，照片要重新附。`;
      buttons = btn('renew-entry', 'primary', '以這份內容送新的一張') + btn('see-entry', 'secondary', '去看原單') + drop;
    } else if (type === 'unitpay') {
      hint = '原單收到的是之前送的內容，上面這份沒有送出。原單還有效的話，另送一張兩張都會付款。另送一張要重新附單據。';
      buttons = btn('see-entry', 'primary', '去看原單') + btn('renew-entry', 'secondary', '這是另一筆，另送一張') + drop;
    }
    return `<p class="field-hint">${hint}</p>
      <div class="btn-row" data-role="conflict-actions">${buttons}</div>`;
  }
  function sendLabel() {
    const left = pendingOf(batch).length;
    if (!left) return openOf(batch).length ? '請先處理沒送出的那筆' : '到我的單';
    if (batch.length === 1) return batch[0].status === 'new' ? '送出' : '重送';
    return batch.some((e) => e.status !== 'new') ? `重送沒成功的 ${left} 筆` : `送出 ${left} 筆`;
  }
  function renderBatch() {
    const root = formEl();
    if (!root || !batch) return;
    const intro = type === 'unitpay' ? `請公司直接付錢給廠商。簽完後財務部依廠商帳戶匯款。${batch.length > 1 ? '每一筆拆成一張單，各自簽核。' : ''}` : '你先墊了錢，請公司還給你。下個月 10 號會將代墊款項撥款到個人帳戶。每一筆拆成一張單，各自簽核。';
    const vendors = type === 'unitpay' ? `<datalist id="f-vname-list" data-role="vendor-list">${(vendorNames || []).map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>` : '';
    root.innerHTML = `<p class="apv-intro">${intro}</p>${vendors}
      <div class="stack" data-role="entries">${batch.map(entryHtml).join('')}</div>
      ${canAddEntry() && batch.length < batchMax() && !sending && pendingOf(batch).length ? addBtnHtml() : ''}`;
    if (vendors) loadVendorNames();
    batch.forEach((e) => {
      const slot = root.querySelector(`[data-role="adv-entry"][data-cid="${e.client_id}"] [data-role="entry-photo"]`);
      if (slot) slot.appendChild(newPicker(e.client_id).el);
    });
    const btn = el.querySelector('[data-role="send-btn"]');
    if (btn && !sending) btn.textContent = sendLabel();
    const pv = el.querySelector('[data-act="preview"]');
    if (pv) pv.disabled = !pendingOf(batch).length;
    paintRoute();
  }
  function addEntry() {
    if (sending || !canAddEntry()) return;
    if (!batch) {   // 單筆 → 多張：第 1 筆沿用目前的內容、client_id 與照片
      held = null;   // 快照改由 batch 保管
      const kept = singleUnsure ? singleSentForm : null;   // 未確認的那筆鎖住時保留送出當時的內容與照片
      const v = kept || collect();
      const first = (type === 'unitpay' ? unitEntry : newEntry)(clientId, { ...v, cost_unit: otherUnit(v.cost_unit) });
      if (singleUnsure) {
        first.status = 'unsure';
        first.msg = `不確定有沒有送出（連線逾時或中斷）${kept && JSON.stringify(collect()) !== JSON.stringify(kept) ? '；這一筆保留當時送出的內容' : ''}`;
        first.sent_files = singleSent.slice();
        if (picker && picker.ids().slice().sort().join() !== singleSent.slice().sort().join()) { picker.destroy(); picker = null; }   // 送出後換過照片：不帶進去，只拿當時的檔號比對
      }
      if (picker) { pickers.set(first.client_id, picker); picker = null; }
      first.prev_id = singlePrevId;
      singlePrevId = '';
      batch = [first];
      const msg = el.querySelector('[data-role="send-msg"]');
      if (msg) msg.textContent = '';
    } else syncBatch();
    if (batch.length >= batchMax()) return;
    const e = type === 'unitpay' ? unitEntry(newClientId(), {}) : newEntry(newClientId(), { spend_date: today() });
    batch.push(e);
    resetRoute();
    renderBatch();
    scheduleSave();
    const row = formEl().querySelector(`[data-role="adv-entry"][data-cid="${e.client_id}"]`);
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'start' });
  }
  function delEntry(cid) {
    if (sending || !batch) return;
    syncBatch();
    const i = batch.findIndex((e) => e.client_id === cid && isEditable(e));
    if (i === -1 || batch.length <= 1) return;
    batch.splice(i, 1);
    const p = pickers.get(cid);
    if (p) { p.destroy(); pickers.delete(cid); }
    if (batch.length === 1 && isEditable(batch[0])) { toSingle(); scheduleSave(); return; }
    renderBatch();
    scheduleSave();
  }
  /** 衝突的那筆：換新 client_id 另送（內容與照片保留、回到可改，按送出才送） */
  function renewConflict(cid) {
    if (sending || !batch) return;
    syncBatch();
    const e = batch.find((x) => x.client_id === cid && x.status === 'conflict');
    if (!e) return;
    clearUnsure(store(), userId, keyType(type), cid);
    renewEntry(e, newClientId());
    const p = pickers.get(cid);
    if (p) { p.destroy(); pickers.delete(cid); }   // 原照片已綁在原單，不能沿用
    afterResolve();
  }
  async function dropConflict(cid) {
    if (sending || !batch) return;
    const my = batch;
    const e = my.find((x) => x.client_id === cid && x.status === 'conflict');
    if (!e || !(await ctx.ui.confirm(`放棄這筆？這份內容不會送出${e.id ? `，原單 ${e.id} 不受影響` : ''}。`))) return;
    const i = my.indexOf(e);
    if (!alive || batch !== my || i === -1) return;
    syncBatch();
    clearUnsure(store(), userId, keyType(type), cid);
    my.splice(i, 1);
    const p = pickers.get(cid);
    if (p) { p.destroy(); pickers.delete(cid); }
    if (!my.length) { clearDraft(store(), userId, keyType(type)); showType(type); return; }
    afterResolve();
  }
  /** 衝突處理完：只剩一筆可改的回單筆畫面；沒有還沒了結的就清草稿 */
  function afterResolve() {
    const msg = el.querySelector('[data-role="send-msg"]');
    if (msg) msg.textContent = '';
    if (batch.length === 1 && isEditable(batch[0])) { toSingle(); writeDraft(); return; }
    renderBatch();
    writeDraft();
  }
  /** 只剩一筆還沒送的 → 回到原本的單筆畫面 */
  function toSingle() {
    const e = batch[0];
    const p = pickers.get(e.client_id);
    const ids = p ? p.ids() : [];
    batch = null;
    held = null;
    clientId = e.client_id;
    singleUnsure = false;
    singlePrevId = e.prev_id || '';
    el.querySelector('[data-role="send-btn"]').textContent = '送出';
    renderForm({ spend_date: e.spend_date, pay_date: e.pay_date, vendor_name: e.vendor_name, category: e.category, category_note: e.category_note, amount: e.amount, desc: e.desc, cost_unit: e.cost_unit, __files: ids.map((id) => ({ id })) }, false);
  }
  /** 單位請款逾時：當場鎖住（照片挑選器搬過去，再送時照樣帶上：後端沒收過就用它建單） */
  function lockSingle() {
    batch = [held];
    if (picker) { pickers.set(held.client_id, picker); picker = null; }
    held = null;
    singleUnsure = false;
    resetRoute();
    renderBatch();
    el.querySelector('[data-role="send-btn"]').textContent = sendLabel();
    writeDraft();
  }

  // ── 畫面 ────────────────────────────────────────────
  function teardownWidgets() {
    if (picker) { picker.destroy(); picker = null; }
    if (pad && typeof pad.destroy === 'function') pad.destroy();
    pad = null;
    if (tform) { tform.destroy(); tform = null; }
    destroyPickers();
  }
  function setSendState(st) {
    const btn = el.querySelector('[data-role="send-btn"]');
    if (!btn) return;
    btn.disabled = !(st && st.canSend);
    const pv = el.querySelector('[data-act="preview"]');
    if (pv) pv.disabled = !(st && st.canSend);
  }
  const PHOTO_HINT = { expense: '至少 1 張', advance: '至少 1 張', unitpay: '至少 1 張', personnel: '至少 1 張' };   // 張數上限由照片挑選器自己寫
  function renderForm(v, keepPhotos) {
    paintOld();   // 每一種表單畫面都經過這裡（含草稿恢復成單張、多張）
    const keep = keepPhotos && picker ? picker.ids().map((id) => ({ id })) : (v.__files || []);
    teardownWidgets();
    const root = formEl();
    if (batch) { renderBatch(); return; }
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
      if (KEEP_TYPES.indexOf(type) !== -1 && singlePrevId) slot.insertAdjacentHTML('beforebegin', photoAgainHtml(singlePrevId, keep.length > 0));
      const pk = picker = createPhotoPicker(ctx, { max: type === 'personnel' ? MAX_PAPER_PHOTOS : MAX_PHOTOS, onChange: () => onPhotos(pk), initial: keep, label: type === 'unitpay' ? '拍單據／選照片' : PAY_TYPES.indexOf(type) !== -1 ? '拍收據／選照片' : '拍照／選照片', hint: PHOTO_HINT[type] || '' });
      slot.appendChild(picker.el);
    }
    const cv = root.querySelector('[data-role="sign-pad"]');
    if (cv) pad = ctx.ui.signaturePad(cv);
    if (KEEP_TYPES.indexOf(type) !== -1) { pendingCost = v.cost_unit || ''; applyCost(); }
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
    const wait = newType === 'unitpay' && !resub && !capKnown();
    if (wait) {   // 換到等待畫面前，上一個單種最後幾秒打的字先存起來
      if (dirty && DRAFT_TYPES.indexOf(type) !== -1) writeDraft();
      clearTimeout(saveTimer);
      dirty = false;
    }
    waiting = wait;
    type = newType;
    screen++;
    clientId = newClientId();
    carriedId = '';
    batch = null;
    held = null;
    pendingCost = '';
    costDropped = false;
    singleUnsure = false;
    singlePrevId = '';
    resetRoute();
    if (waiting) {
      draw();
      ['[data-act="send"]', '[data-act="preview"]'].forEach((x) => el.querySelector(x).setAttribute('disabled', ''));
      el.querySelector('[data-act="clear-draft"]').remove();
      paintWait();
      return;
    }
    // 上一次沒問到結果的那一筆：沿用它的 client_id（後端收過就回原單，沒收過照常建單）
    const mark = resub ? null : loadUnsure(store(), userId, keyType(type));
    if (mark) clientId = mark.cid;
    carriedId = mark ? mark.cid : '';
    draw();
    let v = {};
    const note = el.querySelector('[data-role="draft-note"]');
    if (!resub && DRAFT_TYPES.indexOf(type) !== -1) {
      const d = loadDraft(store(), userId, keyType(type));
      const many = KEEP_TYPES.indexOf(type) !== -1 ? fromDraft(d) : null;
      if (many) {
        batch = many;
        note.textContent = many.length === 1 ? '已帶入上次沒送完的那一筆（照片要重新附）。' : `已帶入上次沒送完的 ${many.length} 筆（照片要重新附）。`;
        if (many.length === 1 && isEditable(many[0])) { note.textContent = '已帶入上次沒送出的草稿（照片要重新附）。'; toSingle(); return; }   // 只有一筆而且確定沒送出 → 一般單張表單
      }
      else if (d) { v = d; note.textContent = '已帶入上次沒送出的草稿（照片要重新附）。'; if (type === 'advance') singlePrevId = typeof d.prev_id === 'string' ? d.prev_id : ''; }
      else note.textContent = '填到一半離開也沒關係，內容會自動存成草稿（照片要重新附）。';
    }
    if (type === 'personnel') note.textContent = '人事異動含個資，不存草稿，離開畫面會清空。';
    if (mark && !batch) note.insertAdjacentHTML('beforeend', '<span data-role="unsure-note"> 上次有一筆送出後不確定有沒有成功，送出前請先到「我的單」確認。<button type="button" class="apv-link" data-act="forget-unsure">我查過了，這是新的一筆</button></span>');
    renderForm(v, false);
  }
  const dropUnsureNote = () => { const x = el.querySelector('[data-role="unsure-note"]'); if (x) x.remove(); };

  // ── 結果不明的記號 ──────────────────────────────────
  /** 送出前記下「這個 client_id 在等結果」。回 {marked: 之前就在等, changed: 這次內容跟那次不同} */
  function markSending(t, cid, print) {
    const m = loadUnsure(store(), userId, keyType(t), cid);
    const marked = !!(m && m.cid === cid);
    const changed = marked && m.fp !== print;
    saveUnsure(store(), userId, keyType(t), cid, changed ? '*' : print);
    return { marked, changed };
  }
  /** 使用者看得到結果時才呼叫：確定送出、確定沒收到才清記號；衝突、不確定留著 */
  function settleMark(t, cid, r, marked) {
    const k = classify(r, marked);
    if (k === 'sent' || k === 'failed' || (!marked && (k === 'auth' || k === 'dryrun' || NEVER_SENT.indexOf(r && r.error) !== -1))) clearUnsure(store(), userId, keyType(t), cid);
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
      return { amount: calc.amount, payload: {
        body: { items: items.map((it) => ({ name: it.name, qty: toNum(it.qty), unit: it.unit, price: toNum(it.price) })), ...(v.vendor.trim() ? { vendor: v.vendor.trim() } : {}), purpose: v.purpose.trim(), need_date: v.need_date },
        files }, previewExtra: { amount: calc.amount } };
    }
    if (type === 'expense') {
      if (!v.spend_date) return warn('請選支出日');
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
      if (isU && !v.spend_date) return warn('請選費用日期');
      if (isU ? !v.pay_date : !v.spend_date) return warn(isU ? '請選希望付款日' : '請選支出日');
      if (!checkExpenseAmount(v.amount)) return warn('金額要是 1 以上的整數元');
      if (isU && !(v.vendor_name || '').trim()) return warn('請填廠商名稱');
      if (!v.desc.trim()) return warn('請填說明');
      if (!files.length) return warn(isU ? '單位請款至少要附一張單據照片' : '個人代墊至少要附一張收據照片');
      if (isU && isCustomSel(v.category) && !customOk()) return warn(customWhy());
      const cat = resolveAdvCat(v.category, v.category_note);   // 自訂類別：category 送 other、名稱放 category_note；自訂內部值不會送到後端
      if (cat.error) return warn(cat.error);
      const b = { ...cat, amount: toNum(v.amount), desc: v.desc.trim() };
      if (isU) { b.pay_date = v.pay_date; b.vendor_name = v.vendor_name.trim().replace(/\s+/g, ' '); b.spend_date = v.spend_date; } else b.spend_date = v.spend_date;
      const cu = costForPayload(v);
      if (cu.error) return warn(cu.error);
      if (noAcct(cu.value)) return warn(noAcctText(cu.value));
      if (cu.value !== undefined) b.cost_unit = cu.value;
      const other = isU ? unitCost(v) : '';
      return { amount: b.amount, cost: other, payload: { body: b, files }, previewExtra: { amount: b.amount, ...(isU ? unitCostExtra(v) : {}) } };
    }
    // personnel
    const kind = v.kind || 'leave';
    const self = kind === 'leave' && (v.mode || 'self') === 'self';
    const subject = (v.subject || '').trim().toUpperCase();
    if (!self && !/^DZY\d{3,}$/.test(subject)) return warn('請填對象同仁的 DZY 編號');
    if (!v.effective) return warn(kind === 'leave' ? '請選最後上班日' : '請選生效日');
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
        if (!files.length || files.length > MAX_PAPER_PHOTOS) return warn(`請附 1～${MAX_PAPER_PHOTOS} 張紙本簽名照`);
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
    if (batch) {
      box.innerHTML = `<p class="apv-route-note" data-role="route-note">${type !== 'unitpay' ? '每一筆拆成一張單，各自依金額簽核；按送出後會逐筆列出誰要簽。' : batch.length > 1 ? '每一筆拆成一張單，各自簽核；按送出後會逐筆列出誰要簽。' : '按送出後會列出誰要簽。'}</p>`;
      return;
    }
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
      const cu = type === 'unitpay' ? unitCostExtra(v) : {};   // 單位請款：第 2 關是這個單位的會計
      if (Number.isInteger(amount) && amount >= 1) return { amount, ...cu };
      return type === 'unitpay' && !routeNoAmountOff ? cu : null;   // 不帶金額問固定三關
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
    if (batch) { paintRoute(); return; }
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
    if (!alive || type === 'travel' || batch) return;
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
      const refused = !!(extra.cost_unit && r && !r.ok && r.error === 'bad_request');   // 選的歸屬單位不收：原因要看得到
      if (probe && !fixed && !refused) { route = { kind: 'idle' }; paintRoute(); return; }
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
    if (batch) { previewBatch(); return; }
    const b = build();
    if (b.error) { ctx.ui.toast(b.error, 'warn'); return; }
    const r = b.route ? { ok: true, data: b.route } : await previewRoute(b.previewExtra);
    if (!alive) return;
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); return; }
    await ctx.ui.dialog({ title: '簽核路線', body: domOf(routeText(r.data)), actions: [{ label: '知道了', value: null, variant: 'primary' }] });
  }

  // ── 一次送多張：檢查、確認、逐張送 ───────────────────
  /** 全部檢查過才回 {items:[{e, body, files}]}；有一筆沒填好回 {error, cid} */
  function planBatch() {
    syncBatch();
    const items = [];
    const withCost = type === 'unitpay' ? !!unitCaps() : costShown();   // 單位請款有旗標就一律講明歸屬單位
    for (let i = 0; i < batch.length; i++) {
      const e = batch[i];
      if (e.status === 'sent' || e.status === 'warn' || e.status === 'conflict') continue;
      const p = pickers.get(e.client_id);
      const bad = (m) => ({ error: batch.length === 1 ? m : `第 ${i + 1} 筆：${m}`, cid: e.client_id });
      if (p && p.busy()) return bad('照片還在上傳，請稍等');
      if (e.cost_unit && !(cost && cost.state === 'ok')) return bad(costWaitText());
      if (isEditable(e) && costShown() && isStaleCost(e.cost_unit)) return bad('費用歸屬單位目前不在你負責的範圍，請重選');
      if (isEditable(e) && costShown() && noAcct(e.cost_unit)) return bad(noAcctText(e.cost_unit));
      if (type === 'unitpay' && isEditable(e) && isCustomSel(e.category) && !customOk()) return bad(customWhy());
      const files = p ? p.ids() : [];
      const r = entryBody(e, { type, fileCount: files.length, withCost, own: withCost ? cost.own.unit : '' });
      if (r.error) return bad(r.error);
      items.push({ e, body: r.body, files, no: i + 1 });
    }
    return { items };
  }
  function showPlanError(plan) {
    const msg = el.querySelector('[data-role="send-msg"]');
    if (msg) msg.textContent = plan.error;
    ctx.ui.toast(plan.error, 'warn');
    const row = formEl().querySelector(`[data-role="adv-entry"][data-cid="${plan.cid}"]`);
    if (!row) return;
    const em = row.querySelector('[data-role="entry-msg"]');
    if (em) em.textContent = plan.error.replace(/^第 \d+ 筆：/, '');
    if (row.scrollIntoView) row.scrollIntoView({ block: 'start' });
  }
  /** 逐筆問後端誰要簽（同金額只問一次）。回 {html} 或 {error} */
  async function batchRouteHtml(items) {
    const cache = new Map();
    const lines = [];
    const isU = type === 'unitpay';
    for (const it of items) {
      const amount = it.body.amount;
      const other = (isU && it.body.cost_unit) || '';
      const key = `${amount}|${other}`;
      let pv = cache.get(key);
      if (!pv) { pv = await previewRoute({ amount, ...(other ? { cost_unit: other } : {}) }); cache.set(key, pv); }
      if (!alive) return {};
      // 單位請款結果不明的那筆：歸屬單位現在查不了路線（開關關了）也要能用原 client_id 再問
      const blind = isU && it.e.status === 'unsure' && pv && !pv.ok && pv.error === 'bad_request';
      // 單位請款的預告被拒（例如歸屬單位剛好沒了會計）：指出是哪一張、後端訊息原文
      if (!blind && (!pv || !pv.ok || !pv.data)) return isU && items.length > 1 ? { error: `第 ${it.no} 筆：${errText(pv)}`, cid: it.e.client_id } : { error: errText(pv) };
      const who = blind ? [] : ((pv.data.steps) || []).filter((s) => stepView(s, pv.data).cls !== 'is-skip' || s.gate === 'unit_acct')
        .map((s) => stepView(s, pv.data)).map((s) => `${s.title}${s.note ? `（${s.note}）` : ''}`);
      const unit = costShown() || (isU && otherUnit(it.body.cost_unit)) ? unitName(it.body.cost_unit) : '';
      const vendor = isU ? `${esc(it.body.vendor_name)}｜` : '';
      lines.push(`<li data-role="confirm-entry"><b>${batch && batch.length === 1 ? '' : `第 ${it.no} 筆｜`}${unit ? `${esc(unit)}｜` : ''}${vendor}NT$ ${esc(money(amount))}</b><br>簽核：${esc(blind ? '目前查不到簽核路線' : who.concat(['財務部匯款']).join(' → '))}${it.e.status === 'unsure' ? '<br><span class="field-hint">上次不確定有沒有送出，這次先確認有沒有收到。</span>' : ''}</li>`);
    }
    const off = !costShown() && items.some((it) => it.e.cost_unit && it.e.status !== 'unsure') ? `<p data-role="confirm-off">${isU ? '目前單位請款只能算在自己的單位' : '目前不能替別的單位代墊'}，這幾張都算在你自己的單位。</p>` : '';
    const split = batch && batch.length === 1 ? '' : `<p data-role="confirm-split">會拆成 ${items.length} 張單，各自簽核。</p>`;
    return { html: `${split}${off}<ul class="apv-confirm-list">${lines.join('')}</ul>` };
  }
  async function previewBatch() {
    if (sending) return;
    const plan = planBatch();
    if (plan.error) { showPlanError(plan); return; }
    const r = await batchRouteHtml(plan.items);
    if (!alive || (!r.html && !r.error)) return;
    if (r.cid) { showPlanError(r); return; }
    if (r.error) { ctx.ui.toast(r.error, 'danger'); return; }
    await ctx.ui.dialog({ title: '簽核路線', body: domOf(r.html), actions: [{ label: '知道了', value: null, variant: 'primary' }] });
  }
  /** 狀態一變就存草稿、重畫；畫面已經離開（或換了單種）就只改草稿裡那一筆 */
  function onEntryChange(my, e, myType) {
    if (alive && batch === my && type === myType) {
      if (openOf(my).length) saveDraft(store(), userId, keyType(myType), draftOf(my));
      else clearDraft(store(), userId, keyType(myType));
      renderBatch();
      const btn = el.querySelector('[data-role="send-btn"]');
      if (btn && sending) btn.textContent = my.length === 1 ? '送出中…' : `送出中 ${my.filter((x) => x.status === 'sent' || x.status === 'warn').length}／${my.length}…`;
      if (!e.sending && (e.status === 'sent' || e.status === 'warn' || e.status === 'failed')) clearUnsure(store(), userId, keyType(myType), e.client_id);
    } else {
      if (patchStored(myType, e) && !e.sending && (e.status === 'sent' || e.status === 'warn' || e.status === 'failed')) clearUnsure(store(), userId, keyType(myType), e.client_id);
      if (myType === 'unitpay' && e.status === 'warn' && !e.sending) ctx.ui.toast(e.msg, 'danger');   // 人已經離開畫面：歸屬單位記錯還是要講
    }
    if ((e.status === 'sent' || e.status === 'warn') && e.category === CAT_NEW) rememberAdvCat(store(), userId, resolveAdvCat(e.category, e.category_note).category_note);
  }
  /** 畫面已經不是送出當時那一張：只改草稿裡那一筆。回「草稿裡原本有沒有這一筆」（登出清過草稿就沒有，記號要留著） */
  function patchStored(t, e) {
    const d = loadDraft(store(), userId, keyType(t));
    const had = (fromDraft(d) || []).some((x) => x.client_id === e.client_id);
    const next = patchDraft(d, e);
    if (next) saveDraft(store(), userId, keyType(t), next);
    else clearDraft(store(), userId, keyType(t));
    return had;
  }
  async function sendBatch() {
    const msg = el.querySelector('[data-role="send-msg"]');
    msg.textContent = '';
    if (!pendingOf(batch).length) {
      if (openOf(batch).length) { msg.textContent = '有一筆沒送出，請在上面選「以新內容另送一張」或「放棄這筆」'; return; }
      ctx.nav('mine', {});
      return;
    }
    const plan = planBatch();
    if (plan.error) { showPlanError(plan); return; }
    const my = batch;
    const myType = type;
    sending = true;
    let stop = '';
    try {
      const r = await batchRouteHtml(plan.items);
      if (!alive || batch !== my) return;
      if (r.cid) { showPlanError(r); return; }
      if (r.error) { msg.textContent = r.error; ctx.ui.toast(r.error, 'danger'); return; }
      const go = await ctx.ui.dialog({ title: my.length === 1 ? `確認送出${TYPE_LABEL[myType]}？` : `確認送出 ${plan.items.length} 筆${TYPE_LABEL[myType]}？`, body: domOf(oldConfirmLine() + r.html),
        actions: [{ label: '再檢查', value: null, variant: 'secondary' }, { label: '確定送出', value: 'ok', variant: 'primary' }] });
      if (go !== 'ok' || !alive || batch !== my) return;
      clearTimeout(saveTimer);
      dirty = false;
      const by = new Map(plan.items.map((it) => [it.e, it]));
      const btn = el.querySelector('[data-role="send-btn"]');
      btn.disabled = true;
      stop = (await runBatch(my, {
        send: (e) => {
          markSending(myType, e.client_id, printOf(myType, by.get(e).body));
          // 單位請款一次多張：每張申報這次共幾張、這是第幾張（照清單位置，重送不變）
          const many = myType === 'unitpay' && my.length > 1 ? { batch: { n: my.length, i: my.indexOf(e) + 1 } } : {};
          return ctx.api.call('approvals', 'apvSubmit', { ...payloadOf(e, by.get(e).body, by.get(e).files, myType), ...many });
        },
        chosenOf: (e) => otherUnit(by.get(e).body.cost_unit),
        echoOf: (code) => (cost && cost.own && code === cost.own.unit ? '' : code),
        ...(myType === 'unitpay' ? { costWrong: (e, r) => unitCostWrong(by.get(e).body.cost_unit, r) } : {}),
        filesOf: (e) => by.get(e).files,
        onChange: (e) => onEntryChange(my, e, myType),
        isAlive: () => alive && batch === my && type === myType
      })).stop;
    } finally {
      sending = false;
      if (alive && batch === my) {
        const btn = el.querySelector('[data-role="send-btn"]');
        if (btn) btn.disabled = false;
        if (my.length === 1 && my[0].status === 'failed') {   // 只有一筆而且確定沒收到 → 回一般單張表單改
          const why = my[0].msg;
          toSingle();
          writeDraft();
          msg.textContent = why;
          ctx.ui.toast(why, 'danger');
        } else renderBatch();
      }
    }
    if (!alive || batch !== my) return;
    if (stop === 'dryrun') { my.forEach((e) => { if (e.status === 'new') clearUnsure(store(), userId, keyType(myType), e.client_id); }); ctx.ui.toast('試跑模式，未真的送出', 'info'); return; }
    const left = pendingOf(my).length;
    const warns = my.filter((e) => e.status === 'warn');
    const clashes = my.filter((e) => e.status === 'conflict').length;
    const gones = my.filter((e) => e.status === 'conflict' && GONE_STATUS.indexOf(e.was) !== -1);
    if (!left && !warns.length && !clashes) {
      clearDraft(store(), userId, keyType(myType));
      ctx.ui.toast(`已送出 ${my.length} 張單`, 'ok');
      ctx.nav('mine', {});
      return;
    }
    const text = warns.length && stop === 'warn' ? warns[warns.length - 1].msg
      : clashes && gones.length === clashes ? `${gones.map((e) => goneText(e.id, e.was)).join('；')}，請看上面的說明`
        : clashes ? (my.length === 1 ? '這一筆已用不同內容送過、沒有送出，請看上面的說明' : `有 ${clashes} 筆已用不同內容送過、沒有送出，請看上面那一筆`)
          : left ? (my.length === 1 ? '這一筆沒成功，看上面的說明' : `還有 ${left} 筆沒成功，看上面每一筆的說明`) : warns.map((e) => e.msg).join('；');
    msg.textContent = text;
    ctx.ui.toast(text, 'danger');
  }

  /** 單筆：回應記的歸屬單位跟這次選的不一樣（例如後端是舊版）→ 要他看到，不能只顯示「已送出」 */
  async function warnNoCost(id, echo) {
    await ctx.ui.dialog({ title: '要請你處理', body: domOf(`<p class="apv-warn-red" data-role="cost-warn" style="color:var(--danger);font-weight:var(--fw-bold)">${esc(warnText(id || '', echo))}</p>`),
      actions: [{ label: '知道了', value: null, variant: 'primary' }] });
  }
  /**
   * 單筆沒送出時的對話框。status：原單狀態（撤回／作廢＝沒有單在跑）；個人代墊的衝突後端不帶，維持原本的兩個選項。
   * 單位請款可另送但不當主按鈕（原單會付款）；人事異動、差旅只能去看原單。
   * carried：client_id 是從記號帶出來的＝收到的是上一次那筆，手上填的可能是另一筆 → 三種單都給「另送一張」，不叫他撤回原單。
   */
  function conflictDialog(id, status, carried) {
    const who = esc(id || '（單號見「我的單」）');
    const see = { label: '去看原單', value: 'see', variant: 'primary' };
    const stay = { label: '留在這裡', value: null, variant: 'secondary' };
    if (GONE_STATUS.indexOf(status) !== -1) {
      return { title: status === 'voided' ? '原單已經作廢' : '原單已經撤回',
        body: domOf(`<p data-role="dup-warn">單號 ${who} 已經${status === 'voided' ? '作廢' : '撤回'}，這次<b>沒有送出</b>，現在沒有單在簽。</p><p>要送的話請送新的一張（${AGAIN_HINT[type] || ''}）。</p>`),
        actions: [{ ...see, variant: 'secondary' }, { label: '以這份內容送新的一張', value: 'new', variant: 'primary' }] };
    }
    const another = { label: '這是另一筆，另送一張', value: 'new', variant: 'secondary' };
    const lose = type === 'personnel' ? '<p>去看原單會離開這個畫面，這裡填的內容會清空。</p>' : type === 'travel' ? '<p>去看原單會離開這個畫面，草稿會留著（收據要重附、距離要重查）。</p>' : '';
    if (carried && type !== 'advance') {
      const pay = type === 'unitpay' ? '<p>原單不會取消，兩張都會付款。</p>' : '';
      return { title: '上次那筆已經收到',
        body: domOf(`<p data-role="dup-warn">上次那筆（單號 ${who}）已經收到；現在畫面上這份<b>沒有送出</b>。</p><p>現在填的如果是另一筆，可以當新的一筆送出（${AGAIN_HINT[type] || ''}）。如果是同一筆，請按「去看原單」。</p>${pay}${lose}`),
        actions: [stay, another, see] };
    }
    const lead = `<p data-role="dup-warn">原單 ${who} 收到的是之前送的內容，現在畫面上這份<b>沒有送出</b>。</p>`;
    if (type === 'advance') {
      return { title: '這筆已用不同內容送過', body: domOf(`${lead}<p>可以用現在的內容另送一張新的單（照片要重新附），或放棄這筆。</p>`),
        actions: [{ label: '放棄這筆', value: 'drop', variant: 'secondary' }, { label: '以新內容另送一張', value: 'new', variant: 'primary' }] };
    }
    const fix = '<p>要改內容，請先撤回原單再重送，已經有人簽過就請簽核人退回。</p>';
    if (type === 'unitpay') {
      return { title: '這筆已用不同內容送過', body: domOf(`${lead}${fix}<p>如果是另一筆錢才另送一張：原單還有效，兩張都會付款（單據要重新附）。</p>`),
        actions: [stay, another, see] };
    }
    return { title: '這筆已用不同內容送過', body: domOf(`${lead}${fix}${lose}`), actions: [stay, see] };
  }
  /** 單筆：這個 client_id 已經用不同內容送過（例如上次回應遺失、改了內容再按），或原單已撤回／作廢。絕不當成功，要他選 */
  async function singleConflict(id, status) {
    const msg = el.querySelector('[data-role="send-msg"]');
    msg.textContent = GONE_STATUS.indexOf(status) !== -1 ? goneText(id, status) : conflictText(id);
    const pick = await ctx.ui.dialog(conflictDialog(id, status, carriedId === clientId));
    if (!alive) return;
    if (pick === 'see') {   // 他已經知道原單在哪：下一次是新的一筆。個人代墊、單位請款的草稿留著那一筆
      clearUnsure(store(), userId, keyType(type), clientId);
      ctx.nav('mine', {});
      return;
    }
    if (pick !== 'new' && pick !== 'drop') return;
    clearUnsure(store(), userId, keyType(type), clientId);
    dropUnsureNote();
    held = null;
    clientId = newClientId();
    singleUnsure = false;
    singleSent = [];
    if (pick === 'new') {   // 原照片已綁在原單：整個挑選器換空的，其他欄位原樣
      singlePrevId = id;
      renderForm({ ...collect(), __files: [] }, false);
      if (DRAFT_TYPES.indexOf(type) !== -1) writeDraft();
      msg.textContent = KEEP_TYPES.indexOf(type) !== -1 ? '已換成新的一張，請重新附照片後按「送出」' : `已換成新的一張（${AGAIN_HINT[type] || ''}），再按「送出」`;
      return;
    }
    clearTimeout(saveTimer);
    dirty = false;
    clearDraft(store(), userId, keyType(type));
    ctx.nav('mine', {});
  }

  async function onSend() {
    if (sending || waiting) return;
    paintOld();
    if (batch) { sendBatch(); return; }
    const msg = el.querySelector('[data-role="send-msg"]');
    msg.textContent = '';
    const b = build();
    if (b.error) { msg.textContent = b.error; ctx.ui.toast(b.error, 'warn'); return; }
    const sentType = type, sentId = clientId, sentScreen = screen;
    const keep = !resub && KEEP_TYPES.indexOf(type) !== -1;
    const sentForm = keep ? collect() : null;   // 跟 payload 同一刻的欄位（試算路線時畫面還能改）
    sending = true;
    try {
      const pv = b.route ? { ok: true, data: b.route } : await previewRoute(b.previewExtra);   // 差旅單的路線跟著試算一起回來
      if (!alive) return;
      // 單位請款退回再送、沿用原單的歸屬單位：預告不收（例如開關關了）不代表不能再送，照送、收不收由後端決定
      const blind = type === 'unitpay' && !!resub && !!b.cost && !!priorCost && b.payload.body.cost_unit === priorCost.unit && !noAcct(b.cost) && !!pv && !pv.ok && pv.error === 'bad_request' && !(pv.data && pv.data.reason === 'unit_no_acct');
      if (!blind && (!pv || !pv.ok)) { msg.textContent = errText(pv); ctx.ui.toast(errText(pv), 'danger'); return; }
      const amountLine = b.amount !== undefined ? `<p>金額 NT$ ${esc(money(b.amount))}</p>` : '';
      const other = type === 'advance' ? otherUnit(b.payload.body.cost_unit) : b.cost || '';
      const costLine = other ? `<p data-role="confirm-cost">費用歸屬單位：${esc(unitName(other))}</p>`
        : type === 'unitpay' && costDropped ? '<p data-role="confirm-off">目前單位請款只能算在自己的單位，這張算在你自己的單位。</p>' : '';
      const go = await ctx.ui.dialog({ title: `確認送出${TYPE_LABEL[type]}？`, body: domOf(`${oldConfirmLine()}${amountLine}${costLine}${blind ? `<p data-role="confirm-noroute">目前查不到簽核路線（${esc(errText(pv))}）。這張維持原單的費用歸屬單位。</p>` : routeText(pv.data)}`),
        actions: [{ label: '再檢查', value: null, variant: 'secondary' }, { label: '確定送出', value: 'ok', variant: 'primary' }] });
      if (go !== 'ok' || !alive || type !== sentType || clientId !== sentId) return;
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
      const wasUnsure = singleUnsure;
      const mark = resub ? { marked: false, changed: false } : markSending(sentType, sentId, printOf(sentType, body, b.payload.subject));
      let sent = null;
      if (keep) {   // 送出前就記下 client_id 與快照：等回應時頁面被關掉、切走，回來仍是「不確定」
        sent = pendingEntry(sentType, sentId, sentForm, files, singlePrevId);
        if (!wasUnsure || !held) held = sent;   // 之前就不確定的：問到結果前留著原本那份
        clearTimeout(saveTimer);
        dirty = false;
        saveDraft(store(), userId, keyType(sentType), draftOf([held]));
      }
      ctx.ui.loading(true);
      let r;
      try {
        r = resub
          ? await ctx.api.call('approvals', 'apvResubmit', { id: resub.id, rev: resub.rev, step: resub.step, body, files })
          : await ctx.api.call('approvals', 'apvSubmit', { client_id: sentId, type: sentType, body, files, ...(b.payload.subject ? { subject: b.payload.subject } : {}), ...(mark.marked ? { retry: true } : {}) });
      } catch (e) {
        if (resub) throw e;
        r = { ok: false, error: (e && e.message) || '網路連線失敗' };
      } finally { ctx.ui.loading(false); }
      // sending 要先放掉：切走再切回的鎖住畫面在收尾時重畫，衝突的按鈕只在沒有送出中時出現
      if (keep && !(alive && type === sentType && clientId === sentId && !batch)) { sending = false; settleAway(sentType, sent, r, wasUnsure, mark.marked, body.cost_unit); return; }
      if (!alive) return;   // 他沒看到結果：記號留著，下次用同一個 client_id 問
      const data = (r && r.data) || {};
      const saved = !resub && r && r.ok && !r.dryrun;
      const gone = saved && GONE_STATUS.indexOf(data.status) !== -1;
      // 後端說「這張上次就收到了」而內容改過：改的沒有生效。後端比過且相同（compared）就以後端為準；個人代墊一定比過
      const stale = saved && data.existing === true && data.compared !== true && mark.changed && sentType !== 'advance';
      if (!keep && !resub && screen !== sentScreen) { sending = false; settleElsewhere(sentType, sentId, r, mark.marked, gone || stale); return; }
      if (gone || stale || (!resub && r && !r.ok && r.error === DUP_CODE)) {
        const id = data.id || '';
        if (keep) { held = Object.assign(sent, { status: 'conflict', id, msg: gone ? goneText(id, data.status) : conflictText(id) }, data.status ? { was: data.status } : {}); writeDraft(); }
        await singleConflict(id, data.status);
        return;
      }
      if (!resub) settleMark(sentType, sentId, r, mark.marked);
      if (!r || !r.ok) {
        const t = errText(r);
        msg.textContent = t;
        ctx.ui.toast(t, isConflict(r) ? 'warn' : 'danger');
        if (keep) {
          const kind = classify(r, wasUnsure);
          if (kind === 'unsure') {
            if (!wasUnsure || classify(r, false) === 'unsure') { singleSent = files.slice(); singleSentForm = sentForm; held = sent; }
            singleUnsure = true;
          } else if (kind === 'failed' || !wasUnsure) { singleUnsure = false; held = null; }   // 後端看過 client_id 才會回的錯誤＝確定沒收到
          writeDraft();
          if (sentType === 'unitpay' && singleUnsure) lockSingle();
        }
        return;
      }
      held = null;
      if (r.dryrun) { if (keep) writeDraft(); ctx.ui.toast('試跑模式，未真的送出', 'info'); return; }
      clearTimeout(saveTimer);
      dirty = false;      // 送成功了：不要讓還沒到期的存草稿計時器或離開時的補存把草稿寫回去
      // 單位請款「改完再送」成功：有能力旗標（或還不知道）時不清草稿，那是另一筆還沒送的新單
      if (!(resub && sentType === 'unitpay' && (unitCaps() || !capKnown()))) clearDraft(store(), userId, keyType(sentType));
      if (KEEP_TYPES.indexOf(type) !== -1 && body.category_note) rememberAdvCat(store(), userId, body.category_note);   // 下次直接列在下拉；寫不進去也不影響送單
      clientId = newClientId();
      singleUnsure = false;
      singlePrevId = '';
      dropUnsureNote();
      const echo = (r.data && r.data.cost_unit) || '';
      // 單位請款一律核對；個人代墊照舊（含「改回自己、回應卻記別家」）
      const wrong = type === 'unitpay' ? unitCostWrong(body.cost_unit, r) : type === 'advance' && 'cost_unit' in body && echo !== other ? { echo } : null;
      if (wrong) {
        await warnNoCost((r.data && r.data.id) || (resub && resub.id), wrong.echo);
        if (!alive) return;
      } else ctx.ui.toast(`已送出${r.data && r.data.id ? `，單號 ${r.data.id}` : ''}${data.existing && sentType !== 'advance' ? '（上次就收到了，沒有多開一張）' : ''}`, 'ok');   // 個人代墊提示照舊
      ctx.nav('mine', {});
    } finally { sending = false; }
  }
  /** 差旅、人事異動的回應回來時畫面已經換過：只收尾、出聲，不動現在畫面上的內容 */
  function settleElsewhere(t, cid, r, marked, unsent) {
    const data = (r && r.data) || {};
    if (r && r.ok && !unsent) {
      settleMark(t, cid, r, marked);
      if (r.dryrun) { ctx.ui.toast('試跑模式，未真的送出', 'info'); return; }
      clearDraft(store(), userId, keyType(t));
      ctx.ui.toast(`已送出${data.id ? `，單號 ${data.id}` : ''}`, 'ok');
      if (type === t && clientId === cid) showType(t);   // 切走又切回、畫面還掛著那個 client_id：重新帶入（同 settleAway）
      return;
    }
    if (r && !r.ok) settleMark(t, cid, r, marked);
    const text = unsent && GONE_STATUS.indexOf(data.status) !== -1 ? goneText(data.id || '', data.status) : unsent || (r && r.error === DUP_CODE) ? conflictText(data.id || '') : errText(r);
    ctx.ui.toast(text, 'danger');
  }
  /** 單張的回應回來時，畫面已經離開或換了單種：只照結果改那一單種的草稿；正停在那一單種就重新帶入 */
  function settleAway(t, sent, r, wasUnsure, marked, sentCost) {
    const list = fromDraft(loadDraft(store(), userId, keyType(t)));
    if (!list || !list.some((x) => x.client_id === sent.client_id)) return;   // 已經放棄、另有結果、或登出清掉了草稿（記號留著）
    const was = (r && r.data && r.data.status) || '';
    const gone = !!(r && r.ok && !r.dryrun) && GONE_STATUS.indexOf(was) !== -1;
    const kind = gone ? 'conflict' : r && r.ok ? (r.dryrun ? 'failed' : 'sent') : classify(r, wasUnsure);
    if (!gone) settleMark(t, sent.client_id, r, marked);
    if (kind === 'unsure' || (kind === 'auth' && wasUnsure)) return;   // 草稿本來就是「不確定」
    const id = (r && r.data && r.data.id) || '';
    let status = kind === 'auth' ? 'failed' : kind;
    // 單位請款：回應記的歸屬單位跟送出當下選的不一樣 → 不能只顯示已送出
    const wrongCost = t === 'unitpay' && status === 'sent' ? unitCostWrong(sentCost, r) : null;
    if (wrongCost) status = 'warn';
    if (status === 'conflict' && was) sent.was = was;
    patchStored(t, Object.assign(sent, { status, id, msg: gone ? goneText(id, was) : status === 'conflict' ? conflictText(id) : status === 'failed' ? errText(r) : wrongCost ? warnText(id, wrongCost.echo) : '' }));
    if ((status === 'sent' || status === 'warn') && sent.category === CAT_NEW) rememberAdvCat(store(), userId, resolveAdvCat(sent.category, sent.category_note).category_note);
    if (wrongCost) ctx.ui.toast(sent.msg, 'danger');   // 整個送單畫面離開了也要講
    if (!alive) return;
    if (wrongCost) { if (type === t) showType(t); return; }
    if (status === 'sent') ctx.ui.toast(`已送出${id ? `，單號 ${id}` : ''}`, 'ok');
    else ctx.ui.toast(sent.msg || errText(r), 'danger');
    if (type === t) showType(t);
  }

  // ── 事件 ────────────────────────────────────────────
  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const tb = t.closest('[data-type]');
    if (tb && sending && batch) { ctx.ui.toast('送出中，請稍等', 'warn'); return; }
    if (tb && !resub) {
      if (tb.getAttribute('data-type') !== type) { showType(tb.getAttribute('data-type')); if (KEEP_TYPES.indexOf(type) !== -1) loadCost(); }
      return;
    }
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
    else if (a === 'add-entry') addEntry();
    else if (a === 'del-entry') delEntry(b.getAttribute('data-cid'));
    else if (a === 'renew-entry') renewConflict(b.getAttribute('data-cid'));
    else if (a === 'drop-entry') dropConflict(b.getAttribute('data-cid'));
    else if (a === 'see-entry') { if (!sending) { writeDraft(); ctx.nav('mine', {}); } }
    else if (a === 'forget-unsure') { if (!sending) { clearUnsure(store(), userId, keyType(type)); clientId = newClientId(); dropUnsureNote(); } }
    else if (a === 'clear-draft') onClearDraft();
    else if (a === 'reload-cap') loadCost(true);
    else if (a === 'see-mine') { if (!sending) ctx.nav('mine', {}); }
    else if (a === 'seen-old') {   // 記畫面上那一份的雜湊：按下之前舊分頁又改過，下次照樣提醒
      seenHere = b.closest('[data-role="old-unsure"]').getAttribute('data-print');
      try { store().setItem(seenOldKey(userId), seenHere); } catch (err) { /* 寫不進去：下次進來再提醒 */ }
      paintOld();
    }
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
  async function onClearDraft() {
    if (sending) return;
    const unsure = batch ? batch.filter((x) => x.status === 'unsure').length : singleUnsure || loadUnsure(store(), userId, keyType(type)) ? 1 : 0;
    if (unsure) {
      const head = !batch || batch.length === 1 ? '這一筆' : `有 ${unsure} 筆`;
      if (!(await ctx.ui.confirm(`${head}不確定有沒有送出。清除前請先到「我的單」確認，免得重複送。確定清除？`))) return;
      if (!alive) return;
    }
    clearTimeout(saveTimer);
    dirty = false;
    clearDraft(store(), userId, keyType(type));
    clearUnsure(store(), userId, keyType(type));
    const btn = el.querySelector('[data-role="send-btn"]');
    if (btn) btn.textContent = '送出';
    showType(type);
    ctx.ui.toast('草稿已清除', 'ok');
  }
  function onInput(e) {
    const t = e.target;
    if (t && t.type === 'file') return;   // 選照片不是改欄位
    const bf = t && t.getAttribute ? t.getAttribute('data-bf') : null;
    if (bf) {   // 多張：欄位只影響那一筆
      const row = t.closest('[data-role="adv-entry"]');
      if (bf === 'category') { const nw = row && row.querySelector('[data-bf-role="cat-new"]'); if (nw) nw.hidden = t.value !== CAT_NEW; }
      if (bf === 'cost_unit') syncCostHint(t);
      clearPlanError(row);
      scheduleSave();
      return;
    }
    if (t && t.getAttribute && t.getAttribute('data-field') === 'cost_unit') {
      syncCostHint(t);
      if (type === 'unitpay') { resetRoute(); scheduleRoute(); }   // 舊預告是別的單位的會計，直接換掉
    }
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
      loadCost();   // 可選的費用歸屬單位：背景讀，不擋第一個畫面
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
    if (KEEP_TYPES.indexOf(type) !== -1) priorCost = f.cost_unit || null;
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
    if (KEEP_TYPES.indexOf(type) !== -1) loadCost();
  }
  start();

  return () => {
    alive = false;
    clearTimeout(saveTimer);
    clearTimeout(routeTimer);
    clearTimeout(slowTimer);
    routeSeq++;
    if (dirty && !resub && DRAFT_TYPES.indexOf(type) !== -1) writeDraft();   // 離開前把最後幾秒的修改存下來
    el.removeEventListener('click', onClick);
    el.removeEventListener('input', onInput);
    el.removeEventListener('change', onChange);
    teardownWidgets();
  };
}
