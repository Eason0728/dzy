/**
 * modules/audit-shared/api.js — 稽核共用資料層（T2-1）
 *
 * 正本規格：docs/spec.md §4.7（ctx）、§4.8（後端呼叫與回傳格式）、
 * §6.4（兩張稽核卡片、一次後端呼叫——這支就是那一節在講的東西）、
 * §7（店長節點裁切，已經在平台層 platform/api.js 做掉了，這裡不重做）。
 *
 * audit-ops（營運稽核表）與 audit-stock（月初盤點抽查）是首頁兩張獨立模組／卡片，
 * 但共用同一支稽核後端（manifest.backend='audit'，spec §4.1 已約束 backend 必須等於 ns，
 * 兩個模組的 ns 都是 'audit'）。若兩個模組各自呼叫 getAll，同一份資料會被抓兩次；
 * 這支檔案就是它們共用的資料提供者：記憶體快取（TTL 60 秒）＋同時發起的呼叫合併成一次請求。
 *
 * 這一層刻意「薄」，只做資料存取，不做業務邏輯：
 * - 不做節點裁切——平台層 platform/api.js 的 transformResponse_/maybeFilterOwnNode_
 *   已經做過一次（spec §7）。這裡若重做會出現「裁兩次」的難查問題：兩邊過濾邏輯
 *   稍有出入，就會變成「有時候看得到、有時候看不到別店資料」，比完全不裁切更難查。
 * - 不自己發網路請求、不自己組網址——一律透過 ctx.api.call(backendId, action, payload)
 *   （spec §4.7 ctx.api 的簽章、§4.8 的送出格式）。backendId 固定寫死 'audit'：
 *   audit-ops／audit-stock 兩個模組的 manifest.backend 都是 'audit'（spec §4.1／§4.5），
 *   而 ctx 本身不帶 moduleId（spec §4.7 沒有這個欄位），所以「呼叫端該打哪支後端」
 *   在這支共用層裡是固定的，不是從 ctx 動態讀出來的。
 *
 * 快取策略：
 * - getAll(ctx)：快取命中且未過期 → 直接回傳快取值；否則，若已經有一個 in-flight 的
 *   請求在跑（另一個模組的 badge() 或 mount() 幾乎同時觸發），重複使用同一個 Promise，
 *   不再多發一次請求，兩邊等到的是同一份結果；都沒有的話才真的發一次新請求。
 *   只有 {ok:true} 的結果會被存進快取，{ok:false} 絕不快取——否則後端恢復正常之後，
 *   畫面會因為吃到快取住的失敗結果而繼續顯示壞掉的樣子。
 * - invalidate()：清掉快取與 in-flight 標記，下次 getAll() 一定重抓。
 * - submit(ctx, action, payload)：包裝「送出類」action（submitAudit／markRest／
 *   submitOpsAudit……，見 ~/mala-audit/apps-script/Code.gs 的 ACTIONS 清單），
 *   成功後自動 invalidate()，讓下一次 getAll() 看到最新資料；失敗則原樣回傳，不動快取。
 *
 * 時鐘可注入（見 __setClock），測試不必真的等 60 秒。
 */

'use strict';

const BACKEND_ID = 'audit';
const GET_ALL_ACTION = 'getAll';

// 2026-08-17（Eason：「分頁切換會延遲幾秒」）：
// 每個分頁 mount 都會呼叫 getAll，而稽核後端一次要讀五個分頁、實測 2–5 秒。
// 原本 TTL 只有 60 秒，讀個一分鐘再切分頁就要再空等一輪——這就是那幾秒的來源。
// 改成兩段式：
//   · TTL_MS 內＝新鮮，直接回傳（切分頁瞬間出畫面）
//   · TTL_MS ~ STALE_MS 之間＝先把舊資料回給畫面，同時在背景重抓一次；
//     使用者不必空等，下一次切分頁就會拿到剛更新的
//   · 超過 STALE_MS＝太舊了，老實等新的（不讓人盯著半小時前的數字做決策）
// 稽核資料是「一個月動一次」的性質，這個取捨很安全；而且任何送出動作都會呼叫
// invalidate() 直接清掉快取，自己剛送出的東西一定看得到最新的。
const TTL_MS = 5 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;

let cache = null;     // { result, expiresAt, uid } —— result 一定是成功的 {ok:true,...}；uid＝抓取當下的使用者 id
let currentUid;       // 最近一次 getAll 看到的使用者 id；換人（共用電腦登出再登入）就丟掉舊快取

let inFlight = null;  // 目前進行中的 getAll() Promise；同時發起的呼叫共用它，不重複發請求
let now_ = () => Date.now();

/**
 * 測試用：注入可控時鐘。傳入一個回傳毫秒數的函式，覆寫「現在時間」的來源；
 * 傳非函式（含不傳、傳 null）還原成真實的 Date.now。
 */
export function __setClock(fn) {
  now_ = (typeof fn === 'function') ? fn : () => Date.now();
}

/**
 * 取得稽核後端的全部資料。
 * 回傳形狀已由 platform/api.js 轉接過（spec §4.8）：
 * {ok:true, data:{config, items, records, details, ops_records, ops_details}} | {ok:false, error}
 *
 * @param {object} ctx  平台交給模組的 ctx（spec §4.7），這裡只用到 ctx.api.call
 * @returns {Promise<{ok:true,data:object}|{ok:false,error:string}>}
 */
export async function getAll(ctx) {
  // 2026-10-12 安全修補：快取記住抓取當下的使用者；換人一律丟棄快取與 in-flight，
  // 避免共用電腦登出後，下一個帳號在 TTL 內看到上一個人（例如會計）抓到的全節點資料。
  // （shell 登出另外會整頁重載，這裡是第二層保險。模組不能 import platform，所以只靠 ctx.user。）
  const uid = uidOf_(ctx);
  if (uid !== currentUid) {
    cache = null;
    inFlight = null;
    currentUid = uid;
  }
  const nowMs = now_();

  // ① 新鮮：直接回，切分頁不等待
  if (cache && nowMs < cache.expiresAt) {
    return cache.result;
  }

  // ② 過期但還沒太舊：先把舊資料交出去，背景默默重抓（不 await）。
  //    背景那次刻意吞掉錯誤——它失敗只代表快取沒更新，畫面已經有資料了，
  //    不該因此跳錯誤打擾使用者；下一次 getAll() 自然會再試。
  if (cache && nowMs < cache.expiresAt + (STALE_MS - TTL_MS)) {
    if (!inFlight) {
      let myFlight = null;
      inFlight = myFlight = (async () => {
        try {
          const res = await ctx.api.call(BACKEND_ID, GET_ALL_ACTION, {});
          if (res && res.ok === true && uid === currentUid) {
            cache = { result: res, expiresAt: now_() + TTL_MS, uid };
          }
          return res;
        } catch (err) {
          return { ok: false, error: (err && err.message) || '背景更新失敗' };
        } finally {
          if (inFlight === myFlight) inFlight = null;
        }
      })();
    }
    return cache.result;
  }

  // ③ 沒有快取，或舊到不能用了：老實等一次新的
  if (inFlight) {
    return inFlight;
  }

  let myFlight = null;
  inFlight = myFlight = (async () => {
    try {
      const res = await ctx.api.call(BACKEND_ID, GET_ALL_ACTION, {});
      // 回來時使用者已經換人（currentUid 變了）就不寫入快取
      if (res && res.ok === true && uid === currentUid) {
        cache = { result: res, expiresAt: now_() + TTL_MS, uid };
      }
      // {ok:false} 不進快取（任務指示第 4 點）：這裡不動 cache，維持它原本的狀態
      // （會走到這裡代表舊快取本來就已經過期或不存在，效果上就是「沒有快取可用」）。
      return res;
    } finally {
      if (inFlight === myFlight) inFlight = null;
    }
  })();

  return inFlight;
}

function uidOf_(ctx) {
  const u = ctx && ctx.user;
  return (u && u.id != null) ? String(u.id) : undefined;
}

/** 清掉快取與 in-flight 標記，下次 getAll() 一定重抓。 */
export function invalidate() {
  cache = null;
  inFlight = null;
}

/**
 * 送出類動作的封裝（submitAudit／markRest／submitOpsAudit……）。
 * 成功後自動 invalidate()，讓下一次 getAll() 重抓最新資料；失敗則原樣回傳，不動快取。
 *
 * @param {object} ctx
 * @param {string} action
 * @param {object} payload
 * @returns {Promise<{ok:true,data:object}|{ok:false,error:string}>}
 */
