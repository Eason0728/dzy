/**
 * modules/dorm/index.js — 宿舍合約模組本體（T3-2）
 *
 * 正本規格：docs/spec.md §4.6（模組本體 mount/unmount/badge/onRoute）、§4.7（ctx，
 * 含 viewId／同一個 ctx 物件原地更新的規則）。做法照抄已驗收的 modules/audit-stock/index.js
 * （殼只在「換模組」時呼叫 mount/unmount，同模組內切分頁改叫 onRoute(ctx)；用 ctx.viewId
 * 分派到對應分頁的 mount 函式；沒有 mounter 的分頁顯示「此分頁尚未完成」佔位卡片，不崩潰）。
 *
 * 三個分頁都已接線（2026-08-17 補）：T3-2 建骨架時只有 list，create／handover 由平行任務
 * 實作完成（T3-3／T3-4，各自的 node 測試直接 import 畫面檔所以全綠），但沒人回頭把
 * mounter 接進本表——實際點開那兩個分頁只會看到「此分頁尚未完成」佔位卡片。
 * 這正是「跨層接縫測試抓不到」的典型案例，e2e ⑥（建單→點交流程）現在會守住這條。
 * renderView() 對任何不在表裡的 viewId 仍回退到佔位卡片，不崩潰。
 *
 * 【模組層狀態（做法照 audit-stock，見它的 index.js 檔頭說明）】
 * list 本身不需要跨分頁記住任何東西，但還是比照 audit-stock 建立這一份 moduleState／
 * moduleStateApi：切分頁（onRoute）不重置，只有離開模組（unmount）才清空。這是為了讓
 * 之後接手 create／handover 的平行任務有現成的地方可以放「剛建好的合約」「上次選的房間」
 * 之類要在分頁間傳遞的狀態，不必另外重刻一套一樣的機制；多傳一個參數給用不到它的
 * mountList 也沒有副作用（JS 忽略多餘參數，同 audit-stock 的 overview.js／my.js 現況）。
 *
 * 【badge()：30 天內到期的「在住」合約數】
 * 不定期（月租制）的合約不看 term_end，一律不算；同仁已確認續租（且沒標記終止）的也不算，alerts() 同樣不列。
 * 資料來源是已驗收、唯讀的 api.js（listContracts），不自己呼叫 ctx.api.call、不重刻一份
 * 資料層。算不出來（後端失敗、格式不符、fmt 算不出日期字串）一律回 null，絕不讓首頁壞掉
 * （spec §4.6）；逾時上限由平台殼負責（5 秒），這裡不必自己加計時器。
 * 判斷「30 天內到期」用 ctx.fmt.date() 把今天／30 天後都轉成 'YYYY-MM-DD' 字串，跟
 * 合約的 term_end 字串直接比大小（YYYY-MM-DD 格式天生可以照字串序排序），不用 Date
 * 物件相減——理由同 platform/fmt.js 檔頭：這是台灣營運資料，經 ctx.fmt 統一轉換能避開
 * 執行環境時區不是台北時所造成的偏移。
 */
'use strict';

import { mountList, isIndefinite, readRenewStatus, renewConfirmedAt } from './views/list.js';
import { mountCreate } from './views/create.js';
import { mountHandover } from './views/handover.js';
import { listContracts } from './api.js';

const VIEW_MOUNTERS = {
  list: mountList,
  create: mountCreate,
  handover: mountHandover
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DUE_SOON_DAYS = 30;

/**
 * 執行長、總經理、董事長不收宿舍到期提醒（2027-01-01 Eason；看合約清單照舊）。只看主要職稱：三位都有 dorm.write、兩位兼人資部，不能拿這兩項當例外。
 * 職稱讀不到或太慢 → 照舊顯示（寧可多顯示，不可讓處理的人漏看）。跟清單同時讀：接在清單後面讀，加起來會超過首頁每個模組 5 秒的期限。
 */
const NO_ALERT_TITLES = ['ceo', 'gm', 'chair'];
const SIDE_READ_TIMEOUT_MS = 3500;   // 清單以外的附帶讀取（職稱、確認續租）等多久就放棄

/** 等不到就給 fallback：附帶讀取不能拖掉首頁每個模組 5 秒的期限。 */
async function within(promise, fallback) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((res) => { timer = setTimeout(res, SIDE_READ_TIMEOUT_MS, fallback); })]);
  } finally { clearTimeout(timer); }
}

async function skipAlerts(ctx) {
  if (typeof ctx.titleCode !== 'function') return false;   // 舊殼快取
  try {
    return NO_ALERT_TITLES.includes(await within(ctx.titleCode(), ''));
  } catch (e) { return false; }
}

let currentEl = null;
let currentViewUnmount = null;

// ---- 狀態保留（同 audit-stock 的做法，見檔頭說明）----
let moduleState = {};

const moduleStateApi = {
  get() {
    return moduleState;
  },
  set(patch) {
    moduleState = Object.assign({}, moduleState, patch);
  }
};

function teardownCurrentView() {
  if (typeof currentViewUnmount === 'function') {
    try {
      currentViewUnmount();
    } catch (err) {
      console.error('[dorm] 分頁 unmount 失敗', err);
    }
  }
  currentViewUnmount = null;
}

