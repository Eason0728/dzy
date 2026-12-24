/**
 * modules/storeops/index.js — 營運工具：把營運系統整頁嵌進內容區（iframe），並自動登入。
 * 握手與 return 導回都在 embed.js（與 modules/attendance/embed.js 逐字相同）。
 *
 * 首頁提醒（2026-12-10）：開收班巡檢（營運系統 mala-store-ops PR 500）。主管 2026-12-10「A 逐條顯示」：
 *   有巡檢提醒 → alerts() 逐條回（「店名：營運系統給的那句話」），點了直達營運系統的巡檢分頁（動態分頁 id checklist）；
 *               badge() 回同樣的條數（同一次讀取，不打兩次後端）。
 *   沒有提醒、沒開功能、營運系統還沒部署 PR 500（舊伺服器不認 ckAlerts）、沒權限 → alerts() 回 undefined、badge() 回 null（＝都處理好了）。
 *   真的讀失敗（代轉逾時、網路錯、4 秒放棄、系統忙碌 429／503／504、call 拋錯）→ alerts() 仍回 undefined、badge() 丟錯，
 *     殼走既有「badge 拋錯」路徑：首頁進「暫時讀不到」（附再讀一次）、側邊欄舊數字標未更新（2026-12-16）。哪些算真的失敗見 ckReadFailed。
 *     alerts() 不丟錯、不回 null／[]：回 undefined 殼當成這次沒實作 alerts()，由 badge() 表達讀取失敗。
 *   讀取走代轉 ns attendance、action ckAlerts → 營運系統 POST /store/api/svc/att-alerts（body.action='ckAlerts'），
 *   平台 Auth.gs 比照 reqMine：任何有同仁編號的人只看自己的（subject 由平台決定）。
 *   上游 {ok, data:{items:[{code,name,kind:'todo'|'check'|'missed',level,text}], asOf}}：負責人看自己區域沒做完的、
 *   檢查人看等他檢查的、店長看本單位全部。
 *   合併（2026-12-15）：上游多帶 shift／area／abn／when／day 時，同店同時段同種提醒合成一行（主文＋副標＋區域小標籤），異常照舊一條一條；
 *   沒有這些欄位（舊營運系統）一筆一行照舊。件數（badge）與 alerts() 條數＝合併後的行數。細節在 ckRows。
 *   直達分頁：營運系統的切店不在 postMessage 契約裡（dzy-store-go 只帶分頁 id），多店的人進到的是營運系統目前那家店的巡檢分頁。
 *   純函式寫在本檔，不另開檔：多一個 import 就要重產 platform/preload-map.js（平台層檔案）。
 */
'use strict';

import { createEmbed } from './embed.js';

const embed = createEmbed({
  title: '營運工具',
  query: '',
  use: 'ops',   // 入場券用途：平台會驗 platform.storeops（只開放小辛辣、墨竹亭，2026-12-24）
  allowReturn: true,
  tabs: true,   // 營運系統的選單（依人依店、帶待辦數字）畫在管理系統頁頂，2026-10-20
  slim: true    // 不畫上方「說明＋在新分頁開啟」一列（2026-12-19 主管：拿掉灰字；「在新分頁開啟」改放分頁列最右邊，見 manifest.js tabLink）；連不上時提示卡裡仍有連結
});

// ============================================================
// 開收班巡檢提醒：純函式
// ============================================================

const CK_KINDS = { todo: true, check: true, missed: true };
/** 營運系統巡檢分頁的動態分頁 id（營運系統 web/js/registry.js 的模組 id） */
export const CK_VIEW = 'checklist';
/** 上游 level → 殼的 level：營運系統的 'todo'（要做的事）算 warn；認不得的也算 warn（每一條都是要處理的事，手機磚與側邊欄才會跟件數一致） */
const CK_LEVEL = { error: 'error', warn: 'warn', todo: 'warn' };
/** 上游 kind → 手機「待處理」的段：今天要做／等檢查＝今天；昨天沒做完＝已逾期 */
const CK_WHEN = { todo: 'today', check: 'today', missed: 'overdue' };

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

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
  return data.items.filter((it) => it && typeof it === 'object' && own(CK_KINDS, it.kind)
    && typeof it.text === 'string' && it.text.trim() !== '');
}

/**
 * 同一家店、同一個時段、同一種提醒合成一行（2026-12-15 首頁改版，Eason 看過原型）：
 *   上游每筆多帶 shift（'open'|'close'）、area（區域名）、abn（異常 true）、when、day（YYYY-MM-DD）時才合；
 *   合併鍵＝店（code，沒有就用店名）＋kind＋shift＋day（沒有 day 用 when）。異常（abn===true）一條一條列、不合併。
 *   缺 shift／area（舊營運系統）的那一筆維持一筆一行、文字照舊「店名：原句」，不靠解析 text 硬合。
 *   合併後一行：主文「店名：今天開班 3 區還沒做完」、副標「點進去看是哪幾項」、tags＝區域名（上游順序、去重）。
 */