export async function submit(ctx, action, payload) {
  // 試跑模式（網址加 ?dryrun=1）：讀取照常走真實後端，但**寫入一律攔下不送出**。
  // 存在的理由：稽核後端接的是會計每個月實際在用的正式試算表。
  // 要請人實際點過一輪給意見時，不能讓「試按一下送出」變成一筆假資料寫進正式資料。
  // 這不是測試替身，是給真人試用時的安全閥——所以它留在正式程式碼裡，只靠網址開關。
  if (isDryRun()) {
    console.warn('[試跑模式] 攔下一次寫入，未送出到後端：', action);
    return { ok: true, data: { dryRun: true, action } };
  }

  const res = await ctx.api.call(BACKEND_ID, action, payload);
  if (res && res.ok === true) {
    invalidate();
  }
  return res;
}

/** 網址帶 ?dryrun=1 就進入試跑模式。非瀏覽器環境（node 測試）一律不啟用。 */
export function isDryRun() {
  try {
    if (typeof window === 'undefined' || !window.location) return false;
    return new URLSearchParams(window.location.search).get('dryrun') === '1';
  } catch {
    return false;
  }
}

/**
 * 後端給的稽核範圍是空陣列＝這個人有稽核權限但目前沒有負責任何門市（例：區督導還沒被劃任何區，docs/regions/spec.md 第 6 節）。
 * 'all'／'none'／null（舊後端）／有店的陣列 → false。純函式。
 */
export function noAssignedStores(ctx) {
  const sc = ctx && ctx.auditScope;
  return Array.isArray(sc) && sc.length === 0;
}

/** 範圍是空陣列時，總覽／報告／異常分析不掛分頁、改顯示這張卡（不打後端） */
export const NO_STORES_VIEWS = ['overview', 'report', 'analysis'];
export const NO_STORES_TEXT = '目前沒有負責的門市';
export function renderNoStores(el) {
  const card = document.createElement('div');
  card.className = 'card';
  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = NO_STORES_TEXT;
  card.appendChild(title);
  const hint = document.createElement('p');
  hint.className = 'text-muted';
  hint.textContent = '人資劃好你負責的區域後，這裡就會出現區內門市的資料。';
  card.appendChild(hint);
  el.appendChild(card);
}

/**
 * 「我的門市」要看哪幾家店：
 *  - ctx.auditScope 是陣列 → 用陣列（可能多店）
 *  - 'all' → config.stores 全部代碼
 *  - 否則退回 ctx.user.node（有值才 [node]）
 * 純函式，不打後端。
 *
 * @param {object} ctx
 * @param {Array<{code:string}>} stores config.stores
 * @returns {string[]}
 */
export function resolveMyStores(ctx, stores) {
  const sc = ctx && ctx.auditScope;
  if (Array.isArray(sc)) return sc.map(String);
  if (sc === 'all') return (stores || []).map((x) => x.code);
  const node = ctx && ctx.user && ctx.user.node;
  return node ? [node] : [];
}

// ============================================================
// 總覽外觀共用（2026-12-22，管理部門改外觀 第 1 批；只改畫面，資料與動作照舊）
// ============================================================
// 放在這支而不是新檔：新增模組檔會讓 platform/preload-map.js 與 index.html 的預載清單過期（要重產，那兩個在 platform 範圍）。
// 盤點抽查、營運稽核兩個總覽共用這一份畫面零件；兩邊各自管資料載入與動作，這裡只管「長什麼樣」。
// 樣式由模組注入（一個 <style> 放在畫面根節點裡，跟著畫面一起拿掉）、選擇器全掛 .au-root 底下、
// 顏色圓角取管理系統 token（var(--…)）、字級＝設計 px × var(--fz)。手機斷點 860px，跟殼一致。
// 後面的填寫頁、報告等分頁要沿用同一套 class，見 AU_CSS 的分段註解。

const AU_H = 'var(--hairline, var(--line))'; // 清單內的細分隔線（新外觀 #e5e5ea；舊外觀退回 --line）
const AU_WARN_LINE = 'color-mix(in srgb, var(--warn) 28%, transparent)';

export const AU_CSS = `
.au-root{display:flex;flex-direction:column;gap:12px;min-width:0}
.au-root *{box-sizing:border-box}
.au-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

/* ---- 工具列：左邊篩選，右邊唯一的主要按鈕 ---- */
.au-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.au-sp{flex:1 1 0;min-width:0}
.au-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.au-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.au-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.au-sel:focus-visible,.au-link:focus-visible,.au-mr:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.au-add{height:38px;white-space:nowrap}
.au-link{border:0;background:none;padding:0;font:inherit;font-size:calc(13.5px * var(--fz));font-weight:600;color:var(--brand);cursor:pointer;white-space:nowrap}
.au-link:hover{text-decoration:underline}

/* ---- 白底圓角卡（摘要格、12 個月表都用） ---- */
.au-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}

/* ---- 摘要四格（手機只留前三格） ---- */
.au-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
.au-kpi{padding:14px 18px;border-left:1px solid ${AU_H};min-width:0}
.au-kpi:first-child{border-left:0}
.au-k{font-size:calc(13px * var(--fz));color:var(--muted)}
.au-v{font-size:calc(24px * var(--fz));font-weight:700;line-height:1.35;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.au-v small{font-size:calc(14px * var(--fz));font-weight:500;color:var(--muted);margin-left:4px}
.au-v.is-bad{color:var(--danger)}
.au-s{font-size:calc(12.5px * var(--fz));color:var(--muted);min-height:1.3em;overflow-wrap:anywhere}

/* ---- 黃色區塊：這個月還沒做的店 ---- */
.au-pend{background:var(--warn-light);border:1px solid ${AU_WARN_LINE};border-radius:14px;overflow:hidden;min-width:0}
.au-pt{padding:12px 16px;font-weight:700;font-size:calc(16px * var(--fz))}
.au-pi{display:flex;align-items:center;gap:14px;padding:10px 16px;border-top:1px solid ${AU_WARN_LINE}}
.au-pw{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:1px}
.au-pw b{font-size:calc(15px * var(--fz));overflow-wrap:anywhere}
.au-ps{font-size:calc(13px * var(--fz));color:var(--warn);overflow-wrap:anywhere}
.au-pb{flex:0 0 auto;display:flex;gap:8px}
.au-pmore{display:block;width:100%;padding:10px 16px;border:0;border-top:1px solid ${AU_WARN_LINE};background:none;font:inherit;font-size:calc(13.5px * var(--fz));font-weight:600;color:var(--warn);cursor:pointer;text-align:center}

/* ---- 12 個月表 ---- */
.au-ct{display:flex;align-items:center;gap:12px;padding:14px 18px 8px;font-weight:700;font-size:calc(16px * var(--fz))}
.au-back{display:none;margin-left:auto}
.au-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
.au-grid{width:100%;min-width:820px;table-layout:fixed;border-collapse:separate;border-spacing:0;font-size:calc(14px * var(--fz-tbl));font-variant-numeric:tabular-nums}
.au-grid th,.au-grid td{padding:4px 3px;text-align:center;white-space:nowrap;border-top:1px solid ${AU_H};vertical-align:middle}
.au-grid thead th{border-top:0;border-bottom:1px solid ${AU_H};background:var(--bg);color:var(--muted);font-size:calc(12.5px * var(--fz-tbl));font-weight:600;padding:9px 3px}
.au-grid thead th.is-now{color:var(--ink);font-weight:700}
.au-grid tbody th{position:sticky;left:0;z-index:1;background:var(--card);text-align:left;font-weight:600;padding:4px 8px 4px 18px;color:var(--ink);white-space:normal;overflow-wrap:anywhere}
.au-grid thead th:first-child,.au-grid tbody th{width:150px}
.au-grid th:last-child,.au-grid td:last-child{padding-right:14px}
.au-grid thead th:first-child{position:sticky;left:0;z-index:1;text-align:left;padding-left:18px}
.au-grid tbody tr:first-child th,.au-grid tbody tr:first-child td{border-top:0}
.au-grid td.grid-cell[data-clickable="1"]{cursor:pointer}
.au-sc{display:flex;align-items:center;justify-content:center;min-width:0;height:34px;padding:0 6px;border-radius:8px;font-weight:600;border:1.5px solid transparent}
td.grid-cell[data-clickable="1"]:hover .au-sc{border-color:currentColor}
.au-sc.t-a{background:var(--ok-light);color:var(--ok);color:color-mix(in srgb, var(--ok) 82%, var(--ink))}
.au-sc.t-b{background:color-mix(in srgb, var(--ok-light) 45%, var(--warn-light));color:color-mix(in srgb, color-mix(in srgb, var(--ok) 60%, var(--warn)) 78%, var(--ink))}
.au-sc.t-c{background:var(--warn-light);color:var(--warn);color:color-mix(in srgb, var(--warn) 80%, var(--ink))}
.au-sc.t-d{background:var(--danger-light);color:var(--danger)}
.au-sc.is-miss{background:var(--card);border:1.5px dashed var(--danger);color:var(--danger);font-weight:700}
.au-sc.is-mute,.au-grid td.is-mute{color:var(--muted);font-weight:500;opacity:.75}
.au-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:10px 18px 14px;font-size:calc(13px * var(--fz));color:var(--muted);border-top:1px solid ${AU_H}}
.au-legend i{display:inline-block;width:14px;height:14px;border-radius:4px;vertical-align:-2px;margin-right:5px;font-style:normal}
.au-legend i.t-a{background:var(--ok-light)}.au-legend i.t-b{background:color-mix(in srgb, var(--ok-light) 45%, var(--warn-light))}.au-legend i.t-c{background:var(--warn-light)}.au-legend i.t-d{background:var(--danger-light)}
.au-legend i.is-miss{border:1.5px dashed var(--danger);background:var(--card)}
.au-note{margin:0;padding:0 18px 12px;font-size:calc(13px * var(--fz));color:var(--muted)}
.au-mark{margin-right:6px}

/* ---- 手機版：本月各店一列一家 ---- */
.au-mob{display:none}
.au-mh{display:flex;align-items:center;gap:12px;padding:14px 16px 8px;font-weight:700;font-size:calc(16px * var(--fz))}
.au-mh .au-link{margin-left:auto}
.au-mr{display:flex;align-items:center;gap:12px;padding:11px 16px;border-top:1px solid ${AU_H};min-width:0}
.au-mr[data-clickable="1"]{cursor:pointer}
.au-mn{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:1px}
.au-mn b{font-size:calc(15px * var(--fz));overflow-wrap:anywhere}
.au-mn span{font-size:calc(13px * var(--fz));color:var(--muted)}
.au-mv{flex:0 0 auto}
.au-mv .au-sc{min-width:56px}

/* ---- 本月不稽核清單（營運稽核）：黃色區塊下面，每家一列、右邊「取消」 ---- */
.au-resting .au-mr .btn{flex:0 0 auto;min-width:72px;min-height:44px}

/* ---- 對話框卡片（本月不抽查）：放在工具列下面 ---- */
.au-dlg{margin:0;max-width:560px}

/* ---- 手機版改版（2026-12-23）：總覽的現況句子＋點一列就做；電腦版這些節點一律不顯示 ---- */
.au-m{display:none}

@media (max-width:860px){
  .au-bar .au-mark{order:3;flex:1 1 100%;margin:0;text-align:right}
  .au-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}
  .au-kpi{padding:12px 12px}
  .au-kpi:nth-child(4){display:none}
  .au-v{font-size:calc(20px * var(--fz))}
  .au-pi{flex-wrap:wrap;gap:8px 12px}
  .au-pw{flex:1 1 100%}
  .au-pb{flex:1 1 100%}
  .au-pb .btn{flex:1 1 0}
  .au-mob{display:block}
  .au-root:not([data-full="1"]) .au-gridcard{display:none}
  .au-root[data-full="1"] .au-mob{display:none}
  .au-root[data-full="1"] .au-back{display:inline-block}
  .au-grid thead th:first-child,.au-grid tbody th{width:116px;padding-left:12px}
  .au-ct,.au-legend,.au-note{padding-left:12px;padding-right:12px}
}
` + auMobileCss();

