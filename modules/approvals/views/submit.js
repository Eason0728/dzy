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
 * - 單張送出結果不明（個人代墊、單位請款；第 7 節）：送出當下就把 client_id 與內容快照存進草稿（adv-batch.js 的一筆），重新整理、切單種、
 *   離開畫面回來都鎖住那一筆、用原 client_id 再問，直到確定收下、確定沒收到、或按「清除草稿」放棄。同一畫面裡：個人代墊表單照舊可改
 *   （後端會比內容，不同回衝突）；單位請款當場鎖住（後端不比內容，改了也不會生效）。
 * - 結果不明的記號（2026-12-29；docs/approvals/adv-cost-unit.md 第 13 節）：四種單送出前都記下 client_id 與內容指紋（不在草稿裡，登出不會清），
 *   拿到確定結果才清、只認 24 小時；差旅、人事異動逾時後換單種、重新整理也沿用同一個 client_id。從記號帶出來的遇到衝突，可當另一筆送。
 */
'use strict';

import {
  TYPES, TYPE_LABEL, REMIT_TYPES, PAY_TYPES, CATEGORY, KIND_LABEL, ROLE_LABEL, DEPT_LABEL, calcPurchase, checkExpenseAmount, toNum, money,
  loadDraft, saveDraft, clearDraft, newClientId, errText, isConflict, DRAFT_TYPES, isMatrixRoute,
  CAT_NEW, CAT_SAVED, CAT_NOTE_MAX, advCatState, resolveAdvCat, loadAdvCats, rememberAdvCat, forgetAdvCat, unitLabel,
  GONE_STATUS, goneText, loadUnsure, saveUnsure, clearUnsure, contentPrint, filePrint, seenPrint, addPrint, dropPrint
} from '../lib.js';
import {
  MAX_ENTRIES, DUP_CODE, UNSURE_TEXT, newEntry, unitEntry, renewEntry, isEditable, pendingOf, openOf, entryBody, payloadOf, classify, runBatch, draftOf, fromDraft, patchDraft, warnText, conflictText
} from '../adv-batch.js';
import { stepView } from '../route-card.js';
import { createPhotoPicker, domOf } from '../widgets.js';
import { routeHtml } from '../route-text.js';
import { routeBodyHtml } from '../route-card.js';
import { ensureSubmitStyle } from '../submit-style.js';
import { uploadSignature, attachKey, MAX_PHOTOS, MAX_PAPER_PHOTOS } from '../photo.js';
import { mountTravelForm } from './travel-form.js';
import { stateFromDraft, stateFromBody } from '../travel-state.js';