export const CK_SUB = '點進去看是哪幾項';
const CK_SHIFT_LABEL = { open: '開班', close: '收尾' };

/** 這筆有沒有合併要用的欄位（shift 認得、area 是非空字串） */
function ckHasFields(it) {
  return own(CK_SHIFT_LABEL, it.shift) && typeof it.area === 'string' && it.area.trim() !== '';
}

/** 合併行主文：todo＝今天沒做完、check＝今天做完等檢查、missed＝昨天沒做完（句型照原型「昨天開班 5 區沒做完」） */
function ckMergedText(name, kind, shift, n, items) {
  const sh = CK_SHIFT_LABEL[shift];
  let body;
  if (kind === 'missed') body = `昨天${sh} ${n} 區沒做完`;
  else if (kind === 'check') {
    // 「等你」只在每一筆原句都是等你檢查時才寫；混了別人的就寫中性的「等檢查」（只影響措辭，不影響合不合）
    const mine = items.every((x) => /等你檢查/.test(String(x.text)));
    body = `今天${sh} ${n} 區已完成，${mine ? '等你檢查' : '等檢查'}`;
  } else body = `今天${sh} ${n} 區還沒做完`;
  return name ? `${name}：${body}` : body;
}

/** 上游 data → 要顯示的行（已合併）；順序＝每一行第一筆出現的位置。沒有可列的回 [] */
function ckRows(data) {
  const list = ckValidItems(data);
  const rows = [];
  const groups = new Map();
  for (const it of list) {
    const name = typeof it.name === 'string' ? it.name.trim() : '';
    const text = it.text.trim();
    const level = own(CK_LEVEL, it.level) ? CK_LEVEL[it.level] : 'warn';
    if (it.abn === true || !ckHasFields(it)) {
      rows.push({ level, text: name ? `${name}：${text}` : text, view: CK_VIEW, when: CK_WHEN[it.kind] });
      continue;
    }
    const store = typeof it.code === 'string' && it.code ? it.code : name;
    const day = typeof it.day === 'string' && it.day ? it.day : (typeof it.when === 'string' ? it.when : '');
    const key = [store, it.kind, it.shift, day].join('\u0001');
    let g = groups.get(key);
    if (!g) {
      g = { name, kind: it.kind, shift: it.shift, level, areas: [], items: [], slot: rows.length };
      groups.set(key, g);
      rows.push(null);
    }
    if (level === 'error') g.level = 'error';
    const area = it.area.trim();
    if (!g.areas.includes(area)) g.areas.push(area);
    g.items.push(it);
  }
  for (const g of groups.values()) {
    rows[g.slot] = {
      level: g.level,
      text: ckMergedText(g.name, g.kind, g.shift, g.areas.length, g.items),
      sub: CK_SUB,
      tags: g.areas,
      view: CK_VIEW,
      when: CK_WHEN[g.kind]
    };
  }
  return rows;
}

/** 上游 data → 件數（合併後的行數）；讀不到回 null，讀得到回件數（0＝沒有）。badge() 再把 0 換成 null */
export function toCkBadge(data) {
  if (!data || !Array.isArray(data.items)) return null;
  return ckRows(data).length;
}

/**
 * 上游 data → alerts() 的陣列；條數與 toCkBadge 相同（同一套合併）。沒有可列的（讀不到、空清單）回 undefined＝殼當成這次沒實作 alerts()。
 * 沒有合併欄位的筆（舊營運系統）：文字＝上游 name（店名）＋「：」＋上游 text，原樣組，不自己改寫；沒有店名就只放 text。
 */
export function toCkAlerts(data) {
  const rows = ckRows(data);
  return rows.length ? rows : undefined;
}

// ============================================================
// 開收班巡檢提醒：讀取（badge 與 alerts 共用同一次）
// ============================================================

/**
 * 這次讀取是不是「真的失敗」（2026-12-16）：真的失敗時 badge() 拋錯，殼走既有「badge 拋錯」路徑 → 首頁進「暫時讀不到」、
 * 側邊欄舊數字標「未更新」；其餘「沒有／沒開／舊伺服器」一律當沒有（badge 回 null＝都處理好了）。
 * 判斷只看 platform/api.js 的 call() 結果形狀（api.js 不動）：
 *   真的失敗：call 本身拋錯；代轉 429／503（系統忙碌）、504（舊系統回應逾時）；沒有 status 也沒有上游欄位的 ok:false
 *             ＝請求逾時、網路連線失敗、回應不是 JSON（api.js 這幾種都只有 error 文字）。
 *   當沒有：功能沒開／沒有提醒（ok:true 空清單）；舊營運系統不認得 ckAlerts（上游信封 ok:false 帶 code，例 BAD_INPUT）；
 *           403／401／501（沒權限、登入過期、代轉未啟用）；ok:true 但形狀不對。
 *   代轉 502（2026-12-24 起分得出來）：營運系統連不上、回 5xx、回的不是 JSON、櫃台故障＝真的失敗；
 *             只有營運系統自己回 4xx（api.js 帶 upstream：UPSTREAM_HTTP_400 等＝不收這個請求）當沒有，429／408 仍算失敗。
 *   2026-12-25 補兩種設定壞掉的情況（每個人都讀不到，不是「這個人沒有事」）：
 *     ①代轉層自己出錯（HTTP 500 INTERNAL，或櫃台／雲端回的其他 5xx；501「代轉尚未啟用」除外，仍當沒有）。
 *     ②營運系統回 403（金鑰不符）／404（代轉網址打錯）＝代轉 502 帶 UPSTREAM_HTTP_403／404。
 *   為什麼分得開：營運系統這一支（server/index.js att-alerts → ckAlerts）對沒權限、沒開功能、非試點店、停用或離職的人一律回 200 空清單，
 *   它自己回 403 只有金鑰不符（checkAlertKey）；而平台自己回的 403（沒權限、系統帳號沒有同仁編號）是 HTTP 403 本身，不是 502 帶 upstream，
 *   兩者在 api.js 的結果長得不同，所以平台的 403 仍當沒有。
 */