// 手機版改版（2026-12-23）的顏色、圓角、按鈕高度，以及總覽重排。一律 screen＋860px：列印與電腦版不受影響。
// --ma-* 由平台定義（platform/css/mobile-a.css），這裡每個都帶後備值。用函式宣告是因為 AU_CSS 在它前面就要呼叫。
function auMobileCss() {
  const line = 'var(--ma-line, #e0e5eb)';
  const soft = 'var(--ma-soft, #e2e7ee)';
  const rCard = 'var(--ma-r-card, 14px)';
  const rBtn = 'var(--ma-r-btn, 11px)';
  return `
@media screen and (max-width:860px){
  .au-root,.au-mcard{--ink:var(--ma-text, #14243a);--muted:var(--ma-sub, #566477);--line:${line};--hairline:${line};--bg:var(--ma-bg, #eef1f5);--card:#fff;--brand:var(--ma-main, #1d4b80);--brand-dark:var(--ma-main, #1d4b80);--brand-light:${soft};--danger:var(--ma-red, #c4281c);color:var(--ink)}
  .au-mcard.card{border:0;border-radius:${rCard};box-shadow:none}
  .au-root .au-card,.au-root .auo-listcard,.au-root .auo-sum{border-radius:${rCard};box-shadow:none}
  .au-root .au-pend{background:var(--card);border-color:transparent;border-radius:${rCard}}
  .au-root .au-ps,.au-root .au-dh{color:var(--muted)}
  .au-root .au-pi,.au-root .au-dr{border-top-color:${line}}
  .au-root .au-fold,.au-root.au-root .au-warn.tag{border-radius:${rCard}}
  .au-root.au-root .btn,.au-mcard.au-mcard .btn{min-height:44px;border-radius:${rBtn}}
  .au-root.au-root .btn.btn-secondary{background:${soft};border-color:transparent;color:var(--ink)}
  .au-root .au-sel,.au-root input.au-in,.au-root .au-selw.is-fill .au-sel,.au-root .auo-inw{min-height:44px;border-radius:${rBtn}}
  .au-root textarea.au-in,.au-root .auo-note{border-radius:${rBtn}}
  .au-root .au-seg,.au-root .auo-seg{border-radius:${rBtn};background:${soft}}
  .au-root .au-seg .au-sgb,.au-root .auo-seg .ops-vbtn{min-height:44px;border-radius:9px}
  .au-root .au-dots,.au-root .auo-list .ops-tbtn{min-width:44px;min-height:44px;border-radius:${rBtn}}
  .au-root .au-link,.au-root .au-dr .audit-draft-resume,.au-root .auo-tag,.au-root .auo-draft{min-height:44px}
  .au-root .au-mr{min-height:62px}

  /* ---- 總覽重排：現況句子 → 清單 → 其他資訊 ---- */
  .au-root > .au-m{display:block}
  .au-root > .au-m[hidden]{display:none}
  .au-root > .au-mhead{order:1}
  .au-root > [data-role="au-mtodo"]{order:2}
  .au-root > .au-mmark{order:3;align-self:flex-start}
  .au-root > [data-role="au-rest"]{order:3}
  .au-root > [data-role="au-rest"]:empty{display:none}
  .au-root > [data-role="au-top"]{order:4}
  .au-root > [data-role="au-mtrack"]{order:5}
  .au-root > .au-mmore{order:6}
  .au-root > .au-bar.overview-toolbar{order:7}
  .au-root > .au-kpis{order:8}
  .au-root > .au-mob{order:9}
  .au-root > .au-gridcard{order:10}
  .au-root > [data-role="au-pend"],.au-root > [data-role="au-top"]:not(:has(> :not([hidden]))){display:none}
  .au-root[data-role="au-root"]:not([data-ready="1"]) > .au-kpis,
  .au-root[data-role="au-root"]:not([data-ready="1"]) > .au-mob{display:none}
  .au-mtitle{margin:6px 0 0;font-size:calc(22px * var(--fz));font-weight:700;line-height:1.35;overflow-wrap:anywhere}
  .au-msub{margin:4px 0 0;font-size:calc(14px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
  .au-mlab{margin:4px 2px 8px;font-size:calc(13.5px * var(--fz));font-weight:700;color:var(--muted)}
  .au-mlist{background:var(--card);border-radius:${rCard};overflow:hidden}
  .au-mrowb{display:flex;align-items:center;gap:12px;width:100%;min-height:62px;margin:0;padding:10px 16px;border:0;background:none;color:var(--ink);font:inherit;text-align:left}
  button.au-mrowb{cursor:pointer}
  button.au-mrowb:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
  .au-mrowb + .au-mrowb{border-top:1px solid ${line}}
  .au-mtx{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px}
  .au-mtx b{font-size:calc(16px * var(--fz));overflow-wrap:anywhere}
  .au-mtx span{font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
  .au-chev{flex:0 0 auto;width:8px;height:8px;margin-right:3px;border:solid var(--muted);border-width:1.5px 1.5px 0 0;transform:rotate(45deg)}
  .au-root > .au-mmark{min-height:44px;border:0;background:none;padding:0 2px;font:inherit;font-size:calc(14.5px * var(--fz));font-weight:700;color:var(--brand);cursor:pointer}
  .au-root > .au-mmore{margin:8px 2px -4px;font-size:calc(13.5px * var(--fz));font-weight:700;color:var(--muted)}
  .au-root > .au-bar.overview-toolbar .au-add{background:${soft};border-color:transparent;color:var(--ink)}
  .au-root > .au-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .au-root > .au-kpis .au-kpi:nth-child(1),.au-root > .au-kpis .au-kpi:nth-child(3){display:none}
  .au-root > .au-kpis .au-kpi:nth-child(2){border-left:0}
  .au-root > .au-kpis .au-kpi:nth-child(4){display:block}
  .au-root .au-dlg{scroll-margin-bottom:110px}
}
`;
}