function renderView(el, ctx) {
  teardownCurrentView();
  while (el.firstChild) el.removeChild(el.firstChild);

  const mounter = VIEW_MOUNTERS[ctx.viewId];
  if (!mounter) {
    const card = document.createElement('div');
    card.className = 'card';
    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = '此分頁尚未完成';
    card.appendChild(title);
    el.appendChild(card);
    return;
  }

  const maybeUnmount = mounter(el, ctx, moduleStateApi);
  currentViewUnmount = typeof maybeUnmount === 'function' ? maybeUnmount : null;
}

/** 30 天內到期、狀態為「在住」、不是不定期、同仁沒有確認續租（或已標記終止）的合約數；任何一步算不出來都回 null，不拋錯。 */
async function computeDueSoonBadge(ctx) {
  try {
    const [res, skip, renew] = await Promise.all([listContracts(ctx), skipAlerts(ctx), within(readRenewStatus(ctx), null)]);
    if (skip) return 0;
    if (!res || res.ok !== true) return null;

    const contracts = res.data && res.data.contracts;
    if (!Array.isArray(contracts)) return null;

    if (!ctx.fmt || typeof ctx.fmt.date !== 'function') return null;
    const todayStr = ctx.fmt.date(new Date());
    const cutoffStr = ctx.fmt.date(new Date(Date.now() + DUE_SOON_DAYS * MS_PER_DAY));
    if (!todayStr || !cutoffStr) return null;

    return contracts.filter((c) => (
      c && c.status === '在住' && !isIndefinite(c.term_no) &&
      typeof c.term_end === 'string' &&
      c.term_end >= todayStr &&
      c.term_end <= cutoffStr &&
      !renewConfirmedAt(c, renew)
    )).length;
  } catch (err) {
    console.error('[dorm] badge() 算不出來，回 null', err);
    return null;
  }
}

/**
 * 首頁「待辦與異常」（spec §4.6 alerts）：
 * 只看「在住」的合約（同仁已確認續租、且沒標記終止的不列）：
 *   - 不定期（月租制）：有標記終止 → warn（搬走時開點交單）；沒有 → 不列
 *   - 已過到期日：有標記終止 → error（開點交單）；沒有 → warn（系統每日檢查會自動轉月租）
 *   - 30 天內到期 → warn（與 badge() 同一個判準）；不退租就自動轉月租，已標記終止的到期開點交單
 * 一份合約一列，依到期日排序；算不出來回 null。執行長、總經理、董事長一律空的（見 skipAlerts）。
 */
async function computeAlerts(ctx) {
  try {
    const [res, skip, renew] = await Promise.all([listContracts(ctx), skipAlerts(ctx), within(readRenewStatus(ctx), null)]);
    if (skip) return [];
    if (!res || res.ok !== true) return null;
    const contracts = res.data && res.data.contracts;
    if (!Array.isArray(contracts)) return null;
    if (!ctx.fmt || typeof ctx.fmt.date !== 'function') return null;
    const todayStr = ctx.fmt.date(new Date());
    const cutoffStr = ctx.fmt.date(new Date(Date.now() + DUE_SOON_DAYS * MS_PER_DAY));
    if (!todayStr || !cutoffStr) return null;

    const who = (c) => [c.name, c.room_bed_display].filter(Boolean).join('（') + (c.room_bed_display && c.name ? '）' : '');
    const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
    return contracts
      .filter((c) => c && c.status === '在住' && (isIndefinite(c.term_no)
        ? Boolean(c.terminate_flag)
        : typeof c.term_end === 'string' && c.term_end && c.term_end <= cutoffStr && !renewConfirmedAt(c, renew)))
      .sort((x, y) => (x.term_end < y.term_end ? -1 : 1))
      .map((c) => {
        const row = (level, msg) => ({ level, text: `${who(c)}：${msg}`, view: 'list' });
        if (isIndefinite(c.term_no)) return row('warn', '已通知終止，搬走時開點交單');
        const end = `合約 ${md(c.term_end)}`;
        if (c.term_end < todayStr) {
          return c.terminate_flag
            ? row('error', `${end} 已到期，請開點交單`)
            : row('warn', `${end} 已期滿，系統會自動轉月租`);
        }
        return row('warn', `${end} 到期，${c.terminate_flag ? '到期請開點交單' : '不退租就自動轉月租'}`);
      });
  } catch (err) {
    console.error('[dorm] alerts() 算不出來，回 null', err);
    return null;
  }
}

export default {
  mount(el, ctx) {
    currentEl = el;
    renderView(el, ctx);
    return function unmount() {
      teardownCurrentView();
      currentEl = null;
      // 離開模組才清掉模組層狀態（同 audit-stock：切分頁不重置，離開模組才清）。
      moduleState = {};
    };
  },
  onRoute(ctx) {
    if (currentEl) renderView(currentEl, ctx);
  },
  badge(ctx) {
    return computeDueSoonBadge(ctx);
  },
  alerts(ctx) {
    return computeAlerts(ctx);
  }
};
