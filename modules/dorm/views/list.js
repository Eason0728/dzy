/**
 * modules/dorm/views/list.js — 宿舍合約・合約清單畫面（T3-2）
 *
 * 正本規格：docs/spec.md §4.6（mount(el,ctx) 回傳 unmount）、§4.7（ctx 逐字元形狀）、
 * §4.10（ctx.ui／ctx.fmt 簽章；UI 一律用 platform/css/components.css 既有 class，
 * 不新增色碼、不內嵌樣式）。
 *
 * 來源：/Users/guoeason/mala-dorm-contract/admin.html（283 行，「合約一覽」表格，
 * 唯讀不准改）。欄位與狀態呈現照它現況：編號／姓名／房間床位／租金／本期（含 30 日內
 * 到期提示）／期別／狀態（含終止旗標）／簽署。動作欄只做「終止合約」這一項——
 * 「複製連結」「刪除待簽合約」屬於建單流程、「開點交單」是點交流程，manifest.js 的
 * create／handover 分頁由另一支平行任務實作，本檔不做，避免碰到還沒定義好的介面。
 *
 * 資料一律經 ../api.js 的 listContracts(ctx) 取得（已完成、已驗收，42 項測試，
 * 讀取一律走它，本檔不自己組 payload 呼叫 ctx.api.call('dorm','list',...)）。
 *
 * 「終止合約」是本檔唯一的寫入動作。api.js 明講本身只有三個讀取類 action（rooms／
 * list／contract），沒有 terminate——這是刻意的（api.js 的檔頭：T3-1 任務範圍只做
 * 讀取層），所以這裡比照 modules/users/views/list.js 的 callBackend() 慣例，直接呼叫
 * ctx.api.call('dorm', 'terminate', { contract_id })，不因此去改 api.js（不在允許修改
 * 的檔案清單裡）。後端這個 action 是 toggle（見
 * mala-dorm-contract/apps-script/Renewal.gs 的 markTerminate()：已標記就取消、
 * 沒標記就標記），對照舊版 admin.html 的 toggleTerminate()。
 *
 * 【與舊版行為差異：新增二次確認】
 * 舊版 admin.html 的 toggleTerminate() 完全沒有確認步驟，按下「標記終止／取消終止」
 * 立刻打後端。這是任務指示明講要修正的地方——終止合約（含取消終止標記，兩者都會
 * 改變這份法律文件的狀態）是不可逆／高影響動作，改成先跳 ctx.ui.confirm()，使用者
 * 按「取消」則完全不呼叫後端（見 test/dorm-list.test.mjs 的對應測試）。
 *
 * 【2026-12-22 改外觀（只改畫面）】合約清單照人資三功能原型重畫：搜尋＋在住／已退宿／全部、
 * 四格摘要、表格（住的人／房間床位／月租／租期／剩下／動作）、「開點交單」連結＋「⋯」選單（內含標記終止，
 * 確認視窗與呼叫不變）、「建立合約」改成工具列藍色按鈕（開原本的建單表單，欄位與送出不變）。
 * 後端 action、payload、權限判斷全部沿用；沒有宿舍欄位可分組，所以不做宿舍下拉與分組。
 *
 * 【到期提示】後端每日檢查會把期滿且沒標記終止的合約 term_no 改成「不定期」（月租制，不用重簽），
 * 系統沒有「續約」這個動作。所以不定期的合約只顯示「月租制」、不看 term_end、不算 30 天內到期；
 * 快到期的提示是「不退租就自動轉月租」（已標記終止的是提醒開點交單）。
 *
 * 【權限】終止按鈕只有 ctx.can('dorm.write') 為真才畫出來；只有 dorm.read 的唯讀者
 * （spec §4.2：dorm.read＝看合約清單、dorm.write＝建單、發連結、點交、終止）完全看不到
 * 這顆按鈕，不是畫出來但 disabled——避免「看得到按不動」的困惑，也避免唯讀者被引導去
 * 嘗試一個一定會被後端擋下的動作。
 */
'use strict';

import { listContracts, getRooms } from '../api.js';
import { mountCreate } from './create.js';