/** 不在 .au-root 裡的頁面（營運稽核「我的門市」）只要顏色、圓角、按鈕高度時用。 */
export function auMobileStyleText() {
  return auMobileCss();
}

/** 建 DOM 節點（hidden 走 IDL 屬性；text 走 textContent，不經 innerHTML，店名等後端字串不會被當 HTML）。 */
export function auEl(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'hidden') node.hidden = true;
      else node.setAttribute(key, value);
    }
  }
  if (children) {
    for (const child of children) if (child) node.appendChild(child);
  }
  return node;
}

function auClear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function auPad2(n) {
  return (n < 10 ? '0' : '') + n;
}

// ============================================================
// 第 2 批外觀共用（2026-12-22）：盤點抽查的填寫頁、報告、異常分析、門市管理
// ============================================================
// 只「新增」零件、不動上面的 AU_CSS／createOverviewShell：營運稽核（audit-ops）也依賴同一份。
// 用法：view 自己建 <style>（auFormStyleText()＝AU_CSS＋AU_CSS_FORM）放進畫面根節點，跟著畫面一起拿掉。
// 零件：auSeg（兩段按鈕）、auMenu（「⋯」選單）、auFold（可展開的一句話）；樣式 class 都以 au- 開頭、掛 .au-root 底下。