const CK_REFUSED = /^UPSTREAM_HTTP_4(?!03$|04$|08$|29$)\d\d$/;
export function ckReadFailed(r) {
  if (!r || typeof r !== 'object' || r.ok === true) return false;
  if (r.status === 502) return !CK_REFUSED.test(String(r.upstream || ''));
  if (typeof r.status === 'number') return r.status === 429 || (r.status >= 500 && r.status !== 501);
  return !r.data;   // 沒有 status、沒有上游額外欄位（code 等）：api.js 自己產生的逾時、網路錯誤、格式錯誤
}

/** 讀巡檢提醒 → { data, failed }：data 是上游 {items}（讀不到＝null）；failed＝真的失敗（見 ckReadFailed） */
function fetchCk(ctx) {
  return Promise.resolve().then(() => ctx.api.call('attendance', 'ckAlerts')).then(
    (r) => ({ data: unwrapCk(r), failed: ckReadFailed(r) }),
    () => ({ data: null, failed: true })
  );
}

/**
 * 殼在同一個時間點並行呼叫 badge() 與 alerts()（platform/shell.js loadHomeGroup）：讀取中的那一次兩邊共用，讀完就放掉
 * （不留快取：下次回首頁重新讀）。依帳號分開，換人不會拿到上一個人的。
 *
 * 放棄計時器放在這個共用讀取上（不是只包 alerts()）：殼對 alerts() 的逾時是 5 秒（platform/shell.js BADGE_TIMEOUT_MS），
 * 殼若自己逾時 alerts() 會畫「暫時讀不到」，所以本模組要在那之前收手；
 * 超過 CK_ALERTS_GIVEUP_MS 兩邊一起放棄：alerts() 回 undefined（不丟錯，殼照沒實作 alerts() 畫），badge() 丟錯
 * （殼的 badge 拋錯路徑＝首頁「暫時讀不到」，2026-12-16；跟其他只靠 badge 的功能一致）。件數與逐條提醒永遠來自同一個結果、同進同退。
 * 放棄後這一筆就從共用位置拿掉，晚到的回應直接丟掉（不會被下一次呼叫、也不會只餵給其中一邊拿去用）。
 */
export const CK_ALERTS_GIVEUP_MS = 4000;
let ckInflight = null;   // { uid, p }
function fetchCkShared(ctx) {
  const uid = String((ctx && ctx.user && ctx.user.id) || '');
  if (ckInflight && ckInflight.uid === uid) return ckInflight.p;
  const entry = { uid, p: null };
  entry.p = new Promise((resolve) => {
    let settled = false;
    const settle = (v) => {
      if (settled) return;           // 先到先贏；放棄之後晚到的回應丟掉
      settled = true;
      clearTimeout(timer);
      if (ckInflight === entry) ckInflight = null;
      resolve(v);
    };
    const timer = setTimeout(() => settle({ data: null, failed: true }), CK_ALERTS_GIVEUP_MS);
    fetchCk(ctx).then(settle, () => settle({ data: null, failed: true }));
  });
  ckInflight = entry;
  return entry.p;
}

export default {
  ...embed,
  // 卡片數字、側邊欄數字：有巡檢提醒回條數；沒有／沒開功能／舊伺服器回 null（都處理好了）；真的讀失敗（逾時、網路錯、4 秒放棄）丟錯＝殼的「暫時讀不到」
  async badge(ctx) {
    const r = await fetchCkShared(ctx);
    if (r.failed) throw new Error('營運工具巡檢提醒讀取失敗');
    const n = toCkBadge(r.data);
    return n && n > 0 ? n : null;
  },
  // 首頁「要處理的事」逐條；沒有可列的（含讀失敗、放棄）回 undefined（不丟錯；讀失敗由 badge() 丟錯表達，殼同一輪兩個一起看）
  async alerts(ctx) {
    return toCkAlerts((await fetchCkShared(ctx)).data);
  }
};