// ============================================================
// 小工具：DOM 建構（模組自己一份，做法同 modules/users/views/list.js／audit-stock 各分頁）
// ============================================================

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    }
  }
  if (children) {
    for (const child of children) if (child) node.appendChild(child);
  }
  return node;
}

/** 顯示後端資料一律經 ctx.fmt.esc()（同其餘分頁的 escEl()／textCell() 慣例）。 */
function escEl(ctx, tag, attrs, value) {
  const node = el(tag, attrs);
  node.innerHTML = ctx.fmt.esc(value);
  return node;
}

function findAncestorWithAttr(startEl, attrName) {
  let node = startEl;
  while (node && typeof node.getAttribute === 'function') {
    const v = node.getAttribute(attrName);
    if (v !== null && v !== undefined) return node;
    node = node.parentNode;
  }
  return null;
}

// ============================================================
// 純函式：欄位呈現（同 admin.html 現況）
// ============================================================

/** 狀態→標籤 class。已退宿沒有對應的變體色（admin.html 用灰色中性樣式），
 *  用不帶變體的 .tag（見 platform/css/components.css）維持中性外觀，不新增色碼。 */
function statusTagClass(status) {
  if (status === '在住') return 'tag tag-ok';
  if (status === '待簽') return 'tag tag-warn';
  return 'tag';
}

/** 不定期（月租制）：term_no 以「不定期」開頭（後端每日檢查同一判法）。index.js 共用。 */
export function isIndefinite(termNo) {
  return String(termNo || '').indexOf('不定期') === 0;
}

/** 同仁確認續租狀態（管理端，要 dorm.read／dorm.write）。開關關、舊後端、沒權限、讀不到回 null。index.js 共用。 */
export async function readRenewStatus(ctx) {
  try {
    const r = await ctx.api.call('platform', 'dormRenewStatus', {});
    if (r && r.ok === true && r.data && r.data.enabled === true) return { confirmed: r.data.confirmed || {}, checking: r.data.checking || [], unmatched: r.data.unmatched || [] };
  } catch { /* 讀不到當沒有 */ }
  return null;
}

/** 確認續租生效的時間，沒生效回 ''：已標記終止的不算（終止優先），核對中的不在 confirmed 裡。清單的「已確認續租」與首頁提醒、紅字都用這一套。 */
export function renewConfirmedAt(c, renew) {
  return renew && !c.terminate_flag ? String(renew.confirmed[c.contract_id] || '') : '';
}

/** 期別顯示：'不定期...' 開頭顯示「不定期（月租）」，否則「第 N 期」（同 admin.html）。 */
function termNoLabel(termNo) {
  const s = termNo === undefined || termNo === null ? '' : String(termNo);
  if (!s) return '';
  return isIndefinite(s) ? '不定期（月租）' : '第 ' + s + ' 期';
}

/** 房間／床位顯示：優先用後端算好的 room_bed_display，沒有就自己組（同 admin.html）。 */
function roomBedLabel(c) {
  if (c.room_bed_display) return c.room_bed_display;
  return [c.room, c.bed].filter((v) => v).join(' ');
}

/** 是否「30 日內到期」：狀態在住、不是不定期、term_end 是合法字串、落在今天～30 天後之間（含）。 */
function isDueSoon(c, todayStr, cutoffStr) {
  return !!c && c.status === '在住' && !isIndefinite(c.term_no) &&
    typeof c.term_end === 'string' &&
    c.term_end >= todayStr && c.term_end <= cutoffStr;
}

// ============================================================
// 外觀樣式（只掛 .dl-*；字級一律 calc(Npx * var(--fz))）
// ============================================================