export const AU_CSS_FORM = `
.au-root [hidden]{display:none!important}
.au-root .au-bar.is-tight{gap:8px}
.au-root .au-bar > *{min-width:0}
.au-ctl{display:contents}
.au-quiet{color:var(--muted);font-size:calc(13.5px * var(--fz));white-space:nowrap}
.au-hint{margin:0;font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.au-hint.is-pad{padding:0 16px 14px}
.au-hint.is-pad.is-foot{padding-top:10px;border-top:1px solid ${AU_H}}
.au-err{margin:0;white-space:pre-line;color:var(--danger);font-size:calc(13.5px * var(--fz));overflow-wrap:anywhere}

/* ---- 兩段按鈕（綠／紅；靠在一起，不再一個在最左一個在最右） ---- */
.au-seg{display:inline-flex;gap:2px;padding:3px;border-radius:11px;background:color-mix(in srgb, var(--ink) 8%, transparent);min-width:0;max-width:100%}
.au-sgb{appearance:none;-webkit-appearance:none;flex:1 1 auto;min-width:0;height:34px;padding:0 16px;border:0;border-radius:8px;background:transparent;color:var(--muted);font:inherit;font-size:calc(14.5px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.au-sgb:hover{color:var(--ink)}
.au-sgb:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.au-sgb.is-on{background:var(--card);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.14)}
.au-sgb.is-on.is-ok{background:var(--ok);color:var(--ink-inverse)}
.au-sgb.is-on.is-bad{background:var(--danger);color:var(--ink-inverse)}
.au-seg.is-block{display:flex;width:100%}
.au-seg.is-block .au-sgb{flex:1 1 0}

/* ---- 「⋯」選單：點了展開，點外面或按 Esc 收起 ---- */
.au-dw{position:relative;display:inline-flex;flex:0 0 auto}
.au-dots{appearance:none;-webkit-appearance:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:10px;background:transparent;color:var(--muted);font:inherit;font-size:calc(20px * var(--fz));line-height:1;letter-spacing:1px;cursor:pointer}
.au-dots:hover,.au-dots[aria-expanded="true"]{background:color-mix(in srgb, var(--ink) 8%, transparent);color:var(--ink)}
.au-dots:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.au-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:40;display:flex;flex-direction:column;min-width:150px;padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float)}
.au-menu.is-up{top:auto;bottom:calc(100% + 4px)}
.au-mi{appearance:none;-webkit-appearance:none;height:42px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;white-space:nowrap;cursor:pointer}
.au-mi:hover,.au-mi:focus-visible{background:color-mix(in srgb, var(--ink) 7%, transparent);outline:0}
.au-mi.is-danger{color:var(--danger)}
.au-card.is-open,.au-pend.is-open{overflow:visible}

/* ---- 輸入欄 ---- */
.au-in{display:block;width:100%;min-width:0;height:40px;padding:0 11px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz))}
.au-in::placeholder{color:var(--muted);opacity:.8}
.au-in:focus{outline:2px solid color-mix(in srgb, var(--brand) 60%, transparent);outline-offset:0;border-color:var(--brand)}
.au-in.is-num{text-align:right;font-variant-numeric:tabular-nums}
.au-in.is-diff{border-color:color-mix(in srgb, var(--danger) 50%, var(--line));background:var(--danger-light)}
.au-in.is-need{border-color:var(--danger)}
textarea.au-in{height:auto;min-height:44px;padding:9px 11px;line-height:1.45;resize:vertical}
.au-selw.is-fill{display:flex;width:100%}
.au-selw.is-fill .au-sel{width:100%;font-weight:500;height:40px}

/* ---- 白卡內的標題列、內距 ---- */
.au-ch{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:14px 16px 10px}
.au-ch h3{margin:0;font-size:calc(16px * var(--fz));font-weight:700}
.au-cnt{color:var(--muted);font-size:calc(14px * var(--fz));font-variant-numeric:tabular-nums}
.au-pad{display:flex;flex-direction:column;gap:14px;padding:6px 16px 16px}
.au-cols{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start}
.au-side{display:flex;flex-direction:column;gap:12px;min-width:0}
@media (min-width:1200px){
  .au-cols.has-side{grid-template-columns:minmax(0,1fr) 360px}
}

/* ---- 填寫頁：品項一項一列（電腦＝表格式一列，窄＝一項一張卡） ---- */
.au-ic{container-type:inline-size;container-name:auitems;overflow:visible}
.au-add{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:0 16px 12px}
.au-add{flex-wrap:nowrap}
.au-add .au-in{flex:1 1 90px;width:auto}
.au-add .au-in.is-unit{flex:0 0 64px}
.au-add .btn{flex:0 0 auto;height:40px;white-space:nowrap}
@media (max-width:520px){
  div.au-add{flex-wrap:wrap;height:auto}
  .au-add .au-in:not(.is-unit){flex:1 1 100%}
  .au-add .au-in.is-unit{flex:1 1 0}
}
.au-add-msg{padding:0 16px 8px}
.au-add-msg .au-hint:empty{display:none}
.au-warn{margin:0 16px 10px}
.au-warn.tag{display:flex;width:auto;max-width:none;padding:8px 12px;border-radius:10px;line-height:1.5;font-size:calc(13.5px * var(--fz))}
.au-dl{margin:0;padding:0;list-style:none}
.au-dh{margin:0;padding:0 16px 8px;font-size:calc(13px * var(--fz));color:var(--warn)}
.au-subwrap{display:flex;flex-direction:column}
.au-suberr{padding:0 16px 10px}
.au-sub-t .au-sub-d{display:none}
.au-empty{margin:0;padding:18px 16px 22px;text-align:center;color:var(--muted);font-size:calc(14px * var(--fz))}
.au-ih{display:none}
.au-il{margin:0;padding:0;list-style:none}
.au-row{position:relative;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:"nm nm" "bk rc" "un un" "vd vd" "rs rs" "nt nt";gap:10px;padding:14px 16px;border-top:1px solid ${AU_H};align-items:start}
.au-row.is-bad{background:color-mix(in srgb, var(--danger-light) 55%, transparent)}
.au-row > .au-dw{position:absolute;top:8px;right:10px}
.au-ix{display:none;color:var(--muted);font-size:calc(13px * var(--fz));font-variant-numeric:tabular-nums}
.au-nm{grid-area:nm;min-width:0;display:flex;flex-direction:column;gap:2px;padding-right:40px}
.au-nm .audit-item-name{font-size:calc(16px * var(--fz));font-weight:700;overflow-wrap:anywhere}
.au-flag{font-size:calc(12.5px * var(--fz));color:var(--warn)}
.au-q{display:flex;flex-direction:column;gap:5px;min-width:0}
.au-q.is-book{grid-area:bk}
.au-q.is-rec{grid-area:rc}
.au-ql{font-size:calc(13px * var(--fz));color:var(--muted)}
.au-un{grid-area:un;display:none;min-width:0}
.au-un.is-fix{display:flex;flex-direction:column;gap:5px}
.au-un .audit-item-unit{color:var(--muted)}
.au-vd{grid-area:vd;min-width:0}
.au-vd .au-sgb{height:40px}
.au-rs{grid-area:rs;min-width:0}
.au-nt{grid-area:nt;min-width:0}
@container auitems (min-width:680px){
  .au-ql{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .au-ih,.au-row{display:grid;grid-template-columns:22px minmax(88px,1fr) 72px 72px 60px 128px minmax(124px,1fr) 34px;column-gap:6px}
  .au-ic[data-anom="1"] .au-ih,.au-ic[data-anom="1"] .au-row{grid-template-columns:22px minmax(88px,1fr) 72px 72px 60px minmax(124px,1.2fr) 34px}
  .au-ih{padding:8px 16px;border-top:1px solid ${AU_H};background:color-mix(in srgb, var(--ink) 3%, transparent);color:var(--muted);font-size:calc(12.5px * var(--fz));font-weight:600}
  .au-ih span.is-r{text-align:right}
  .au-row{grid-template-areas:"ix nm bk rc un vd rs dw" ". nt nt nt nt nt nt .";align-items:center;padding:10px 16px;row-gap:8px}
  .au-ic[data-anom="1"] .au-row{grid-template-areas:"ix nm bk rc un rs dw" ". nt nt nt nt nt ."}
  .au-row > .au-dw{position:static;grid-area:dw}
  .au-ix{display:block;grid-area:ix}
  .au-nm{padding-right:0}
  .au-nm .audit-item-name{font-size:calc(15px * var(--fz))}
  .au-un,.au-un.is-fix{display:block;color:var(--muted);font-size:calc(14px * var(--fz))}
  .au-un.is-fix .au-ql{display:none}
  .au-un.is-fix .au-in{padding:0 4px;text-align:center;font-size:calc(12.5px * var(--fz))}
  .au-vd .au-sgb{height:34px;padding:0 14px}
  .au-vd .au-seg{display:flex}
}

/* ---- 填寫頁右側：金庫＋備註＋送出 ---- */
.au-vr{display:flex;flex-direction:column;gap:8px}
.au-vr .au-vl{font-size:calc(15px * var(--fz));font-weight:600}
.au-vr .au-vl.is-sub{font-size:calc(13px * var(--fz));font-weight:400;color:var(--muted)}
.au-vr .au-seg{align-self:stretch}
.au-vr .au-sgb{height:40px}
.au-sub{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 12px;padding:12px 16px;border-top:1px solid ${AU_H}}
.au-sub-t{flex:1 1 130px;min-width:0;font-size:calc(14px * var(--fz));color:var(--muted)}
.au-sub-t b{color:var(--ink);font-weight:600}
.au-sub-t small{display:block;font-size:calc(12.5px * var(--fz))}
.au-sub-b{display:flex;gap:8px;flex:0 0 auto}
.au-sub .btn{height:44px;padding:0 22px;white-space:nowrap}

/* ---- 草稿一覽（黃色）：一列一份，丟棄收進「⋯」 ---- */
.au-dr{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 16px;border-top:1px solid ${AU_WARN_LINE}}
.au-dr .audit-draft-resume{flex:1 1 0;min-width:0;height:auto;min-height:40px;padding:6px 0;border:0;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.au-dr .audit-draft-resume:hover{text-decoration:underline}

/* ---- 報告 ---- */
.au-rep{display:flex;flex-direction:column;gap:16px;padding:16px 18px 20px}
.au-rep h3{margin:0;font-size:calc(18px * var(--fz))}
.au-rep h4{margin:0 0 6px;font-size:calc(15px * var(--fz))}
.au-rep .report-header{display:flex;flex-wrap:wrap;align-items:flex-start;gap:4px 16px}
.au-rep .report-header > h3{flex:1 1 220px}
.au-rep .report-meta{margin:0;flex:1 1 100%;order:3;color:var(--muted);font-size:calc(13.5px * var(--fz))}
.au-rep .report-rate{display:flex;align-items:baseline;gap:6px;color:var(--muted);font-size:calc(14px * var(--fz))}
.au-rep .report-rate .tag{font-size:calc(20px * var(--fz));padding:2px 12px;font-weight:700}
.au-rep .report-empty{flex:1 1 100%;order:4;margin:0;padding:28px 0 12px;text-align:center;font-size:calc(15px * var(--fz));color:var(--muted)}
.au-rep .report-rest{margin:0;font-size:calc(15px * var(--fz));font-weight:600}
.au-rep .table-wrap{overflow-x:auto}
.au-rep .report-vault-table th{width:22%}
.au-rep .report-vault-table tbody tr:last-child th{border-bottom:0}
.au-rep .report-vault-table tbody tr:hover{background:none}
.au-rep .anomaly-lines{display:flex;flex-direction:column;gap:4px}
.au-rep .anomaly-line{padding:6px 10px;border-radius:8px;background:var(--danger-light);font-size:calc(14px * var(--fz));overflow-wrap:anywhere}
.au-rep .report-note p{margin:0;font-size:calc(14.5px * var(--fz));overflow-wrap:anywhere}
.au-fold{border:1px solid ${AU_H};border-radius:12px;overflow:hidden}
.au-fold-h{display:flex;align-items:center;gap:12px;padding:12px 14px}
.au-fold-t{flex:1 1 auto;font-weight:600;font-size:calc(15px * var(--fz));color:var(--ok)}
.au-fold:not([data-open="1"]) .au-fold-body{display:none}
.au-fold-body{border-top:1px solid ${AU_H}}
.au-fold-body .table-wrap{margin:0}
@media print{
  .au-root .au-fold .au-fold-body{display:block!important}
  .au-root .au-fold-btn{display:none!important}
  .au-root .au-bar{display:none!important}
}

/* ---- 異常分析 ---- */
.au-rank{width:100%;border-collapse:collapse}
.au-rank th{padding:8px 16px;text-align:left;font-size:calc(12.5px * var(--fz));font-weight:600;color:var(--muted);border-bottom:1px solid ${AU_H};white-space:nowrap}
.au-rank td{padding:12px 16px;border-top:1px solid ${AU_H};vertical-align:middle;overflow-wrap:anywhere}
.au-rank tbody tr:first-child td{border-top:0}
.au-rank .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.au-rank th.num{text-align:right}
.au-rank th.num:first-child{text-align:left}
.au-rank td.is-big{width:84px;font-size:calc(26px * var(--fz));font-weight:800;line-height:1;color:var(--danger)}
.au-rank td.is-big::after{content:" 次";font-size:calc(13px * var(--fz));font-weight:500;color:var(--muted)}
.au-rank td.is-big small{margin-left:2px;font-size:calc(13px * var(--fz));font-weight:500;color:var(--muted)}
.au-rank td b{font-size:calc(15px * var(--fz))}
.au-rank .an-muted{font-size:calc(12.5px * var(--fz));color:var(--muted)}
.au-rank td.is-rk{width:36px;color:var(--muted);font-variant-numeric:tabular-nums}
.au-rank.is-sm td,.au-rank.is-sm th{padding-left:12px;padding-right:12px}

.an-range{flex-wrap:nowrap}
.an-range .au-selw{flex:1 1 0;min-width:0;max-width:220px}
.an-range .au-sel{width:100%}

/* ---- 門市管理 ---- */
.au-newst{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:0 16px 12px}
.au-newst .au-in{flex:1 1 200px;width:auto}
.au-newst .btn{height:40px;white-space:nowrap}
.au-stl{width:100%;border-collapse:collapse}
.au-stl td{padding:6px 8px 6px 16px;border-top:1px solid ${AU_H};vertical-align:middle}
.au-stl tr:first-child td{border-top:0}
.au-stl td.is-act{width:52px;padding-left:0;padding-right:8px;text-align:right}
.au-stl td .tag{margin-left:8px}
.au-stl .au-stn{font-size:calc(15px * var(--fz));font-weight:600;overflow-wrap:anywhere}
.au-stl tr.is-off .au-stn{color:var(--muted)}

@media (max-width:860px){
  .au-root.au-fill{padding-bottom:84px}
  .au-bar .au-draft-t{display:none}
  .au-sub-t .au-sub-d{display:block}
  .au-in{font-size:calc(16px * var(--fz))}
  .au-sub{position:fixed;left:0;right:0;bottom:var(--au-nav, calc(var(--bottom-nav-h, 56px) + 9px + env(safe-area-inset-bottom, 0px)));z-index:25;padding:10px 16px;border-top:1px solid var(--line);background:var(--card);box-shadow:0 -4px 14px rgba(0,0,0,.08)}
  .au-card .au-sub{border-radius:0}
  .au-menu{min-width:168px}
  .au-mi{height:46px}
  .au-dots{width:40px;height:40px}
  .au-rep{padding:14px 14px 18px}
  .au-rank td,.au-rank th{padding-left:12px;padding-right:12px}
}
`;

