/**
 * modules/storeops/index.js — 營運工具：把營運系統整頁嵌進內容區（iframe），並自動登入。
 * 握手與 return 導回都在 embed.js（與 modules/attendance/embed.js 逐字相同）。
 *
 * 首頁提醒（2026-12-10）：開收班巡檢（營運系統 mala-store-ops PR 500）。
 *   走代轉 ns attendance、action ckAlerts → 營運系統 POST /store/api/svc/att-alerts（body.action='ckAlerts'）。
 *   平台 Auth.gs 比照 reqMine：任何有同仁編號的人只看自己的（subject 由平台決定，瀏覽器送的不採信）。
 *   上游回 {ok, data:{items:[{code,name,kind,level,text}], asOf}}：負責人看自己區域沒做完的、檢查人看等他檢查的、店長看本單位全部。kind：
 *     todo   今天某時段已有人開始勾、這一區還沒做完   → 今天
 *     check  這一區全部處理完、等檢查人按檢查通過     → 今天
 *     missed 昨天（已換日）這一區沒做完               → 已逾期
 *   上游 text 已是完整中文句子（例「開班巡檢：內場還有 1 項沒完成」）照用；一個人有兩個以上單位時前面加店名。
 *   點提醒導到營運工具的「開收班巡檢」分頁（#/storeops/checklist；id 同營運系統 web/js/registry.js）。
 *   安靜原則：功能沒開、沒有提醒、端點失敗、營運系統還沒部署 PR 500（舊伺服器回「不認得的動作」）→ alerts 一律回空陣列。
 *   純函式寫在本檔，不另開檔：多一個 import 就要重產 platform/preload-map.js（平台層檔案）。
 */
'use strict';

import { createEmbed } from './embed.js';

const embed = createEmbed({
  title: '營運工具',
  query: '',
  allowReturn: true,
  tabs: true,   // 營運系統的選單（依人依店、帶待辦數字）畫在管理系統頁頂，2026-10-20
  tip: '用管理系統帳號自動登入；店長與有權限的同仁會看到對應功能'
});

// ============================================================
// 開收班巡檢提醒：純函式
// ============================================================

/** 營運系統 nav 的分頁 id（mala-store-ops web/js/registry.js 的 id: 'checklist'） */
export const CK_VIEW = 'checklist';
const CK_KINDS = { todo: 'today', check: 'today', missed: 'overdue' };
const CK_TEXT_MAX = 120;

/**
 * ctx.api.call('attendance','ckAlerts') 的結果 → 上游 data（{items:[…]}）；ok:false／形狀不對回 null。
 * attendance 是代轉 ns，api.js transformResponse_ 把上游 {ok,data:{items}} 包成 r.data.data.items（同 modules/attendance/alerts.js unwrap）。
 */
export function unwrapCk(r) {
  if (!r || r.ok !== true || !r.data || typeof r.data !== 'object') return null;
  const d = r.data;
  if (Array.isArray(d.items)) return d;
  if (d.data && typeof d.data === 'object' && Array.isArray(d.data.items)) return d.data;
  return null;
}

/** 只留形狀正確的項目：kind 認得、text 是非空字串 */
function ckValidItems(data) {
  if (!data || !Array.isArray(data.items)) return [];
  return data.items.filter((it) => it && typeof it === 'object' && Object.prototype.hasOwnProperty.call(CK_KINDS, it.kind)
    && typeof it.text === 'string' && it.text.trim() !== '');
}

/** 上游 data → alerts() 陣列；讀不到（null）或形狀不對 → []。已逾期（昨天沒做完）排前面，其餘照上游順序。 */
export function toCkAlerts(data) {
  const items = ckValidItems(data);
  const multi = new Set(items.map((it) => (typeof it.code === 'string' ? it.code : ''))).size > 1;
  const out = items.map((it) => {
    const name = typeof it.name === 'string' ? it.name.trim() : '';
    const text = (multi && name ? name + '｜' : '') + it.text.trim();
    return { level: 'warn', text: text.slice(0, CK_TEXT_MAX), view: CK_VIEW, when: CK_KINDS[it.kind] };
  });
  return out.filter((x) => x.when === 'overdue').concat(out.filter((x) => x.when !== 'overdue'));
}

/** 上游 data → 件數；讀不到回 null，讀得到回件數（0＝沒有） */
export function toCkBadge(data) {
  if (!data || !Array.isArray(data.items)) return null;
  return ckValidItems(data).length;
}

// ============================================================
// 開收班巡檢提醒：讀取（首頁一輪裡 badge() 與 alerts() 同時呼叫：同一個帳號 5 秒內共用同一次請求，不打兩次代轉）
// ============================================================
const CK_SHARE_MS = 5000;
let ckShared = null;   // { uid, at, p }

/** 讀巡檢提醒 → 上游 data（{items}）；讀不到（沒權限、沒設定、舊營運系統回「不認得的動作」、斷線、逾時、形狀不對）回 null */
function fetchCk(ctx) {
  const uid = ctx && ctx.user && ctx.user.id ? String(ctx.user.id) : '';
  const now = Date.now();
  if (ckShared && ckShared.uid === uid && now - ckShared.at < CK_SHARE_MS) return ckShared.p;
  const p = Promise.resolve().then(() => ctx.api.call('attendance', 'ckAlerts')).then(unwrapCk, () => null);
  ckShared = { uid, at: now, p };
  return p;
}

/** 測試用：清掉共用中的請求 */
export function __resetCkShare() { ckShared = null; }

export default {
  ...embed,
  // 首頁「要處理的事」、手機「待處理」：讀不到或沒提醒一律回空陣列（安靜，不顯示錯誤列）
  async alerts(ctx) {
    return toCkAlerts(await fetchCk(ctx));
  },
  // 側邊欄數字：讀到回件數（0 不顯示）；讀不到丟錯（spec §4.6 2026-11-10：殼留著上次件數標「未更新」，沒有上次件數就什麼都不顯示；
  // 舊營運系統不認 ckAlerts 時永遠讀不到＝永遠沒有數字，畫面不出錯）
  async badge(ctx) {
    const n = toCkBadge(await fetchCk(ctx));
    if (n === null) throw new Error('開收班巡檢提醒這一輪沒讀到');
    return n;
  }
};