const CSS = `
.dl-wrap [hidden]{display:none !important}
.dl-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px}
.dl-search{flex:1 1 260px;max-width:380px;min-width:0}
.dl-seg{display:inline-flex;background:var(--line);border-radius:10px;padding:3px;gap:2px}
.dl-seg-b{border:0;background:transparent;color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));padding:6px 14px;border-radius:8px;cursor:pointer;min-height:34px}
.dl-seg-b.is-on{background:var(--card);box-shadow:var(--shadow);font-weight:600}
.dl-sp{flex:1 1 auto}
.dl-create-btn{background:var(--brand);color:#fff;border:0;border-radius:10px;font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:9px 18px;cursor:pointer;min-height:40px}
.dl-create-m{display:none}
.dl-sum{display:grid;grid-template-columns:repeat(4,1fr);background:var(--card);border-radius:14px;box-shadow:var(--shadow);margin-bottom:14px}
.dl-cell{padding:14px 18px;border-left:1px solid var(--line);min-width:0}
.dl-cell:first-child{border-left:0}
.dl-k{color:var(--muted);font-size:calc(13px * var(--fz))}
.dl-v{font-size:calc(24px * var(--fz));font-weight:700;margin-top:2px;color:var(--ink)}
.dl-v small{font-size:calc(16px * var(--fz));font-weight:600;margin-left:2px}
.dl-v.is-red{color:var(--danger)}
.dl-sub{color:var(--muted);font-size:calc(12px * var(--fz));margin-top:2px;font-weight:400}
.dl-vac-m{display:none}
.dl-tw{overflow:visible;border:0;background:var(--card);border-radius:14px;box-shadow:var(--shadow);padding:4px 0}
.dl-table{width:100%;min-width:0;border-collapse:collapse}
.dl-table th,.dl-table td{white-space:normal}
.dl-table td.dl-num,.dl-table td.dl-c-act{white-space:nowrap}
.dl-table th{text-align:left;color:var(--muted);font-weight:500;font-size:calc(13px * var(--fz));padding:12px 14px;border-bottom:1px solid var(--line)}
.dl-table td{padding:12px 14px;border-bottom:1px solid var(--line);vertical-align:middle;font-size:calc(14px * var(--fz))}
.dl-table tr:last-child td{border-bottom:0}
.dl-table .dl-num{text-align:right;font-variant-numeric:tabular-nums}
.dl-name{font-weight:600}
.dl-c-act{white-space:nowrap;text-align:right;position:relative}
.dl-link{border:0;background:transparent;color:var(--brand);font:inherit;font-size:calc(14px * var(--fz));cursor:pointer;padding:6px 8px;min-height:34px}
.dl-more{border:0;background:transparent;color:var(--muted);font:inherit;font-size:calc(18px * var(--fz));cursor:pointer;padding:4px 10px;min-height:34px;border-radius:8px}
.dl-more:hover{background:var(--line)}
.dl-menu{position:absolute;right:8px;top:calc(100% - 6px);z-index:30;background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.14);min-width:140px;padding:4px;text-align:left}
.dl-menu.dl-up{top:auto;bottom:calc(100% - 6px)}
.dl-menu-item{display:block;width:100%;text-align:left;border:0;background:transparent;font:inherit;font-size:calc(14px * var(--fz));color:var(--danger);padding:9px 12px;border-radius:8px;cursor:pointer;min-height:38px}
.dl-menu-item:hover{background:var(--line)}
.dl-back{border:0;background:transparent;color:var(--brand);font:inherit;font-size:calc(14px * var(--fz));cursor:pointer;padding:6px 0;margin-bottom:8px;min-height:34px}
.dl-create .card-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.dl-create .card-row{align-items:start}
.dl-create .card-row .field{min-width:0;margin:0}
.dl-create .card-row select{width:100%}
@media (max-width:860px){
  .dl-search{flex:1 1 100%;max-width:none}
  .dl-create-btn.dl-create-d{display:none}
  .dl-create-m{display:block;width:100%;margin-top:14px}
  .dl-sum{grid-template-columns:repeat(3,1fr)}
  .dl-cell{padding:12px 12px}
  .dl-v{font-size:calc(20px * var(--fz))}
  .dl-cell.dl-d-only{display:none}
  .dl-vac-m{display:block}
  .dl-vac-d{display:none}
  .dl-table thead{display:none}
  .dl-table,.dl-table tbody{display:block}
  .dl-table tr{display:grid;grid-template-columns:1fr auto;grid-template-areas:"name left" "room rent" "term term" "act act";gap:2px 10px;padding:12px 14px;border-bottom:1px solid var(--line)}
  .dl-table tr:last-child{border-bottom:0}
  .dl-table td{display:block;border:0;padding:0}
  .dl-c-name{grid-area:name}.dl-c-left{grid-area:left;text-align:right}.dl-c-room{grid-area:room;color:var(--muted)}
  .dl-c-rent{grid-area:rent;text-align:right !important;color:var(--muted)}.dl-c-term{grid-area:term;color:var(--muted);font-size:calc(12px * var(--fz))}
  .dl-c-act{grid-area:act;text-align:left;margin-top:4px}
  .dl-c-act .dl-menu{right:auto;left:0}
}
@media (max-width:560px){
  .dl-create .card-row{grid-template-columns:1fr}
}
`;