/**
 * 手機固定送出列要貼在平台底部分頁列（.m-tabs）上面：平台沒有給分頁列高度的變數（--bottom-nav-h 只有提示訊息在用、
 * 實際高度會跟「字體」倍率與 iPhone 底部安全區變），所以量 .m-tabs 的實際高度寫到根節點的 --au-nav，視窗大小或分頁列高度變了就重量。
 * 量不到（電腦版沒有分頁列、測試環境沒有 DOM）就不設，CSS 用 --bottom-nav-h 的預設值。回傳拆掉監聽的函式。
 */
export function auTrackBottomNav(rootEl) {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return () => {};
  if (!rootEl || !rootEl.style || typeof rootEl.style.setProperty !== 'function') return () => {};
  const tabs = document.querySelector('.m-tabs');
  function apply() {
    // 倍率不是整數時分頁列高度帶小數（例 69.6），用實際矩形量才不會差半格
    const rect = tabs && typeof tabs.getBoundingClientRect === 'function' ? tabs.getBoundingClientRect() : null;
    const h = (rect && rect.height) || (tabs && tabs.offsetHeight) || 0;
    if (h) rootEl.style.setProperty('--au-nav', Math.round(h * 100) / 100 + 'px');
    else if (typeof rootEl.style.removeProperty === 'function') rootEl.style.removeProperty('--au-nav');
  }
  apply();
  const hasWin = typeof window !== 'undefined' && window && typeof window.addEventListener === 'function';
  if (hasWin) window.addEventListener('resize', apply);
  let ro = null;
  if (tabs && typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(apply);
    ro.observe(tabs);
  }
  return function stop() {
    if (hasWin && typeof window.removeEventListener === 'function') window.removeEventListener('resize', apply);
    if (ro) ro.disconnect();
  };
}

/** 填寫頁／報告／分析／門市管理要放進畫面根節點的樣式文字（基礎＋第 2 批）。 */
export function auFormStyleText() {
  return AU_CSS + AU_CSS_FORM;
}

/**
 * 兩段按鈕。opts: { group, options:[{value, label, tone:'ok'|'bad'|''}], current, onPick(value), btnClass, block, attrs }
 * 每顆鈕帶 data-group／data-value、選中時多一個 active（舊測試認這個）與 aria-pressed。
 */
export function auSeg(opts) {
  const wrap = auEl('div', Object.assign({
    class: 'au-seg' + (opts.block ? ' is-block' : '') + (opts.wrapClass ? ' ' + opts.wrapClass : ''),
    role: 'group'
  }, opts.group ? { 'data-group': opts.group } : {}, opts.attrs || {}));
  opts.options.forEach((o) => {
    const on = opts.current === o.value;
    const attrs = {
      type: 'button',
      class: ['au-sgb', opts.btnClass, on ? 'is-on' : '', on && o.tone ? 'is-' + o.tone : '', on ? 'active' : ''].filter(Boolean).join(' '),
      'data-value': o.value,
      'aria-pressed': on ? 'true' : 'false',
      text: o.label || o.value
    };
    if (opts.group) attrs['data-group'] = opts.group;
    if (o.attrs) Object.keys(o.attrs).forEach((k) => { attrs[k] = o.attrs[k]; });
    const btn = auEl('button', attrs);
    btn.addEventListener('click', () => { if (opts.onPick) opts.onPick(o.value); });
    wrap.appendChild(btn);
  });
  return wrap;
}

let auOpenMenu = null;

/** 關掉目前展開的「⋯」選單（換畫面、重畫清單、卸載時呼叫；沒有展開就什麼都不做）。 */
export function auCloseMenus() {
  if (auOpenMenu) auOpenMenu.close();
}

/**
 * 「⋯」選單。opts: { label（螢幕閱讀器用）, btnClass, items:[{text, cls, danger, attrs, onClick}] }
 * 選項一開始就在畫面結構裡（hidden），舊的 class／data 屬性照舊掛在選項上；點「⋯」才展開。
 * 回傳 { el, btn, menu, items, close }。
 */
export function auMenu(opts) {
  const btn = auEl('button', {
    type: 'button', class: 'au-dots' + (opts.btnClass ? ' ' + opts.btnClass : ''), 'aria-label': opts.label || '更多動作',
    'aria-haspopup': 'menu', 'aria-expanded': 'false', text: '⋯'
  });
  const menu = auEl('div', { class: 'au-menu', role: 'menu', hidden: true });
  const wrap = auEl('span', { class: 'au-dw' }, [btn, menu]);
  const itemEls = [];
  let isOpen = false;

  function onDocClick(e) {
    if (!wrap.contains(e.target)) close();
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      close();
      if (btn.focus) btn.focus();
    }
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onKey);
    if (auOpenMenu && auOpenMenu.wrap === wrap) auOpenMenu = null;
  }
  function open() {
    if (auOpenMenu && auOpenMenu.wrap !== wrap) auOpenMenu.close();
    isOpen = true;
    menu.hidden = false;
    menu.className = 'au-menu';
    btn.setAttribute('aria-expanded', 'true');
    if (typeof btn.getBoundingClientRect === 'function' && typeof window !== 'undefined') {
      const r = btn.getBoundingClientRect();
      const need = opts.items.length * 44 + 20;
      if (r.bottom + need > window.innerHeight - 76 && r.top > need) menu.className = 'au-menu is-up';
    }
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKey);
    auOpenMenu = { wrap, close };
    const first = itemEls[0];
    if (first && first.focus) first.focus();
  }

  btn.addEventListener('click', () => { if (isOpen) close(); else open(); });
  opts.items.forEach((it) => {
    const attrs = Object.assign({
      type: 'button', role: 'menuitem', class: 'au-mi' + (it.danger ? ' is-danger' : '') + (it.cls ? ' ' + it.cls : ''), text: it.text
    }, it.attrs || {});
    const node = auEl('button', attrs);
    node.addEventListener('click', (e) => { close(); if (it.onClick) it.onClick(e); });
    itemEls.push(node);
    menu.appendChild(node);
  });
  return { el: wrap, btn, menu, items: itemEls, close };
}

/**
 * 可展開的一句話（例：「20 項全部合格」→ 展開看明細）。body 一直在畫面結構裡（只是藏起來），列印時一律展開。
 * opts: { text, body（節點）, openText, closeText }
 */
export function auFold(opts) {
  const btn = auEl('button', {
    type: 'button', class: 'au-link au-fold-btn', 'data-act': 'fold-toggle', 'aria-expanded': 'false', text: opts.openText || '展開明細 ▾'
  });
  const bodyEl = auEl('div', { class: 'au-fold-body' }, [opts.body]);
  const wrap = auEl('div', { class: 'au-fold', 'data-role': 'au-fold', 'data-open': '0' }, [
    auEl('div', { class: 'au-fold-h' }, [auEl('span', { class: 'au-fold-t', text: opts.text }), btn]),
    bodyEl
  ]);
  btn.addEventListener('click', () => {
    const open = wrap.getAttribute('data-open') !== '1';
    wrap.setAttribute('data-open', open ? '1' : '0');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.textContent = open ? (opts.closeText || '收起 ▴') : (opts.openText || '展開明細 ▾');
  });
  return wrap;
}

/**
 * 總覽畫面的骨架（工具列、摘要格、黃色區塊、12 個月表、手機清單）。資料由呼叫端算好用 setModel() 餵進來。
 *
 * cfg: {
 *   canWrite, years:[…], yearId（年份下拉 id）, startId（開始稽核鈕 id）, markId（「標記其他月份不抽查」連結 id；不給＝沒有這個功能）,
 *   rateKey, restText（這個狀態在格子裡的字樣：不抽查／輪休）, doneVerb（還沒「抽查」／「稽核」）, tierOf(rate)→'a'|'b'|'c'|'d'|'',
 *   note（表格下面的說明；不給就沒有）, hasRest（有沒有「本月不抽查」按鈕）, restLabel（那顆按鈕的字；不給＝本月不抽查）,
 *   on: { year(y)、start()、startStore(code, month)、restStore(code, month)、cancelRest(code, month)、cell(code, month)、markOther() }
 * }
 * model: { year, thisMonth（'YYYY-MM'｜null）, stores（已排序）, records, kpis:[{k, v, unit, sub, bad}], pending:[{code, name, sub}],
 *   resting?:[{code, name}]（本月標成不做的店，列出來可按「取消」；不給就沒有這一塊） }
 * 回傳 { el, top（給呼叫端放自己的對話框卡片）, setModel, getYear, destroy }
 */