/** 單張送出結果不明時要留 client_id 與快照的單種（差旅、人事異動不在內） */
const KEEP_TYPES = ['advance', 'unitpay'];
/** 原單的內容或照片不對時怎麼辦 */
const FIX_HOW = '還沒有人簽過可以撤回重送，已經有人簽過請簽核人退回。';
/** 上次就收到、這次附的照片：diff＝一定沒有送到原單上；removed＝這次一張都沒附、原單卻有照片（removedSign＝人事紙本簽名改線上簽）；unsure＝分不出原單收的是哪一次的 */
/** 送單頁那行「放掉記號、開新的一筆」的按鈕字；提醒裡叫人按它，兩邊要逐字相同 */
const FORGET_LABEL = '我查過了，這是新的一筆';
/** 手上這次如果是另一筆：不能讓人照著「撤回重送」把第一筆撤掉。kept＝畫面上的內容沒有被清掉（送出中切回來改過） */
const otherOne = (kept) => `如果這次是另一筆，不要撤回原單${kept ? '（畫面上的內容還在）' : `，回送單頁點同一種單，按「${FORGET_LABEL}」再填`}。`;
const CLEARED = (kept) => (kept ? '' : '這次填的內容會清掉，要重填。');
/** 這次一張都沒附、原單上卻有照片：先講不用再送，免得照著重填又開出第二張。more＝那個情況自己要補的一句 */
const leftOn = (more) => ({ title: '原單上還有照片', text: (id, kept) => `上次那筆已經收到（單號 ${id}），同一筆不用再送。這次沒有附照片，但原單上還掛著上次附的照片。${more}同一筆而不該有那些照片的話，到那張單處理：${FIX_HOW}${kept ? otherOne(true) : `只有這次是另一筆時，才回送單頁點同一種單，按「${FORGET_LABEL}」再填；不要撤回原單。這一頁填的內容會清掉。`}` });
const PHOTO_NOTE = {
  diff: { title: '照片沒有送出', text: (id, kept) => `上次那筆已經收到（單號 ${id}）。這次重新附的照片沒有送出，原單上是上次的照片。${otherOne(kept)}同一筆要換照片才到那張單處理：${FIX_HOW}${CLEARED(kept)}` },
  removed: leftOn(''),
  removedSign: leftOn('這次改成線上簽名沒有生效，原單上仍是上次的紙本簽名照片。'),
  unsure: { title: '請確認原單的照片', text: (id, kept) => `上次那筆已經收到（單號 ${id}）。系統分不出原單上是哪一次附的照片，請到那張單確認。${otherOne(kept)}同一筆而照片不對的話：${FIX_HOW}${CLEARED(kept)}` }
};
/** 內容送過不只一種、分不出原單收到哪一次：不可以斷定沒送出，也不能讓人以為送到了 */
const maybeText = (id) => `畫面上這份可能沒有送出。系統分不出原單 ${id || '（單號見「我的單」）'} 收到的是哪一次的內容。`;
const maybeToast = (id) => `這一筆可能沒有送出，請到原單 ${id || '（單號見「我的單」）'} 比對`;
const MAYBE_BAR = '這一筆可能沒有送出，請先看上面的說明比對原單';
const WAIT_TEXT = '上一次送出還在等回應，請等結果出來再按；這次按的沒有送出任何東西。';
const editedText = (id) => `上一次送出的已經收到（單號 ${id || '見「我的單」'}）。已送出的是修改前的內容，畫面上改過的還沒送出；原單要改的話：${FIX_HOW}`;
const isMaybe = (e) => e.status === 'conflict' && e.msg === maybeText(e.id);
/** 後端回原單（existing）而且沒有比對過內容（compared）：內容、照片有沒有生效只能靠畫面自己的記號判斷 */
const uncompared = (r) => !!(r && r.ok && !r.dryrun && r.data && r.data.existing === true && r.data.compared !== true);
/** 改過的內容沒有生效、或分不出有沒有生效 → 換成跟後端「重複衝突」同一種回應，不能當成送出 */
const asDup = (r, maybe) => ({ ok: false, error: DUP_CODE, data: { id: r.data.id, status: r.data.status, maybe } });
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
  let sendingScreen = 0, sendingType = '';   // 送出中的是哪個畫面、哪個單種
  let editedSinceLeft = false;   // 送出中切走又回到那個單種、改過內容：舊回應回來時不能清掉畫面
  const sentCids = new Set();    // 這個畫面送過、還沒有確定結果的 client_id（記號可能被別的分頁蓋掉）
  let dirty = false;      // 有還沒寫進草稿的修改
  let travelCfg = null;   // apvTravelCfgGet 的 data（站名、地標、費率快照、開關 on）；null＝還沒讀到或讀不到
  let tform = null;       // 差旅餐費表單（travel-form.js）
  // ── 費用歸屬單位與一次送多張（只用在個人代墊）──
  let cost = null;        // apvCostUnits：{state:'loading'|'ok'|'fail', on, own, units}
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
        <div class="field">${lab('f-pdate', '希望付款日')}<input class="input" id="f-pdate" data-field="pay_date" type="date"${REQ} value="${esc(v.pay_date || '')}"></div>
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
    saveTimer = setTimeout(() => { dirty = false; writeDraft(); }, 400);
  }
  /** 現在畫面上的內容寫進草稿。歸屬單位只記「別的單位」（自己單位＝預設，不存） */
  function writeDraft() {
    if (batch) {
      syncBatch();
      if (openOf(batch).length) saveDraft(store(), userId, type, draftOf(batch));
      else clearDraft(store(), userId, type);
      return;
    }
    if (held) { saveDraft(store(), userId, type, draftOf([held])); return; }
    const v = collect();
    if (type === 'advance') {
      if (v.cost_unit !== undefined) { if (cost && cost.own && v.cost_unit === cost.own.unit) delete v.cost_unit; }
      else if (pendingCost) v.cost_unit = pendingCost;   // 可選單位還沒讀到：不要把草稿裡原本選的弄丟
      if (singlePrevId) v.prev_id = singlePrevId;   // 「另送一張」的原單號：重新整理後照樣提示重附照片（舊草稿沒這欄＝不提示）
    }
    saveDraft(store(), userId, type, v);
  }
  /** 單張送出當下的快照（狀態＝不確定；畫面上之後改的內容不算） */
  function pendingEntry(t, cid, v, files, prevId) {
    const e = t === 'unitpay' ? unitEntry(cid, v) : newEntry(cid, { ...v, cost_unit: otherUnit(v.cost_unit) });
    return Object.assign(e, { status: 'unsure', msg: UNSURE_TEXT, sent_files: files.slice(), prev_id: prevId || '' });
  }

  // ── 費用歸屬單位 ────────────────────────────────────
  /** 欄位要不要出現：開關開著、而且有別的單位可選（或改完再送的舊單本來就歸別的單位） */
  const costShown = () => !!(type === 'advance' && cost && cost.state === 'ok' && cost.on && (cost.units.length || (resub && priorCost)));
  const canAddEntry = () => costShown() && !resub && cost.units.length > 0;
  const isStaleCost = (code) => !!(code && cost && cost.own && code !== cost.own.unit && !cost.units.some((u) => u.unit === code));
  function costFieldHtml(sel, id, attr) {
    const own = cost.own;
    const list = [[own.unit, `${unitLabel(own)}（我的單位）`]].concat(cost.units.map((u) => [u.unit, unitLabel(u)]));
    if (isStaleCost(sel)) list.push([sel, `${priorCost && priorCost.unit === sel ? unitLabel(priorCost) : '先前選的單位'}（目前不在你負責的範圍，請重選）`]);
    const cur = sel || own.unit;
    return `<div class="field" data-role="cost-unit">${lab(id, '費用歸屬單位')}<select class="input" id="${id}" ${attr}>${list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <p class="field-hint">替別的單位先墊的錢選那個單位；款項一樣匯給你。</p>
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
  const addBtnHtml = () => `<div class="btn-row" data-role="add-entry-row"><button type="button" class="btn btn-secondary" data-act="add-entry">＋ 再加一筆</button><span class="field-hint">最多 ${MAX_ENTRIES} 筆，每筆拆成一張單</span></div>`;
  /** 可選單位讀到之後把欄位插進單筆表單（不重畫整張表單：照片、游標都留著）。沒得選＝一個字都不加 */
  function applyCost() {
    const root = formEl();
    if (!root || type !== 'advance' || batch) return;
    if (!costShown()) {
      if (pendingCost && cost && cost.state === 'ok' && !resub) {
        const note = el.querySelector('[data-role="draft-note"]');
        if (note) note.textContent = '目前不能替別的單位代墊，這張會算在你自己的單位。';
        pendingCost = '';
      }
      return;
    }
    if (root.querySelector('[data-role="cost-unit"]')) return;
    const desc = root.querySelector('#f-desc');
    if (!desc) return;
    desc.closest('.field').insertAdjacentHTML('beforebegin', costFieldHtml(pendingCost, 'f-cost', 'data-field="cost_unit"'));
    pendingCost = '';
    if (canAddEntry()) root.insertAdjacentHTML('beforeend', addBtnHtml());
  }
  async function loadCost() {
    if (cost && cost.state !== 'fail') return;   // 誰能選由後端決定（系統帳號後端回 forbidden → 當成沒得選）
    cost = { state: 'loading' };
    let r;
    try { r = await ctx.api.call('approvals', 'apvCostUnits', {}); } catch (e) { r = null; }
    if (!alive) return;
    const d = r && r.ok && !r.dryrun && r.data && !r.data.dryRun ? r.data : null;
    cost = d && d.own ? { state: 'ok', on: d.on === true, own: d.own, units: Array.isArray(d.units) ? d.units : [] } : { state: 'fail' };
    if (type !== 'advance' || !formEl()) return;
    if (batch) { syncBatch(); renderBatch(); } else applyCost();
  }
  /** 送出用的 cost_unit：欄位沒出現＝undefined（payload 不帶這個鍵）；有問題回 {error} */
  function costForPayload(v) {
    if (v.cost_unit !== undefined) {
      if (isStaleCost(v.cost_unit)) return { error: '費用歸屬單位目前不在你負責的範圍，請重選' };
      return { value: v.cost_unit };
    }
    if (pendingCost && !resub && !(cost && cost.state === 'ok')) return { error: costWaitText() };
    return {};
  }
  const costWaitText = () => (cost && cost.state === 'loading' ? '正在讀取可選的費用歸屬單位，請稍等一下再送' : '讀不到可選的費用歸屬單位，請重新整理後再送（或清除草稿改算自己的單位）');
  /** 這次送的「別的單位」代碼；歸自己＝'' */
  const otherUnit = (code) => (code && cost && cost.own && code !== cost.own.unit ? code : '');
  const unitName = (code) => {
    if (!cost || !cost.own) return '';
    if (!code || code === cost.own.unit) return unitLabel(cost.own);
    return unitLabel(cost.units.find((u) => u.unit === code)) || (priorCost && priorCost.unit === code ? unitLabel(priorCost) : code);
  };

  // ── 一次送多張：畫面 ────────────────────────────────
  function newPicker(cid) {
    let p = pickers.get(cid);
    if (!p) { p = createPhotoPicker(ctx, { label: '拍收據／選照片', hint: PHOTO_HINT.advance, onChange: () => onPhotos(p) }); pickers.set(cid, p); }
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
  /** 送出中切走又回到那個單種之後動過畫面 */
  function noteEdit() {
    if (sending && screen !== sendingScreen && type === sendingType) editedSinceLeft = true;
  }
  function beginSending() {
    sending = true;
    sendingScreen = screen;
    sendingType = type;
    editedSinceLeft = false;
  }
  function onPhotos(pk) {
    noteEdit();
    const row = pk && pk.el.closest && pk.el.closest('[data-role="adv-entry"]');
    togglePhotoAgain(row || formEl(), pk);
    clearPlanError(row);
  }
  const ENTRY_TAG = { new: ['', ''], failed: ['沒送出', 'tag-danger'], unsure: ['不確定有沒有送出', 'tag-warn'], sent: ['已送出', 'tag-ok'], warn: ['已送出・要處理', 'tag-danger'], conflict: ['未送出', 'tag-danger'] };
  function entryHtml(e, i) {
    const attempted = batch.some((x) => x.status !== 'new');
    const tag = e.sending ? ['送出中…', 'tag-info'] : e.status === 'new' && attempted ? ['還沒送', 'tag-warn'] : isMaybe(e) ? ['請先比對原單', 'tag-warn'] : ENTRY_TAG[e.status] || ['', ''];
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
      return `${open}<dl class="apv-entry-dl">${kv('金額', `NT$ ${esc(money(toNum(e.amount)))}`)}${isU ? kv('希望付款日', esc(e.pay_date)) : kv('支出日', esc(e.spend_date))}${kv('類別', esc(cat.category_note || CATEGORY[cat.category] || ''))}${isU ? kv('廠商名稱', esc(e.vendor_name)) : ''}${e.cost_unit && cost && cost.own ? kv('費用歸屬單位', esc(unitName(e.cost_unit))) : ''}${kv('說明', esc(e.desc))}${p && p.count() ? kv(isU ? '單據照片' : '收據照片', `${p.count()} 張`) : ''}</dl>
      ${e.status === 'unsure' && !e.sending ? '<p class="field-hint">內容不能改：重送時會先問系統上次有沒有收到，收到了不會多一張。</p>' : ''}${e.status === 'conflict' && !sending ? conflictActions(e) : ''}</section>`;
    }
    const k = e.client_id;
    const { saved, st } = advCatState_({ category: e.category, category_note: e.category_note });
    const opt = (val, label) => `<option value="${esc(val)}"${st.sel === val ? ' selected' : ''}>${esc(label)}</option>`;
    const cats = Object.keys(CATEGORY).map((c) => opt(c, CATEGORY[c])).concat(saved.map((n) => opt(CAT_SAVED + n, n)), [opt(CAT_NEW, '＋ 新增自訂類別')]).join('');
    return `${open}
      <div class="apv-row3">
        <div class="field">${lab(`e-amt-${k}`, '金額（元）')}<input class="input" id="e-amt-${esc(k)}" data-bf="amount" type="number" inputmode="numeric" step="1" min="1"${REQ} value="${esc(e.amount)}"></div>
        <div class="field">${lab(`e-date-${k}`, '支出日')}<input class="input" id="e-date-${esc(k)}" data-bf="spend_date" type="date"${REQ} value="${esc(e.spend_date)}"></div>
        <div class="field">${lab(`e-cat-${k}`, '類別')}<select class="input" id="e-cat-${esc(k)}" data-bf="category"${REQ}>${cats}</select></div>
      </div>
      <div class="field" data-bf-role="cat-new"${st.sel === CAT_NEW ? '' : ' hidden'}>${lab(`e-note-${k}`, `自訂類別名稱（最多 ${CAT_NOTE_MAX} 字）`)}<input class="input" id="e-note-${esc(k)}" data-bf="category_note" autocomplete="off" value="${esc(st.note)}"></div>
      ${costShown() ? costFieldHtml(e.cost_unit, `e-cost-${esc(k)}`, 'data-bf="cost_unit"') : ''}
      <div class="field">${lab(`e-desc-${k}`, '說明')}<textarea class="input" id="e-desc-${esc(k)}" data-bf="desc" rows="2" maxlength="200"${REQ}>${esc(e.desc)}</textarea></div>
      <div class="field">${grp('收據照片')}${e.prev_id ? photoAgainHtml(e.prev_id, !!(pickers.get(k) && pickers.get(k).count())) : ''}<div data-role="entry-photo"></div></div></section>`;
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
      const cu = g('cost_unit');
      if (cu !== undefined) e.cost_unit = cost && cost.own && cu === cost.own.unit ? '' : cu;
    });
  }
  /** 請同仁比對原單時要看哪些欄位：只寫這張單畫面上有的 */
  function compareFields() {
    if (type === 'unitpay') return '金額、廠商、付款日與說明';
    if (type === 'travel') return '出差期間、事由、明細與金額';
    const v = collect();
    const who = v.subject === undefined ? '' : '對象、';
    if (v.kind === 'raise') return `種類、${who}生效日、原本的單位職稱薪資、新薪資與原因`;
    if (v.kind === 'transfer') return `種類、${who}生效日、原本與新的單位職稱、原因`;
    return `種類、${who}最後上班日、原本的單位職稱與原因`;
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
      hint = isMaybe(e)
        ? `請先按「去看原單」比對${compareFields()}；原單就是這一筆就不用再送（回來按「放棄這筆」清掉），確定不是才另送一張（另送要重新附單據，兩張都會付款）。`
        : '原單收到的是之前送的內容，上面這份沒有送出。原單還有效的話，另送一張兩張都會付款。另送一張要重新附單據。';
      buttons = btn('see-entry', 'primary', '去看原單') + btn('renew-entry', 'secondary', '這是另一筆，另送一張') + drop;
    }
    return `<p class="field-hint">${hint}</p>
      <div class="btn-row" data-role="conflict-actions">${buttons}</div>`;
  }
  function sendLabel() {
    const left = pendingOf(batch).length;
    if (!left) return openOf(batch).length ? (batch.some(isMaybe) ? '請先比對原單' : '請先處理沒送出的那筆') : '到我的單';
    if (batch.length === 1) return batch[0].status === 'new' ? '送出' : '重送';
    return batch.some((e) => e.status !== 'new') ? `重送沒成功的 ${left} 筆` : `送出 ${left} 筆`;
  }
  function renderBatch() {
    const root = formEl();
    if (!root || !batch) return;
    root.innerHTML = `<p class="apv-intro">${type === 'unitpay' ? '請公司直接付錢給廠商。簽完後財務部依廠商帳戶匯款。' : '你先墊了錢，請公司還給你。下個月 10 號會將代墊款項撥款到個人帳戶。每一筆拆成一張單，各自簽核。'}</p>
      <div class="stack" data-role="entries">${batch.map(entryHtml).join('')}</div>
      ${canAddEntry() && batch.length < MAX_ENTRIES && !sending && pendingOf(batch).length ? addBtnHtml() : ''}`;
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
      const first = newEntry(clientId, { ...v, cost_unit: otherUnit(v.cost_unit) });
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
    if (batch.length >= MAX_ENTRIES) return;
    const e = newEntry(newClientId(), { spend_date: today() });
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
    clearUnsure(store(), userId, type, cid);
    renewEntry(e, newClientId());
    const p = pickers.get(cid);
    if (p) { p.destroy(); pickers.delete(cid); }   // 原照片已綁在原單，不能沿用
    afterResolve();
  }
  async function dropConflict(cid) {
    if (sending || !batch) return;
    const my = batch;
    const e = my.find((x) => x.client_id === cid && x.status === 'conflict');
    if (!e || !(await ctx.ui.confirm(`放棄這筆？${isMaybe(e) ? '畫面上這份不會再送' : '這份內容不會送出'}${e.id ? `，原單 ${e.id} 不受影響` : ''}。${isMaybe(e) ? '原單內容跟這份一樣才放棄；不一樣請按取消，改按「另送一張」。' : ''}`))) return;
    const i = my.indexOf(e);
    if (!alive || batch !== my || i === -1) return;
    syncBatch();
    clearUnsure(store(), userId, type, cid);
    my.splice(i, 1);
    const p = pickers.get(cid);
    if (p) { p.destroy(); pickers.delete(cid); }
    if (!my.length) { clearDraft(store(), userId, type); showType(type); return; }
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
    if (type === 'advance') { pendingCost = v.cost_unit || ''; applyCost(); }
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
    screen++;
    clientId = newClientId();
    // 上一次沒問到結果的那一筆：沿用它的 client_id（後端收過就回原單，沒收過照常建單）
    // 單位請款鎖住的那一筆還在草稿裡：它的記號不看時間，不然放超過一天再重送會分不出內容改過沒
    const kept = type === 'unitpay' && !resub ? (fromDraft(loadDraft(store(), userId, type)) || [])[0] : null;
    const mark = resub ? null : loadUnsure(store(), userId, type, kept && kept.status === 'unsure' ? kept.client_id : undefined);
    if (mark) clientId = mark.cid;
    carriedId = mark ? mark.cid : '';
    batch = null;
    held = null;
    pendingCost = '';
    singleUnsure = false;
    singlePrevId = '';
    resetRoute();
    draw();
    let v = {};
    const note = el.querySelector('[data-role="draft-note"]');
    if (!resub && DRAFT_TYPES.indexOf(type) !== -1) {
      const d = loadDraft(store(), userId, type);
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
    if (mark && !batch) {   // got 有值＝已經確認上次那筆收到了（照片提醒過），不能再說不確定
      const why = mark.got === undefined ? '上次有一筆送出後不確定有沒有成功，送出前請先到「我的單」確認。' : `上次那筆已收到${mark.got ? `（單號 ${esc(mark.got)}）` : ''}。要送的是另一筆，請先按`;
      note.insertAdjacentHTML('beforeend', `<span data-role="unsure-note"> ${why}<button type="button" class="apv-link" data-act="forget-unsure">${FORGET_LABEL}</button></span>`);
    }
    renderForm(v, false);
  }
  const dropUnsureNote = () => { const x = el.querySelector('[data-role="unsure-note"]'); if (x) x.remove(); };

  // ── 結果不明的記號 ──────────────────────────────────
  /** 這次的內容、照片跟原單的一不一樣：'same'｜'diff'｜'unsure'（seenPrint） */
  const SAME = { content: 'same', photos: 'same' };
  /**
   * 送出前記下「這個 client_id 在等結果」。回 {marked: 之前就在等, judge}。
   * files＝這次帶的照片檔號（不含簽名）；沒帶（重新整理後再問）用 sentFiles（那次送的檔號），舊版記號不知道當時附什麼就不比。
   * judge：後端回原單（這次送的沒有被收下）時呼叫。只撤掉自己這一次記的指紋，再拿「其他次送過的」跟這次比
   * ——回應回來的當下才比：離開畫面再回來、開兩個分頁時，同一筆可能有另一個請求也在路上。
   */
  function markSending(t, cid, print, files, sentFiles) {
    let m = loadUnsure(store(), userId, t, cid);
    const stored = m && m.cid === cid;
    const k = Object.assign({}, stored ? m.k : {});
    const keyOf = (id) => attachKey(id) || k[id] || `id:${id}`;   // 認不出是哪一張＝用檔號（當作換過）
    (files.length ? files : sentFiles || []).forEach((id) => { if (keyOf(id) !== `id:${id}`) k[id] = keyOf(id); });
    const again = sentCids.has(cid);
    sentCids.add(cid);
    if (!stored) {
      if (!again) {
        saveUnsure(store(), userId, t, cid, print, filePrint(files, keyOf), k);
        return { marked: false, judge: () => SAME };
      }
      // 這個畫面送過、記號卻不見了（別的分頁蓋掉或清掉）：不知道原單是哪一次的，之後一律請他比對
      m = { fp: '*', att: '*' };
    }
    const known = m.att !== undefined;   // 舊版記號沒有照片指紋
    const att = filePrint(files.length ? files : known ? sentFiles : [], keyOf);
    saveUnsure(store(), userId, t, cid, addPrint(m.fp, print), known ? addPrint(m.att, att) : att ? `*|${att}` : undefined, k, m.got);
    function judge() {
      const now = loadUnsure(store(), userId, t, cid);
      const fp = now && now.cid === cid ? dropPrint(now.fp, print) : null;
      if (fp === null) return { content: 'unsure', photos: att ? 'unsure' : 'same' };   // 記號被別處清掉了：不知道原單是哪一次的
      const rest = now.att !== undefined && (known || att) ? dropPrint(now.att, att) : null;
      saveUnsure(store(), userId, t, cid, fp, rest === null ? now.att : rest, now.k, now.got);
      // 這次沒帶照片不等於相同：以前哪一次帶過，原單就可能掛著那些照片。從沒帶過才不用比
      const hadPhotos = rest !== null && rest.split('|').some((x) => x && x !== '*');
      const photos = att || hadPhotos ? seenPrint(rest === null ? '*' : rest, att) : 'same';
      // 人事單的照片只有紙本簽名照，全部沒帶＝改成線上簽
      return { content: seenPrint(fp, print), photos: photos === 'diff' && !att ? (t === 'personnel' ? 'removedSign' : 'removed') : photos };
    }
    return { marked: true, judge };
  }
  /** 後端回了原單而且他看得到：記號上寫下單號，送單頁改說「已收到」 */
  function noteReceived(t, cid, id) {
    const m = loadUnsure(store(), userId, t, cid);
    if (m && m.cid === cid) saveUnsure(store(), userId, t, cid, m.fp, m.att, m.k, id || '');
  }
  /** 這一筆有了確定結果：記號清掉，這個畫面也不用再記得送過它 */
  function forgetMark(t, cid) {
    sentCids.delete(cid);
    clearUnsure(store(), userId, t, cid);
  }
  /** 使用者看得到結果時才呼叫：確定送出、確定沒收到才清記號；衝突、不確定留著 */
  function settleMark(t, cid, r, marked) {
    const k = classify(r, marked);
    if (k === 'sent' || k === 'failed' || (!marked && (k === 'auth' || k === 'dryrun' || NEVER_SENT.indexOf(r && r.error) !== -1))) forgetMark(t, cid);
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
      if (isU ? !v.pay_date : !v.spend_date) return warn(isU ? '請選希望付款日' : '請選支出日');
      if (!checkExpenseAmount(v.amount)) return warn('金額要是 1 以上的整數元');
      if (isU && !(v.vendor_name || '').trim()) return warn('請填廠商名稱');
      if (!v.desc.trim()) return warn('請填說明');
      if (!files.length) return warn(isU ? '單位請款至少要附一張單據照片' : '個人代墊至少要附一張收據照片');
      let cat = { category: v.category };
      if (!isU) { cat = resolveAdvCat(v.category, v.category_note); if (cat.error) return warn(cat.error); }   // 自訂類別：category 送 other、名稱放 category_note；自訂內部值不會送到後端
      else if (!Object.prototype.hasOwnProperty.call(CATEGORY, v.category)) return warn('請選類別');
      const b = { ...cat, amount: toNum(v.amount), desc: v.desc.trim() };
      if (isU) { b.pay_date = v.pay_date; b.vendor_name = v.vendor_name.trim().replace(/\s+/g, ' '); } else b.spend_date = v.spend_date;
      if (!isU) {
        const cu = costForPayload(v);
        if (cu.error) return warn(cu.error);
        if (cu.value !== undefined) b.cost_unit = cu.value;
      }
      return { amount: b.amount, payload: { body: b, files }, previewExtra: { amount: b.amount } };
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
      box.innerHTML = `<p class="apv-route-note" data-role="route-note">${type === 'unitpay' ? '按送出後會列出誰要簽。' : '每一筆拆成一張單，各自依金額簽核；按送出後會逐筆列出誰要簽。'}</p>`;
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
    for (let i = 0; i < batch.length; i++) {
      const e = batch[i];
      if (e.status === 'sent' || e.status === 'warn' || e.status === 'conflict') continue;
      const p = pickers.get(e.client_id);
      const bad = (m) => ({ error: batch.length === 1 ? m : `第 ${i + 1} 筆：${m}`, cid: e.client_id });
      if (p && p.busy()) return bad('照片還在上傳，請稍等');
      if (e.cost_unit && !(cost && cost.state === 'ok')) return bad(costWaitText());
      if (isEditable(e) && costShown() && isStaleCost(e.cost_unit)) return bad('費用歸屬單位目前不在你負責的範圍，請重選');
      const files = p ? p.ids() : [];
      const r = entryBody(e, { type, fileCount: files.length, withCost: costShown(), own: costShown() ? cost.own.unit : '' });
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
    for (const it of items) {
      const amount = it.body.amount;
      let pv = cache.get(amount);
      if (!pv) { pv = await previewRoute({ amount }); cache.set(amount, pv); }
      if (!alive) return {};
      if (!pv || !pv.ok || !pv.data) return { error: errText(pv) };
      const who = ((pv.data.steps) || []).map((s) => stepView(s, pv.data)).filter((s) => s.cls !== 'is-skip').map((s) => `${s.title}${s.note ? `（${s.note}）` : ''}`);
      const unit = costShown() ? unitName(it.body.cost_unit) : '';
      lines.push(`<li data-role="confirm-entry"><b>${batch && batch.length === 1 ? '' : `第 ${it.no} 筆｜`}${unit ? `${esc(unit)}｜` : ''}NT$ ${esc(money(amount))}</b><br>簽核：${esc(who.concat(['財務部匯款']).join(' → '))}${it.e.status === 'unsure' ? '<br><span class="field-hint">上次不確定有沒有送出，這次先確認有沒有收到。</span>' : ''}</li>`);
    }
    const off = !costShown() && items.some((it) => it.e.cost_unit && it.e.status !== 'unsure') ? '<p data-role="confirm-off">目前不能替別的單位代墊，這幾張都算在你自己的單位。</p>' : '';
    const split = batch && batch.length === 1 ? '' : `<p data-role="confirm-split">會拆成 ${items.length} 張單，各自簽核。</p>`;
    return { html: `${split}${off}<ul class="apv-confirm-list">${lines.join('')}</ul>` };
  }
  async function previewBatch() {
    if (sending) return;
    const plan = planBatch();
    if (plan.error) { showPlanError(plan); return; }
    const r = await batchRouteHtml(plan.items);
    if (!alive || (!r.html && !r.error)) return;
    if (r.error) { ctx.ui.toast(r.error, 'danger'); return; }
    await ctx.ui.dialog({ title: '簽核路線', body: domOf(r.html), actions: [{ label: '知道了', value: null, variant: 'primary' }] });
  }
  /** 狀態一變就存草稿、重畫；畫面已經離開（或換了單種）就只改草稿裡那一筆 */
  function onEntryChange(my, e, myType, keepMark) {   // keepMark：照片要請他看，記號留著（見 onSend 的 photoKind）
    const settled = () => !keepMark && !e.sending && (e.status === 'sent' || e.status === 'warn' || e.status === 'failed');
    if (alive && batch === my && type === myType) {
      if (openOf(my).length) saveDraft(store(), userId, myType, draftOf(my));
      else clearDraft(store(), userId, myType);
      renderBatch();
      const btn = el.querySelector('[data-role="send-btn"]');
      if (btn && sending) btn.textContent = my.length === 1 ? '送出中…' : `送出中 ${my.filter((x) => x.status === 'sent' || x.status === 'warn').length}／${my.length}…`;
      if (settled()) forgetMark(myType, e.client_id);
    } else if (patchStored(myType, e) && settled()) forgetMark(myType, e.client_id);
    if ((e.status === 'sent' || e.status === 'warn') && e.category === CAT_NEW) rememberAdvCat(store(), userId, resolveAdvCat(e.category, e.category_note).category_note);
  }
  /** 畫面已經不是送出當時那一張：只改草稿裡那一筆。回「草稿裡原本有沒有這一筆」（登出清過草稿就沒有，記號要留著） */
  function patchStored(t, e) {
    const d = loadDraft(store(), userId, t);
    const had = (fromDraft(d) || []).some((x) => x.client_id === e.client_id);
    const next = patchDraft(d, e);
    if (next) saveDraft(store(), userId, t, next);
    else clearDraft(store(), userId, t);
    return had;
  }
  async function sendBatch() {
    const msg = el.querySelector('[data-role="send-msg"]');
    msg.textContent = '';
    if (!pendingOf(batch).length) {
      if (openOf(batch).length) { msg.textContent = batch.some(isMaybe) ? MAYBE_BAR : '有一筆沒送出，請在上面選「以新內容另送一張」或「放棄這筆」'; return; }
      ctx.nav('mine', {});
      return;
    }
    const plan = planBatch();
    if (plan.error) { showPlanError(plan); return; }
    const my = batch;
    const myType = type;
    beginSending();
    let stop = '';
    let photoNote = null;  // 單位請款：原單收到了，但照片要請他看 {id, kind}
    let maybeId = '';      // 單位請款：分不出原單收到哪一次的內容
    try {
      const r = await batchRouteHtml(plan.items);
      if (!alive || batch !== my) return;
      if (r.error) { msg.textContent = r.error; ctx.ui.toast(r.error, 'danger'); return; }
      const go = await ctx.ui.dialog({ title: my.length === 1 ? `確認送出${TYPE_LABEL[myType]}？` : `確認送出 ${plan.items.length} 筆${TYPE_LABEL[myType]}？`, body: domOf(r.html),
        actions: [{ label: '再檢查', value: null, variant: 'secondary' }, { label: '確定送出', value: 'ok', variant: 'primary' }] });
      if (go !== 'ok' || !alive || batch !== my) return;
      clearTimeout(saveTimer);
      dirty = false;
      const by = new Map(plan.items.map((it) => [it.e, it]));
      const btn = el.querySelector('[data-role="send-btn"]');
      btn.disabled = true;
      stop = (await runBatch(my, {
        send: async (e) => {
          const { body, files } = by.get(e);
          const mark = markSending(myType, e.client_id, contentPrint(body), files, e.sent_files);
          const payload = payloadOf(e, body, files, myType);
          if (myType === 'advance') return ctx.api.call('approvals', 'apvSubmit', payload);   // 個人代墊後端一定比對內容
          const res = await ctx.api.call('approvals', 'apvSubmit', mark.marked ? { ...payload, retry: true } : payload);
          photoNote = null;
          maybeId = '';
          if (!uncompared(res)) return res;
          const seen = mark.judge();
          if (GONE_STATUS.indexOf(res.data.status) !== -1) return res;
          if (seen.content !== 'same') {
            if (seen.content === 'unsure') maybeId = res.data.id;
            return asDup(res);
          }
          if (seen.photos === 'same') return res;
          if (!alive) return { ok: false, error: '網路連線失敗' };   // 他看不到提醒：留成「不確定」，下次重送再講
          photoNote = { id: res.data.id, kind: seen.photos };
          noteReceived(myType, e.client_id, res.data.id);
          return res;
        },
        chosenOf: (e) => otherUnit(by.get(e).body.cost_unit),
        echoOf: (code) => (cost && cost.own && code === cost.own.unit ? '' : code),
        filesOf: (e) => by.get(e).files,
        onChange: (e) => {
          if (maybeId && e.status === 'conflict' && e.id === maybeId) e.msg = maybeText(e.id);   // 要在存草稿之前
          onEntryChange(my, e, myType, !!photoNote);
        },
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
    if (photoNote && alive) {   // 不能只顯示「已送出」（草稿、記號在 onEntryChange 已收掉）
      await warnPhotos(photoNote.id, photoNote.kind);
      if (alive && batch === my) ctx.nav('mine', {});
      return;
    }
    if (!alive || batch !== my) return;
    if (stop === 'dryrun') { my.forEach((e) => { if (e.status === 'new') clearUnsure(store(), userId, myType, e.client_id); }); ctx.ui.toast('試跑模式，未真的送出', 'info'); return; }
    const left = pendingOf(my).length;
    const warns = my.filter((e) => e.status === 'warn');
    const clashes = my.filter((e) => e.status === 'conflict').length;
    const gones = my.filter((e) => e.status === 'conflict' && GONE_STATUS.indexOf(e.was) !== -1);
    if (!left && !warns.length && !clashes) {
      clearDraft(store(), userId, myType);
      ctx.ui.toast(`已送出 ${my.length} 張單`, 'ok');
      ctx.nav('mine', {});
      return;
    }
    const text = warns.length && stop === 'warn' ? warns[warns.length - 1].msg
      : my.some(isMaybe) ? MAYBE_BAR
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
  async function warnPhotos(id, kind, kept) {
    const note = PHOTO_NOTE[kind];
    await ctx.ui.dialog({ title: note.title, body: domOf(`<p class="apv-warn-red" data-role="photo-warn" style="color:var(--danger);font-weight:var(--fw-bold)">${esc(note.text(id, kept))}</p>`),
      actions: [{ label: '知道了', value: null, variant: 'primary' }] });
  }
  /**
   * 單筆沒送出時的對話框。status：原單狀態（撤回／作廢＝沒有單在跑）；個人代墊的衝突後端不帶，維持原本的兩個選項。
   * 單位請款可另送但不當主按鈕（原單會付款）；人事異動、差旅只能去看原單。
   * carried：client_id 是從記號帶出來的＝收到的是上一次那筆，手上填的可能是另一筆 → 三種單都給「另送一張」，不叫他撤回原單。
   */
  function conflictDialog(id, status, carried, maybe) {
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
    if (maybe) {   // 分不出原單收到哪一次：不說「沒有送出」
      const other = carried || type === 'unitpay';
      const how = !other ? `原單就是這一筆就不用再送；內容不對的話：${FIX_HOW}`
        : type === 'unitpay' ? '原單就是這一筆就不用再送，確定不是才另送一張（另送要重新附單據，兩張都會付款）。'
          : `原單就是這一筆就不用再送，確定不是才另送一張（${AGAIN_HINT[type] || ''}）。`;
      return { title: '請先比對原單',
        body: domOf(`<p data-role="dup-warn">${esc(maybeText(id))}</p><p>請先按「去看原單」比對${compareFields()}；${how}</p>${lose}`),
        actions: other ? [stay, another, see] : [stay, see] };
    }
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
  async function singleConflict(id, status, maybe) {
    const msg = el.querySelector('[data-role="send-msg"]');
    msg.textContent = GONE_STATUS.indexOf(status) !== -1 ? goneText(id, status) : maybe ? `${maybeText(id)}請到那張單比對。` : conflictText(id);
    const pick = await ctx.ui.dialog(conflictDialog(id, status, carriedId === clientId, maybe));
    if (!alive) return;
    if (pick === 'see') {   // 他已經知道原單在哪：下一次是新的一筆。個人代墊、單位請款的草稿留著那一筆
      clearUnsure(store(), userId, type, clientId);
      ctx.nav('mine', {});
      return;
    }
    if (pick !== 'new' && pick !== 'drop') return;
    clearUnsure(store(), userId, type, clientId);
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
    clearDraft(store(), userId, type);
    ctx.nav('mine', {});
  }

  async function onSend() {
    if (sending) {   // 切走又回來再按：要講，不能沒反應
      if (screen !== sendingScreen) {
        el.querySelector('[data-role="send-msg"]').textContent = WAIT_TEXT;
        ctx.ui.toast(WAIT_TEXT, 'warn');
      }
      return;
    }
    if (batch) { sendBatch(); return; }
    const msg = el.querySelector('[data-role="send-msg"]');
    msg.textContent = '';
    const b = build();
    if (b.error) { msg.textContent = b.error; ctx.ui.toast(b.error, 'warn'); return; }
    const sentType = type, sentId = clientId, sentScreen = screen;
    const keep = !resub && KEEP_TYPES.indexOf(type) !== -1;
    const sentForm = keep ? collect() : null;   // 跟 payload 同一刻的欄位（試算路線時畫面還能改）
    beginSending();
    try {
      const pv = b.route ? { ok: true, data: b.route } : await previewRoute(b.previewExtra);   // 差旅單的路線跟著試算一起回來
      if (!alive) return;
      if (!pv || !pv.ok) { msg.textContent = errText(pv); ctx.ui.toast(errText(pv), 'danger'); return; }
      const amountLine = b.amount !== undefined ? `<p>金額 NT$ ${esc(money(b.amount))}</p>` : '';
      const other = type === 'advance' ? otherUnit(b.payload.body.cost_unit) : '';
      const costLine = other ? `<p data-role="confirm-cost">費用歸屬單位：${esc(unitName(other))}</p>` : '';
      const go = await ctx.ui.dialog({ title: `確認送出${TYPE_LABEL[type]}？`, body: domOf(`${amountLine}${costLine}${routeText(pv.data)}`),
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
      const mark = resub ? { marked: false, judge: () => SAME } : markSending(sentType, sentId, contentPrint(body, b.payload.subject), b.payload.files);
      let sent = null;
      if (keep) {   // 送出前就記下 client_id 與快照：等回應時頁面被關掉、切走，回來仍是「不確定」
        sent = pendingEntry(sentType, sentId, sentForm, files, singlePrevId);
        if (!wasUnsure || !held) held = sent;   // 之前就不確定的：問到結果前留著原本那份
        clearTimeout(saveTimer);
        dirty = false;
        saveDraft(store(), userId, sentType, draftOf([held]));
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
      const waiting = alive && el.querySelector('[data-role="send-msg"]');
      if (waiting && waiting.textContent === WAIT_TEXT) waiting.textContent = '';
      const data = (r && r.data) || {};
      const saved = !resub && r && r.ok && !r.dryrun;
      const gone = saved && GONE_STATUS.indexOf(data.status) !== -1;
      // 後端說「這張上次就收到了」：原單是以前某一次送的。內容或照片跟這次不一定一樣；後端比過且相同（compared）就以後端為準；個人代墊一定比過
      const seen = !resub && uncompared(r) ? mark.judge() : SAME;
      const unchecked = !resub && !gone && sentType !== 'advance' && uncompared(r);
      const stale = unchecked && seen.content !== 'same';
      const maybe = stale && seen.content === 'unsure';
      const photoKind = unchecked && !stale && seen.photos !== 'same' ? seen.photos : '';
      if (photoKind && alive) noteReceived(sentType, sentId, data.id);   // 要在任何一條收尾重畫送單頁之前
      // sending 要先放掉：切走再切回的鎖住畫面在收尾時重畫，衝突的按鈕只在沒有送出中時出現
      if (keep && !(alive && type === sentType && clientId === sentId && !batch)) {
        sending = false;
        if (alive || !photoKind) settleAway(sentType, sent, stale ? asDup(r, maybe) : r, wasUnsure, mark.marked, photoKind);   // 離開了看不到照片提醒：留著下次再講
        return;
      }
      if (!alive) return;   // 他沒看到結果：記號留著，下次用同一個 client_id 問
      if (!keep && !resub && screen !== sentScreen) {
        const changed = editedSinceLeft && !(type === sentType && clientId === sentId && sameAsSent(body, b.payload.subject, b.payload.files));
        sending = false;
        settleElsewhere(sentType, sentId, r, mark.marked, gone || stale, photoKind, maybe, changed);
        return;
      }
      if (gone || stale || (!resub && r && !r.ok && r.error === DUP_CODE)) {
        const id = data.id || '';
        if (keep) { held = Object.assign(sent, { status: 'conflict', id, msg: gone ? goneText(id, data.status) : maybe ? maybeText(id) : conflictText(id) }, data.status ? { was: data.status } : {}); writeDraft(); }
        await singleConflict(id, data.status, maybe);
        return;
      }
      // 照片沒送出（或分不出）時記號留著：同一份再填一次要回去問原單，不能默默開出第二張（要開新的按「我查過了」）
      if (!resub && !photoKind) settleMark(sentType, sentId, r, mark.marked);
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
      clearDraft(store(), userId, sentType);
      if (type === 'advance' && body.category_note) rememberAdvCat(store(), userId, body.category_note);   // 下次直接列在下拉；寫不進去也不影響送單
      clientId = photoKind ? sentId : newClientId();
      singleUnsure = false;
      singlePrevId = '';
      dropUnsureNote();
      const echo = (r.data && r.data.cost_unit) || '';
      if (type === 'advance' && 'cost_unit' in body && echo !== other) {   // 含「改回自己、回應卻記別家」
        await warnNoCost((r.data && r.data.id) || (resub && resub.id), echo);
        if (!alive) return;
      } else if (photoKind) {   // 不能當成一般成功悄悄帶過
        await warnPhotos(data.id || '', photoKind);
        if (!alive) return;
      } else ctx.ui.toast(`已送出${r.data && r.data.id ? `，單號 ${r.data.id}` : ''}${data.existing && sentType !== 'advance' ? '（上次就收到了，沒有多開一張）' : ''}`, 'ok');   // 個人代墊提示照舊
      ctx.nav('mine', {});
    } finally { sending = false; }
  }
  /** 現在畫面上這份跟剛送出的那份是不是一樣（欄位與照片）；組不出來＝不一樣 */
  function sameAsSent(body, subject, files) {
    const now = build();
    const keyOf = (id) => attachKey(id) || `id:${id}`;
    return !now.error && contentPrint(now.payload.body, now.payload.subject) === contentPrint(body, subject)
      && filePrint(now.payload.files, keyOf) === filePrint(files, keyOf);
  }
  /** 差旅、人事異動的回應回來時畫面已經換過：只收尾、出聲，不動現在畫面上的內容 */
  function settleElsewhere(t, cid, r, marked, unsent, photoKind, maybe, changed) {
    const data = (r && r.data) || {};
    const onScreen = () => type === t && clientId === cid;
    const say = (text) => { if (onScreen()) el.querySelector('[data-role="send-msg"]').textContent = text; };
    if (r && r.ok && !unsent) {
      if (r.dryrun) { settleMark(t, cid, r, marked); ctx.ui.toast('試跑模式，未真的送出', 'info'); return; }
      if (changed) {   // 切回來改過：畫面、草稿都不動；記號留著，下次按送出會問後端、跟這次送的比
        if (photoKind) warnPhotos(data.id || '', photoKind, true);
        if (onScreen()) dropUnsureNote();
        say(editedText(data.id));
        ctx.ui.toast(editedText(data.id), 'warn');
        return;
      }
      if (!photoKind) settleMark(t, cid, r, marked);
      clearDraft(store(), userId, t);
      if (photoKind) warnPhotos(data.id || '', photoKind);
      else ctx.ui.toast(`已送出${data.id ? `，單號 ${data.id}` : ''}`, 'ok');
      if (onScreen()) showType(t);   // 切走又切回、畫面還掛著那個 client_id：重新帶入（同 settleAway）
      return;
    }
    if (r && !r.ok) settleMark(t, cid, r, marked);
    const text = unsent && GONE_STATUS.indexOf(data.status) !== -1 ? goneText(data.id || '', data.status) : maybe ? maybeToast(data.id || '') : unsent || (r && r.error === DUP_CODE) ? conflictText(data.id || '') : errText(r);
    if (changed) say(text);
    ctx.ui.toast(text, 'danger');
  }
  /** 單張的回應回來時，畫面已經離開或換了單種：只照結果改那一單種的草稿；正停在那一單種就重新帶入 */
  function settleAway(t, sent, r, wasUnsure, marked, photoKind) {
    const list = fromDraft(loadDraft(store(), userId, t));
    if (!list || !list.some((x) => x.client_id === sent.client_id)) return;   // 已經放棄、另有結果、或登出清掉了草稿（記號留著）
    const was = (r && r.data && r.data.status) || '';
    const gone = !!(r && r.ok && !r.dryrun) && GONE_STATUS.indexOf(was) !== -1;
    const kind = gone ? 'conflict' : r && r.ok ? (r.dryrun ? 'failed' : 'sent') : classify(r, wasUnsure);
    if (!gone && !photoKind) settleMark(t, sent.client_id, r, marked);
    if (kind === 'unsure' || (kind === 'auth' && wasUnsure)) return;   // 草稿本來就是「不確定」
    const id = (r && r.data && r.data.id) || '';
    const status = kind === 'auth' ? 'failed' : kind;
    if (status === 'conflict' && was) sent.was = was;
    const clash = r && r.data && r.data.maybe ? maybeText(id) : conflictText(id);
    patchStored(t, Object.assign(sent, { status, id, msg: gone ? goneText(id, was) : status === 'conflict' ? clash : status === 'failed' ? errText(r) : '' }));
    if (status === 'sent' && t === 'advance' && sent.category === CAT_NEW) rememberAdvCat(store(), userId, resolveAdvCat(sent.category, sent.category_note).category_note);
    if (!alive) return;
    if (status === 'sent' && photoKind) warnPhotos(id, photoKind);
    else if (status === 'sent') ctx.ui.toast(`已送出${id ? `，單號 ${id}` : ''}`, 'ok');
    else ctx.ui.toast(isMaybe(sent) ? maybeToast(id) : sent.msg || errText(r), 'danger');
    if (type === t) showType(t);
  }

  // ── 事件 ────────────────────────────────────────────
  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const tb = t.closest('[data-type]');
    if (tb && sending && batch) { ctx.ui.toast('送出中，請稍等', 'warn'); return; }
    if (tb && !resub) {
      if (tb.getAttribute('data-type') !== type) { showType(tb.getAttribute('data-type')); if (type === 'advance') loadCost(); }
      return;
    }
    const b = t.closest('[data-act]');
    if (t.closest('[data-remove]') || (b && ['send', 'preview', 'clear-draft', 'forget-unsure'].indexOf(b.getAttribute('data-act')) === -1)) noteEdit();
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
    else if (a === 'forget-unsure') { if (!sending) { clearUnsure(store(), userId, type); clientId = newClientId(); dropUnsureNote(); } }
    else if (a === 'clear-draft') onClearDraft();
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
    const unsure = batch ? batch.filter((x) => x.status === 'unsure').length : singleUnsure || loadUnsure(store(), userId, type) ? 1 : 0;
    if (unsure) {
      const head = !batch || batch.length === 1 ? '這一筆' : `有 ${unsure} 筆`;
      if (!(await ctx.ui.confirm(`${head}不確定有沒有送出。清除前請先到「我的單」確認，免得重複送。確定清除？`))) return;
      if (!alive) return;
    }
    clearTimeout(saveTimer);
    dirty = false;
    clearDraft(store(), userId, type);
    clearUnsure(store(), userId, type);
    const btn = el.querySelector('[data-role="send-btn"]');
    if (btn) btn.textContent = '送出';
    showType(type);
    ctx.ui.toast('草稿已清除', 'ok');
  }
  function onInput(e) {
    const t = e.target;
    if (t && t.type === 'file') return;   // 選照片不是改欄位
    noteEdit();
    const bf = t && t.getAttribute ? t.getAttribute('data-bf') : null;
    if (bf) {   // 多張：欄位只影響那一筆
      const row = t.closest('[data-role="adv-entry"]');
      if (bf === 'category') { const nw = row && row.querySelector('[data-bf-role="cat-new"]'); if (nw) nw.hidden = t.value !== CAT_NEW; }
      if (bf === 'cost_unit') syncCostHint(t);
      clearPlanError(row);
      scheduleSave();
      return;
    }
    if (t && t.getAttribute && t.getAttribute('data-field') === 'cost_unit') syncCostHint(t);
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
    noteEdit();   // 含選照片檔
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
    if (type === 'advance') priorCost = f.cost_unit || null;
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
    if (type === 'advance') loadCost();
  }
  start();

  return () => {
    alive = false;
    clearTimeout(saveTimer);
    clearTimeout(routeTimer);
    routeSeq++;
    if (dirty && !resub && DRAFT_TYPES.indexOf(type) !== -1) writeDraft();   // 離開前把最後幾秒的修改存下來
    el.removeEventListener('click', onClick);
    el.removeEventListener('input', onInput);
    el.removeEventListener('change', onChange);
    teardownWidgets();
  };
}