function injectCss() {
  try {
    if (typeof document.getElementById !== 'function' || !document.head) return;
    if (document.getElementById('dorm-ui-css')) return;
    const st = document.createElement('style');
    st.id = 'dorm-ui-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  } catch { /* 樣式失敗不影響功能 */ }
}

function daysLeft(ctx, c, todayStr) {
  const end = typeof c.term_end === 'string' ? ctx.fmt.date(c.term_end) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end || '') || !/^\d{4}-\d{2}-\d{2}$/.test(todayStr || '')) return null;
  return Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(todayStr + 'T00:00:00Z')) / 86400000);
}

/** 空床數：rooms 讀得到才算。每個「房間＋床位」算一個床位；沒有床位清單的房間算一個；在住合約占用其床位。 */
function vacantCount(rooms, contracts) {
  if (!Array.isArray(rooms) || !rooms.length) return null;
  const slots = new Set();
  rooms.forEach((r) => {
    if (!r || !r.room) return;
    if (Array.isArray(r.beds) && r.beds.length) r.beds.forEach((b) => slots.add(r.room + '|' + b));
    else slots.add(r.room + '|');
  });
  const used = new Set();
  contracts.forEach((c) => {
    if (c && c.status === '在住') {
      const k = (c.room || '') + '|' + (c.bed || '');
      if (slots.has(k)) used.add(k);
    }
  });
  return slots.size - used.size;
}

// ============================================================
// 掛載
// ============================================================

const HEADERS = ['住的人', '房間／床位', '月租', '租期', '剩下', ''];

/**
 * @param {HTMLElement} root 殼／index.js 給的掛載點
 * @param {object} ctx spec §4.7
 * @returns {function} unmount
 */