export function createOverviewShell(root, ctx, cfg) {
  const on = cfg.on || {};
  let year = cfg.defaultYear && cfg.years.indexOf(cfg.defaultYear) !== -1 ? cfg.defaultYear : cfg.years[0];
  let model = null;
  let expanded = false;
  const PEND_MAX = 5;

  const styleEl = auEl('style', { text: AU_CSS });
  const wrapEl = auEl('div', { class: 'au-root', 'data-role': 'au-root' });

  // ---- 工具列 ----
  const yearSelect = auEl('select', { id: cfg.yearId, class: 'au-sel', 'aria-label': '年份' });
  cfg.years.forEach((y) => yearSelect.appendChild(auEl('option', { value: y, text: y + ' 年' })));
  yearSelect.value = year;
  const bar = auEl('div', { class: 'overview-toolbar au-bar' }, [
    auEl('span', { class: 'au-selw' }, [yearSelect]),
    auEl('span', { class: 'au-sp' })
  ]);
  let startBtn = null;
  // 「標記其他月份不抽查」小連結放在工具列（年份旁、開始稽核鈕左邊）：不放表格下方，免得被驗證失敗的浮動提示蓋住
  let markBtn = null;
  if (cfg.canWrite && cfg.markId) {
    markBtn = auEl('button', { type: 'button', id: cfg.markId, class: 'au-link au-mark', text: '標記其他月份不抽查' });
    bar.appendChild(markBtn);
  }
  if (cfg.canWrite) {
    startBtn = auEl('button', { type: 'button', id: cfg.startId, class: 'btn btn-primary au-add', text: '開始稽核' });
    bar.appendChild(startBtn);
  }

  const top = auEl('div', { 'data-role': 'au-top' });
  const kpiHost = auEl('div', { class: 'au-card au-kpis', 'data-role': 'au-kpis' });
  const pendHost = auEl('div', { 'data-role': 'au-pend' });
  const restHost = auEl('div', { 'data-role': 'au-rest' });

  // ---- 12 個月表 ----
  const theadEl = auEl('thead');
  const tbodyEl = auEl('tbody');
  const table = auEl('table', { class: 'overview-grid au-grid' }, [theadEl, tbodyEl]);
  const wrap = auEl('div', { class: 'overview-grid-wrap au-wrap' }, [table]);
  const gridTitle = auEl('span', { text: '' });
  const backBtn = auEl('button', { type: 'button', class: 'au-link au-back', 'data-act': 'hide-full', text: '‹ 回本月' });
  const legend = auEl('div', { class: 'au-legend' });
  [['t-a', '95 以上'], ['t-b', '90–94'], ['t-c', '80–89'], ['t-d', '未滿 80'], ['is-miss', '本月還沒做']].forEach((p) => {
    const sw = auEl('i', { class: p[0] });
    const item = auEl('span', {}, [sw, auEl('span', { text: p[1] })]);
    legend.appendChild(item);
  });
  legend.appendChild(auEl('span', { text: '點任一格看那個月的報告' }));
  const gridCard = auEl('div', { class: 'au-card au-gridcard', 'data-role': 'au-grid' }, [
    auEl('div', { class: 'au-ct' }, [gridTitle, backBtn]),
    wrap,
    legend
  ].concat(cfg.note ? [auEl('p', { class: 'field-hint au-note', text: cfg.note })] : []));

  // ---- 手機：本月各店一列一家 ----
  const mobTitle = auEl('span', { text: '' });
  const fullBtn = auEl('button', { type: 'button', class: 'au-link', 'data-act': 'show-full', text: '看全年 ›' });
  const mobList = auEl('div', { 'data-role': 'au-mlist' });
  const mobCard = auEl('div', { class: 'au-card au-mob', 'data-role': 'au-mob' }, [
    auEl('div', { class: 'au-mh' }, [mobTitle, fullBtn]),
    mobList
  ]);

  // ---- 手機版（2026-12-23）：現況句子、點一列就做、不抽查連結、追蹤清單 ----
  // 只在手機寬度（≤860px）才放進畫面：電腦版的 DOM 維持原樣（藏起來的重複店名會讓電腦版照文字找元素時找錯）。
  const narrowMq = typeof window !== 'undefined' && window && typeof window.matchMedia === 'function'
    ? window.matchMedia('(max-width: 860px)') : null;
  const isNarrow = () => !!(narrowMq && narrowMq.matches);
  const mTitle = auEl('h2', { class: 'au-mtitle', text: '讀取中…' });
  const mSub = auEl('p', { class: 'au-msub', hidden: true });
  const mHead = auEl('div', { class: 'au-m au-mhead', 'data-role': 'au-mhead', 'aria-live': 'polite' }, [mTitle, mSub]);
  const mTodo = auEl('div', { class: 'au-m', 'data-role': 'au-mtodo', hidden: true });
  const mMark = cfg.canWrite && cfg.hasRest
    ? auEl('button', { type: 'button', class: 'au-m au-mmark', 'data-act': 'm-mark', text: '標記' + (cfg.restLabel || '本月不抽查'), hidden: true })
    : null;
  const mTrack = auEl('div', { class: 'au-m', 'data-role': 'au-mtrack', hidden: true });
  const mMore = auEl('div', { class: 'au-m au-mmore', text: '本月結果與全年', hidden: true });
  const onMMark = () => { if (on.markThis) on.markThis(); };
  if (mMark) mMark.addEventListener('click', onMMark);

  const mNodes = [mHead, mTodo, mMark, mTrack, mMore].filter(Boolean);

  [bar, top, kpiHost, pendHost, restHost, mobCard, gridCard].forEach((n) => { if (n) wrapEl.appendChild(n); });
  root.appendChild(styleEl);
  root.appendChild(wrapEl);

  /** 依目前寬度放進或拿掉手機節點（轉橫、拉視窗跨過 860px 時也會跟著換）。 */
  function syncMobileNodes() {
    const narrow = isNarrow();
    mNodes.forEach((n) => {
      if (narrow && n.parentNode !== wrapEl) {
        if (typeof wrapEl.insertBefore === 'function') wrapEl.insertBefore(n, bar);
        else wrapEl.appendChild(n);
      } else if (!narrow && n.parentNode === wrapEl) wrapEl.removeChild(n);
    });
    if (narrow) renderMobileTop();
    if (model) renderResting(); // 清單講哪一個月跟寬度有關，跨過 860px 要重畫
  }
  const onMqChange = () => syncMobileNodes();
  if (narrowMq && typeof narrowMq.addEventListener === 'function') narrowMq.addEventListener('change', onMqChange);
  syncMobileNodes();

  // ============================================================
  // 渲染
  // ============================================================

  function recMap() {
    const m = {};
    ((model && model.records) || []).forEach((r) => { m[r.record_key] = r; });
    return m;
  }

  function scoreSpan(rate) {
    return auEl('span', { class: 'au-sc t-' + (cfg.tierOf(rate) || 'c'), text: rate + '%' });
  }

  function renderKpis() {
    auClear(kpiHost);
    (model.kpis || []).forEach((c) => {
      const v = auEl('div', { class: 'au-v' + (c.bad ? ' is-bad' : ''), text: c.v });
      if (c.unit) v.appendChild(auEl('small', { text: c.unit }));
      kpiHost.appendChild(auEl('div', { class: 'au-kpi' }, [
        auEl('div', { class: 'au-k', text: c.k }), v, auEl('div', { class: 'au-s', text: c.sub || '' })
      ]));
    });
  }

  function renderPending() {
    auClear(pendHost);
    const list = model.pending || [];
    if (!model.thisMonth || !list.length) return; // 全部做完（或看不出本月）時整塊不顯示
    const shown = expanded ? list : list.slice(0, PEND_MAX);
    const card = auEl('div', { class: 'au-pend', 'data-role': 'au-pending' }, [
      auEl('div', { class: 'au-pt', text: Number(model.thisMonth.slice(5)) + ' 月還沒' + cfg.doneVerb + ' ' + list.length + ' 家' })
    ]);
    shown.forEach((p) => {
      const btns = [];
      if (cfg.canWrite) {
        if (cfg.hasRest) {
          const rest = auEl('button', {
            type: 'button', class: 'btn btn-secondary', 'data-act': 'rest-store', 'data-store': p.code, text: cfg.restLabel || '本月不抽查'
          });
          rest.addEventListener('click', () => { if (on.restStore) on.restStore(p.code, model.thisMonth); });
          btns.push(rest);
        }
        const go = auEl('button', {
          type: 'button', class: 'btn btn-primary', 'data-act': 'start-store', 'data-store': p.code, 'data-month': model.thisMonth, text: '開始稽核'
        });
        go.addEventListener('click', () => { if (on.startStore) on.startStore(p.code, model.thisMonth); });
        btns.push(go);
      }
      card.appendChild(auEl('div', { class: 'au-pi', 'data-store': p.code }, [
        auEl('div', { class: 'au-pw' }, [auEl('b', { text: p.name }), auEl('span', { class: 'au-ps', text: p.sub || '' })]),
        btns.length ? auEl('div', { class: 'au-pb' }, btns) : null
      ]));
    });
    if (list.length > PEND_MAX) {
      const more = auEl('button', {
        type: 'button', class: 'au-pmore', 'data-act': 'pending-more',
        text: expanded ? '收起' : '還有 ' + (list.length - PEND_MAX) + ' 家，看全部'
      });
      more.addEventListener('click', () => { expanded = !expanded; renderPending(); });
      card.appendChild(more);
    }
    pendHost.appendChild(card);
  }

  // 本月標成不做的店（目前只有營運稽核給 model.resting）：列出來，有寫入權限的人可按「取消」
  function renderResting() {
    auClear(restHost);
    // 手機一律講「現在這個月」（同第一句，不受年份下拉影響）；電腦版跟著年份下拉
    const mob = isNarrow() && model.mobile && model.mobile.resting ? model.mobile : null;
    const list = mob ? mob.resting : (model.resting || []);
    const month = mob ? mob.month : model.thisMonth;
    if (!month || !list.length) return;
    const card = auEl('div', { class: 'au-card au-resting', 'data-role': 'au-resting' }, [
      auEl('div', { class: 'au-ct', text: cfg.restText + ' ' + list.length + ' 家' })
    ]);
    list.forEach((s) => {
      let btn = null;
      if (cfg.canWrite) {
        btn = auEl('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'cancel-rest', 'data-store': s.code, text: '取消' });
        btn.addEventListener('click', () => { if (on.cancelRest) on.cancelRest(s.code, month); });
      }
      card.appendChild(auEl('div', { class: 'au-mr', 'data-store': s.code }, [
        auEl('div', { class: 'au-mn' }, [auEl('b', { text: s.name })]),
        btn
      ]));
    });
    restHost.appendChild(card);
  }

  function buildCell(store, mm, map) {
    const month = year + '-' + mm;
    const rec = map[store.code + '_' + month];
    const td = document.createElement('td');
    td.className = 'grid-cell';
    td.setAttribute('data-store', store.code);
    td.setAttribute('data-month', month);
    if (rec && rec.status === '已稽核') {
      td.setAttribute('data-clickable', '1');
      td.appendChild(scoreSpan(rec[cfg.rateKey]));
      td.addEventListener('click', () => { if (on.cell) on.cell(store.code, month); });
    } else if (rec && rec.status === '輪休') {
      td.className = 'grid-cell is-mute';
      td.textContent = cfg.restText;
    } else if (model.thisMonth && month === model.thisMonth) {
      td.appendChild(auEl('span', { class: 'au-sc is-miss', text: '未做' }));
    } else {
      td.className = 'grid-cell is-mute';
      td.textContent = '—';
    }
    return td;
  }

  function renderGrid() {
    const map = recMap();
    gridTitle.textContent = year + ' 年各店分數';
    auClear(theadEl);
    const head = [auEl('th', { text: '門市' })];
    for (let m = 1; m <= 12; m++) {
      const isNow = model.thisMonth === year + '-' + auPad2(m);
      head.push(auEl('th', { class: isNow ? 'is-now' : '', text: m + ' 月' }));
    }
    theadEl.appendChild(auEl('tr', {}, head));
    auClear(tbodyEl);
    (model.stores || []).forEach((store) => {
      const cells = [];
      for (let m = 1; m <= 12; m++) cells.push(buildCell(store, auPad2(m), map));
      tbodyEl.appendChild(auEl('tr', {}, [auEl('th', { text: store.name })].concat(cells)));
    });
  }

  function renderMobile() {
    auClear(mobList);
    const map = recMap();
    const month = model.thisMonth;
    mobTitle.textContent = month ? Number(month.slice(5)) + ' 月' : '各店';
    (model.stores || []).forEach((store) => {
      const rec = month ? map[store.code + '_' + month] : null;
      const prevKey = model.prevMonth ? store.code + '_' + model.prevMonth : '';
      const prev = prevKey ? map[prevKey] : null;
      let value;
      let clickable = false;
      if (rec && rec.status === '已稽核') { value = scoreSpan(rec[cfg.rateKey]); clickable = true; }
      else if (rec && rec.status === '輪休') value = auEl('span', { class: 'au-sc is-mute', text: cfg.restText });
      else if (month) value = auEl('span', { class: 'au-sc is-miss', text: '未做' });
      else value = auEl('span', { class: 'au-sc is-mute', text: '—' });
      const sub = prev && prev.status === '已稽核' ? '上個月 ' + prev[cfg.rateKey] : '';
      const row = auEl('div', {
        class: 'au-mr', 'data-role': 'au-mrow', 'data-store': store.code, 'data-month': month || '', 'data-clickable': clickable ? '1' : null
      }, [
        auEl('div', { class: 'au-mn' }, [auEl('b', { text: store.name }), sub ? auEl('span', { text: sub }) : null]),
        auEl('div', { class: 'au-mv' }, [value])
      ]);
      if (clickable) row.addEventListener('click', () => { if (on.cell) on.cell(store.code, month); });
      mobList.appendChild(row);
    });
  }

  function setHead(title, sub) {
    mTitle.textContent = title;
    mSub.textContent = sub || '';
    mSub.hidden = !sub;
  }

  /** 手機清單的一列：有 onClick 就是按鈕（帶右箭頭），沒有就只是一列字。 */
  function mRow(main, sub, attrs, onClick) {
    const node = auEl(onClick ? 'button' : 'div', Object.assign({ class: 'au-mrowb' }, onClick ? { type: 'button' } : {}, attrs), [
      auEl('span', { class: 'au-mtx' }, [auEl('b', { text: main }), auEl('span', { text: sub })]),
      onClick ? auEl('i', { class: 'au-chev', 'aria-hidden': 'true' }) : null
    ]);
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  function mSection(host, label, rows) {
    auClear(host);
    host.hidden = !rows.length;
    if (!rows.length) return;
    host.appendChild(auEl('div', { class: 'au-mlab', text: label }));
    host.appendChild(auEl('div', { class: 'au-mlist' }, rows));
  }

  function renderMobileTop() {
    const m = model && model.mobile;
    if (!m || !isNarrow()) return;
    setHead(m.title, m.sub);
    mSection(mTodo, m.todoLabel, (m.rows || []).map((r) => {
      let click = null;
      if (r.act === 'fill') click = () => { if (on.startStore) on.startStore(r.code, r.month); };
      else if (r.act === 'report') click = () => { if (on.cell) on.cell(r.code, r.month); };
      return mRow(r.name, r.sub, { 'data-store': r.code, 'data-act': r.act ? 'm-' + r.act : null }, click);
    }));
    if (mMark) mMark.hidden = !(m.rows || []).length;
    const track = m.track || [];
    mSection(mTrack, '追蹤未完成（' + track.length + ' 項）', track.map((t) =>
      mRow(t.text, t.sub, { 'data-store': t.store, 'data-act': 'm-track' }, () => { if (on.cell) on.cell(t.store, t.month); })));
    mMore.hidden = false;
  }

  function render() {
    if (!model) return;
    wrapEl.setAttribute('data-ready', '1');
    renderMobileTop();
    renderKpis();
    renderPending();
    renderResting();
    renderGrid();
    renderMobile();
  }

  // ============================================================
  // 事件
  // ============================================================

  function onYearChange() {
    year = yearSelect.value;
    if (on.year) on.year(year);
  }
  function onStart() { if (on.start) on.start(); }
  function onMark() { if (on.markOther) on.markOther(); }
  function onShowFull() { wrapEl.setAttribute('data-full', '1'); }
  function onHideFull() { wrapEl.removeAttribute('data-full'); }

  yearSelect.addEventListener('change', onYearChange);
  if (startBtn) startBtn.addEventListener('click', onStart);
  if (markBtn) markBtn.addEventListener('click', onMark);
  fullBtn.addEventListener('click', onShowFull);
  backBtn.addEventListener('click', onHideFull);

  return {
    el: wrapEl,
    top,
    getYear: () => year,
    setYear(y) {
      if (cfg.years.indexOf(y) === -1) return;
      yearSelect.value = y;
      onYearChange();
    },
    setModel(m) { model = m; render(); },
    /** 手機第一句：還沒有資料（讀取中／讀不到）時如實寫，不可當成 0 家。 */
    setStatus(title, sub) { if (!model) setHead(title, sub); },
    destroy() {
      yearSelect.removeEventListener('change', onYearChange);
      if (startBtn) startBtn.removeEventListener('click', onStart);
      if (markBtn) markBtn.removeEventListener('click', onMark);
      if (mMark) mMark.removeEventListener('click', onMMark);
      if (narrowMq && typeof narrowMq.removeEventListener === 'function') narrowMq.removeEventListener('change', onMqChange);
      fullBtn.removeEventListener('click', onShowFull);
      backBtn.removeEventListener('click', onHideFull);
      if (wrapEl.parentNode) wrapEl.parentNode.removeChild(wrapEl);
      if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
    }
  };
}