export function mountList(root, ctx) {
  let destroyed = false;
  let contracts = [];
  let rooms = null;
  let renew = null;   // 同仁確認續租狀態 {confirmed:{編號:時間}, checking:[編號], unmatched:[編號]}；開關關、舊後端、讀不到＝null（不顯示）
  let segment = 'active';
  let keyword = '';
  let openMenu = null;
  let createUnmount = null;
  const canWrite = ctx.can('dorm.write');
  injectCss();

  const wrap = el('div', { class: 'dl-wrap' });
  const listPane = el('div', { class: 'dl-list' });
  const createPane = el('div', { class: 'dl-create', hidden: 'true' });
  const createHost = el('div');

  // ---- 工具列 ----
  const searchInput = el('input', { type: 'text', class: 'input dl-search', placeholder: '找姓名、房間、合約編號', 'aria-label': '搜尋合約' });
  const SEGS = [['active', '在住'], ['retired', '已退宿'], ['all', '全部']];
  const segBtns = SEGS.map(([k, label]) => el('button', { type: 'button', class: 'dl-seg-b' + (k === segment ? ' is-on' : ''), 'data-seg': k, text: label }));
  const segEl = el('div', { class: 'dl-seg', role: 'group', 'aria-label': '合約狀態' }, segBtns);
  const barChildren = [searchInput, segEl, el('span', { class: 'dl-sp' })];
  if (canWrite) barChildren.push(el('button', { type: 'button', class: 'dl-create-btn dl-create-d', 'data-action': 'open-create', text: '＋ 建立合約' }));
  const bar = el('div', { class: 'dl-bar' }, barChildren);

  // ---- 摘要 ----
  const sumEl = el('div', { class: 'dl-sum', 'data-role': 'dorm-summary' });

  // ---- 表格 ----
  const theadEl = el('thead', {}, [el('tr', {}, HEADERS.map((h) => el('th', { text: h })))]);
  const tbodyEl = el('tbody', { 'data-role': 'rows' });
  const table = el('table', { class: 'table dl-table dorm-list-table' }, [theadEl, tbodyEl]);
  const tableWrap = el('div', { class: 'table-wrap dl-tw' }, [table]);
  const emptyEl = el('p', { class: 'dorm-list-empty field-hint', hidden: 'true', text: '目前沒有合約資料' });
  const createM = canWrite ? el('button', { type: 'button', class: 'dl-create-btn dl-create-m', 'data-action': 'open-create', text: '＋ 建立合約' }) : null;

  [bar, sumEl, tableWrap, emptyEl, createM].forEach((n) => { if (n) listPane.appendChild(n); });

  const backBtn = el('button', { type: 'button', class: 'dl-back', 'data-action': 'close-create', text: '‹ 回合約清單' });
  createPane.appendChild(backBtn);
  createPane.appendChild(createHost);
  wrap.appendChild(listPane);
  wrap.appendChild(createPane);
  root.appendChild(wrap);

  // ------------------------------------------------------------
  // 渲染
  // ------------------------------------------------------------

  function cell(cls, child) {
    const td = el('td', cls ? { class: cls } : {});
    if (child) {
      if (Array.isArray(child)) child.forEach((n) => td.appendChild(n));
      else td.appendChild(child);
    }
    return td;
  }

  /** 同仁有沒有按過「確認續租」：確認過的寫日期；30 天內到期或已轉月租的寫未確認；已標記終止的都不寫（終止優先）；姓名對不到帳號的另外標（他收不到提醒） */
  function renewNotes(c, todayStr) {
    const out = [];
    const at = renewConfirmedAt(c, renew);
    const d = daysLeft(ctx, c, todayStr);
    if (c.terminate_flag) { /* 終止優先 */ } else if (at) out.push(`已確認續租 ${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))}`);
    else if (renew.checking.includes(String(c.contract_id))) out.push('同仁已送出，核對中');
    else if (isIndefinite(c.term_no) || (d !== null && d <= 30)) out.push('同仁未確認');
    if (renew.unmatched.includes(String(c.contract_id))) out.push('對不到同仁帳號');
    return out;
  }

  function buildLeftCell(c, todayStr) {
    const td = el('td', { class: 'dl-c-left' });
    if (c.status === '在住') {
      const d = daysLeft(ctx, c, todayStr);
      if (isIndefinite(c.term_no)) {
        td.appendChild(el('span', { class: 'tag', text: '月租制' }));
        if (c.terminate_flag) td.appendChild(el('div', { class: 'dl-sub', text: '搬走時開點交單' }));
      } else if (d === null) td.appendChild(el('span', { text: '—' }));
      else if (d < 0) {
        // 沒標記終止的期滿合約，只會在後端每日檢查跑到之前短暫出現
        td.appendChild(el('span', c.terminate_flag
          ? { class: 'tag tag-danger', text: '已過期 ' + (-d) + ' 天' }
          : { class: 'tag tag-warn', text: '已期滿' }));
        td.appendChild(el('div', { class: 'dl-sub', text: c.terminate_flag ? '請開點交單' : '系統會自動轉月租' }));
      } else if (d <= 30) {
        td.appendChild(el('span', { class: 'tag tag-warn dorm-due-soon', text: d === 0 ? '今天到期' : '剩 ' + d + ' 天' }));
        td.appendChild(el('div', { class: 'dl-sub', text: c.terminate_flag ? '到期請開點交單' : '不退租就自動轉月租' }));
      } else {
        td.appendChild(el('span', { text: '剩 ' + d + ' 天' }));
      }
      if (renew) renewNotes(c, todayStr).forEach((t) => td.appendChild(el('div', { class: 'dl-sub', 'data-role': 'renew-note', text: t })));
    } else if (c.status === '待簽') {
      td.appendChild(el('span', { class: 'tag tag-warn', text: '待簽' }));
    } else {
      td.appendChild(escEl(ctx, 'span', { class: statusTagClass(c.status) }, c.status));
    }
    if (c.terminate_flag) td.appendChild(escEl(ctx, 'div', { class: 'dl-sub' }, c.terminate_flag));
    return td;
  }

  function buildActionCell(c, up) {
    const td = el('td', { class: 'dl-c-act' });
    if (canWrite && c.status === '在住') {
      // 「開點交單」：舊版 admin.html 對「在住」合約提供的入口（現有功能一項不減）。
      // 這裡只做導頁，把 contract_id 交給退宿點交分頁；handoverCreate 由 handover.js 自己呼叫。
      td.appendChild(el('button', { type: 'button', class: 'dl-link', 'data-action': 'open-handover', 'data-id': c.contract_id, text: '開點交單' }));
      td.appendChild(el('button', { type: 'button', class: 'dl-more', 'data-action': 'more', 'data-id': c.contract_id, 'aria-label': '更多', 'aria-haspopup': 'true', text: '⋯' }));
      const label = c.terminate_flag ? '取消終止' : '標記終止';
      const menu = el('div', { class: 'dl-menu' + (up ? ' dl-up' : ''), hidden: 'true', 'data-role': 'row-menu' }, [
        el('button', { type: 'button', class: 'dl-menu-item', 'data-action': 'toggle-terminate', 'data-id': c.contract_id, text: label })
      ]);
      menu.hidden = true;
      td.appendChild(menu);
    }
    return td;
  }

  function buildRow(c, todayStr, up) {
    const tr = el('tr', { 'data-role': 'contract-row', 'data-id': c.contract_id });
    const nameTd = el('td', { class: 'dl-c-name' });
    nameTd.appendChild(escEl(ctx, 'div', { class: 'dl-name' }, c.name));
    nameTd.appendChild(escEl(ctx, 'div', { class: 'dl-sub' }, c.contract_id));
    tr.appendChild(nameTd);
    const roomTd = el('td', { class: 'dl-c-room' });
    roomTd.innerHTML = ctx.fmt.esc(roomBedLabel(c));
    tr.appendChild(roomTd);
    const rentTd = el('td', { class: 'dl-num dl-c-rent' });
    rentTd.innerHTML = ctx.fmt.esc(ctx.fmt.money(c.rent));
    tr.appendChild(rentTd);
    const termTd = el('td', { class: 'dl-c-term' });
    termTd.appendChild(escEl(ctx, 'div', {}, ctx.fmt.date(c.term_start) + ' ～ ' + ctx.fmt.date(c.term_end)));
    const sub = [termNoLabel(c.term_no), c.signed_at ? '簽署 ' + ctx.fmt.date(c.signed_at) : ''].filter(Boolean).join('・');
    if (sub) termTd.appendChild(escEl(ctx, 'div', { class: 'dl-sub' }, sub));
    tr.appendChild(termTd);
    tr.appendChild(buildLeftCell(c, todayStr));
    tr.appendChild(buildActionCell(c, up));
    return tr;
  }

  function renderSummary(todayStr, cutoffStr) {
    while (sumEl.firstChild) sumEl.removeChild(sumEl.firstChild);
    const living = contracts.filter((c) => c && c.status === '在住');
    const due = contracts.filter((c) => isDueSoon(c, todayStr, cutoffStr)).length;
    const rentSum = living.reduce((a, c) => a + (Number(c.rent) || 0), 0);
    const retired = contracts.filter((c) => c && c.status === '已退宿').length;
    const vac = vacantCount(rooms, contracts);
    function box(k, vHtml, extra, cls) {
      const b = el('div', { class: 'dl-cell' + (cls ? ' ' + cls : '') });
      b.appendChild(el('div', { class: 'dl-k', text: k }));
      const v = el('div', { class: 'dl-v' + (extra || '') });
      v.innerHTML = vHtml;
      b.appendChild(v);
      return b;
    }
    const c1 = box('在住', living.length + '<small>人</small>');
    if (vac !== null) c1.appendChild(el('div', { class: 'dl-sub dl-vac-d', text: '空床 ' + vac }));
    sumEl.appendChild(c1);
    sumEl.appendChild(box('30 天內到期', due + '<small>份</small>', due > 0 ? ' is-red' : ''));
    if (vac !== null) sumEl.appendChild(box('空床', String(vac), '', 'dl-vac-m'));
    sumEl.appendChild(box('本月租金', ctx.fmt.esc('$' + ctx.fmt.money(rentSum)), '', 'dl-d-only'));
    sumEl.appendChild(box('已退宿', retired + '<small>份</small>', '', 'dl-d-only'));
  }

  function matches(c) {
    if (segment === 'active' && c.status !== '在住') return false;
    if (segment === 'retired' && c.status !== '已退宿') return false;
    const q = keyword.trim().toLowerCase();
    if (!q) return true;
    return [c.name, roomBedLabel(c), c.contract_id].some((v) => String(v || '').toLowerCase().includes(q));
  }

  function renderRows() {
    while (tbodyEl.firstChild) tbodyEl.removeChild(tbodyEl.firstChild);
    openMenu = null;
    const todayStr = ctx.fmt.date(new Date());
    const cutoffStr = ctx.fmt.date(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
    renderSummary(todayStr, cutoffStr);

    if (!contracts.length) {
      tableWrap.hidden = true;
      emptyEl.textContent = '目前沒有合約資料';
      emptyEl.hidden = false;
      return;
    }
    const shown = contracts.filter((c) => c && matches(c));
    if (!shown.length) {
      tableWrap.hidden = true;
      emptyEl.textContent = '沒有符合的合約';
      emptyEl.hidden = false;
      return;
    }
    tableWrap.hidden = false;
    emptyEl.hidden = true;
    shown.forEach((c, i) => {
      tbodyEl.appendChild(buildRow(c, todayStr, shown.length > 3 && i >= shown.length - 2));
    });
  }

  function syncSeg() {
    segBtns.forEach((b) => {
      if (b.getAttribute('data-seg') === segment) b.classList.add('is-on');
      else b.classList.remove('is-on');
    });
  }

  // ------------------------------------------------------------
  // 資料載入
  // ------------------------------------------------------------

  async function loadRooms() {
    try {
      const res = await getRooms(ctx);
      if (destroyed || !res || res.ok !== true) return;
      rooms = res.data.rooms;
      renderSummary(ctx.fmt.date(new Date()), ctx.fmt.date(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)));
    } catch { /* 讀不到房間就不顯示空床 */ }
  }

  let renewSeq = 0;   // 連續重讀時只認最後一次，先送的晚回來不蓋掉新的
  async function loadRenew() {
    const seq = ++renewSeq;
    const d = await readRenewStatus(ctx);   // 讀不到就不顯示確認狀態，清單照舊
    if (destroyed || seq !== renewSeq || (!d && !renew)) return;
    renew = d;
    if (!openMenu) renderRows();
  }

  async function loadData() {
    loadRenew();
    ctx.ui.loading(true);
    try {
      const res = await listContracts(ctx);
      if (destroyed) return;
      if (!res || res.ok !== true) {
        ctx.ui.toast((res && res.error) || '發生錯誤，請稍後再試', 'danger');
        return; // 保留畫面上原本的資料，不因這次刷新失敗清空既有清單
      }
      contracts = res.data.contracts;
      renderRows();
    } catch {
      if (!destroyed) ctx.ui.toast('發生錯誤，請稍後再試', 'danger');
    } finally {
      ctx.ui.loading(false);   // 一定要成對收掉（切走分頁時 destroyed 也要收，否則遮罩計數會卡住）
    }
  }

  // ------------------------------------------------------------
  // 終止合約（唯一的寫入動作；見檔頭「與舊版行為差異」）
  // ------------------------------------------------------------

  async function onToggleTerminate(c) {
    const msg = c.terminate_flag
      ? `確定要取消「${c.name}」的終止標記嗎？`
      : `確定要標記終止「${c.name}」的合約嗎？${renew ? '同仁登入管理系統會看到提醒，仍請自行告知。' : '系統不會通知同仁，請自行告知。'}`;
    const confirmed = await ctx.ui.confirm(msg);
    if (!confirmed) return; // 取消：完全不呼叫後端

    ctx.ui.loading(true);
    try {
      const res = await ctx.api.call('dorm', 'terminate', { contract_id: c.contract_id });
      if (destroyed) return;
      if (!res || res.ok !== true) {
        ctx.ui.toast((res && res.error) || '發生錯誤，請稍後再試', 'danger');
        return;
      }
      ctx.ui.toast('已更新', 'ok');
      await loadData();
    } catch {
      if (!destroyed) ctx.ui.toast('發生錯誤，請稍後再試', 'danger');
    } finally {
      ctx.ui.loading(false);   // 一定要成對收掉（切走分頁時 destroyed 也要收，否則遮罩計數會卡住）
    }
  }

  // ------------------------------------------------------------
  // 建立合約：開原本的建單表單（欄位、驗證、送出都在 create.js，不動）
  // ------------------------------------------------------------

  function openCreate() {
    if (!canWrite || createUnmount) return;
    listPane.hidden = true;
    createPane.hidden = false;
    createUnmount = mountCreate(createHost, ctx) || (() => {});
  }

  function closeCreate() {
    if (!createUnmount) return;
    try { createUnmount(); } catch (err) { console.error('[dorm] 建單畫面 unmount 失敗', err); }
    createUnmount = null;
    while (createHost.firstChild) createHost.removeChild(createHost.firstChild);
    createPane.hidden = true;
    listPane.hidden = false;
    if (ctx.params && ctx.params.new) ctx.nav('list');
    else loadData();
  }

  function closeMenus() {
    if (!openMenu) return;
    openMenu.hidden = true;
    openMenu = null;
  }

  function onRowClick(e) {
    const btn = findAncestorWithAttr(e.target, 'data-action');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    if (action === 'more') {
      const menu = Array.from(btn.parentNode.children || []).find((n) => n.getAttribute && n.getAttribute('data-role') === 'row-menu');
      const wasOpen = menu && openMenu === menu;
      closeMenus();
      if (menu && !wasOpen) { menu.hidden = false; openMenu = menu; }
      return;
    }
    closeMenus();
    const id = btn.getAttribute('data-id');
    const c = contracts.find((x) => x && String(x.contract_id) === String(id));
    if (!c) return;
    if (action === 'toggle-terminate') onToggleTerminate(c);
    if (action === 'open-handover') ctx.nav('handover', { contract_id: c.contract_id });
  }

  function onWrapClick(e) {
    const btn = findAncestorWithAttr(e.target, 'data-action');
    const a = btn && btn.getAttribute('data-action');
    if (a === 'open-create') openCreate();
    else if (a === 'close-create') closeCreate();
    else {
      const seg = findAncestorWithAttr(e.target, 'data-seg');
      if (seg) { segment = seg.getAttribute('data-seg'); syncSeg(); renderRows(); }
    }
  }

  function onDocClick(e) {
    if (!openMenu) return;
    const hit = findAncestorWithAttr(e.target, 'data-action');
    if (hit && hit.getAttribute('data-action') === 'more') return;
    closeMenus();
  }

  function onSearch() { keyword = searchInput.value || ''; renderRows(); }

  tbodyEl.addEventListener('click', onRowClick);
  wrap.addEventListener('click', onWrapClick);
  searchInput.addEventListener('input', onSearch);
  if (typeof document.addEventListener === 'function') document.addEventListener('click', onDocClick);

  // 初始畫一次空清單的狀態（避免資料回來前畫面完全空白，同 audit-stock 各分頁習慣）
  renderRows();
  loadData();
  loadRooms();
  if (ctx.params && ctx.params.new) openCreate();

  return function unmount() {
    destroyed = true;
    tbodyEl.removeEventListener('click', onRowClick);
    wrap.removeEventListener('click', onWrapClick);
    searchInput.removeEventListener('input', onSearch);
    if (typeof document.removeEventListener === 'function') document.removeEventListener('click', onDocClick);
    if (createUnmount) { try { createUnmount(); } catch { /* ignore */ } createUnmount = null; }
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
  };
}
