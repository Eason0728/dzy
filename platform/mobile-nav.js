/**
 * platform/mobile-nav.js — 手機版（≤860px）導頁規則的純函式（2026-12-23 手機版 A 版；docs/mobile-v2/spec.md「A 版」一節）。
 *
 * 規則：
 *   - 一個功能底下「這個人看得到的項目」三項以上 → 先出現圖示頁（#/<功能>）；一、兩項直接進去。
 *   - 返回順序固定：某一項（#/<功能>/<項目>）→ 圖示頁 → 原本的 首頁／功能／待處理／我。左上角返回與手機返回手勢結果相同。
 *
 * 做法：殼在每一筆歷史紀錄的 history.state 放一張標籤（label），寫明這筆是哪一層、返回要回到哪一筆：
 *   { ma: 1, pos, lvl, mod, page, base, up }
 *     pos  這一筆在歷史堆疊裡的位置（從殼第一次接手的那一筆＝0 起算）
 *     lvl  'shell'（四個殼頁面）｜'menu'（圖示頁）｜'item'（某一項）
 *     mod  模組 id；page 最底下那個殼頁面（返回到底要回的地方）；base 那個殼頁面的 pos；up 返回要到的 pos（shell 沒有上層＝-1）
 * 直接進某一項（待處理、提醒、LINE 連結、書籤）時，殼先補上底下的殼頁面與圖示頁兩筆，所以返回手勢一定有地方可回。
 * 嵌入頁（iframe）自己換網址時，也會在同一個堆疊多出紀錄，殼收不到事件；殼用 history.length 發現多了就在最上面補一筆一樣的（guard），
 * 之後按返回一定先碰到殼自己的紀錄，再一次跳過中間那些（backDelta／landing）。
 * 這支不碰 window／history，只算「要做哪幾步」，由 shell.js 執行；node 測試直接 import（test/mobile-nav.test.mjs）。
 */
'use strict';

/** 幾項以上要有圖示頁 */
export const MENU_MIN = 3;
/** 找不到上層時最多往回試幾次，再不行就直接換網址（不讓使用者卡住） */
export const SEEK_MAX = 8;

/** 看得到 n 項 → 要不要有圖示頁 */
export function needsMenu(n) { return Number.isFinite(n) && n >= MENU_MIN; }
/** 兩項：保留上方切換（一項不用切、三項以上改圖示頁） */
export function needsSwitch(n) { return n === 2; }

const LVLS = ['shell', 'menu', 'item'];
/** history.state → 標籤；不是殼放的（null、別的程式放的、形狀不對）回 null */
export function readLabel(state) {
  if (!state || typeof state !== 'object' || state.ma !== 1) return null;
  if (!Number.isInteger(state.pos) || state.pos < 0 || !LVLS.includes(state.lvl)) return null;
  return state;
}

export function shellLabel(pos, page) { return { ma: 1, pos, lvl: 'shell', mod: '', page, base: pos, up: -1 }; }

const menuLabel = (pos, mod, from) => ({ ma: 1, pos, lvl: 'menu', mod, page: from.page, base: from.base, up: from.base });
const itemLabel = (pos, mod, from, up) => ({ ma: 1, pos, lvl: 'item', mod, page: from.page, base: from.base, up });

/**
 * 要去 target，該做哪幾步 → [{ op:'push'|'replace', label, hash }]，照順序做，最後一步就是停下來的那一筆。
 * 回 null＝不用動堆疊（從某一項點同一個功能的圖示頁＝返回，呼叫端改走 back）。
 * @param {object} cur 目前這一筆的標籤（一定要有；全新進來先用 freshSteps）
 * @param {{lvl:string, mod?:string, page?:string, hash:string, menu?:boolean, menuHash?:string}} t
 *   menu：這個功能有圖示頁（或還不知道有沒有），item 底下要墊一筆圖示頁
 */
export function planSteps(cur, t) {
  if (t.lvl === 'shell') {
    if (cur.lvl === 'shell' && cur.page === t.page) return [{ op: 'replace', label: cur, hash: t.hash }];
    return [{ op: 'push', label: shellLabel(cur.pos + 1, t.page), hash: t.hash }];
  }
  const same = cur.mod === t.mod && cur.lvl !== 'shell';
  if (t.lvl === 'menu') {
    if (same && cur.lvl === 'menu') return [{ op: 'replace', label: cur, hash: t.hash }];
    if (same && cur.up !== cur.base) return null;
    return [{ op: 'push', label: menuLabel(cur.pos + 1, t.mod, cur), hash: t.hash }];
  }
  // 同一個功能裡換一項（模組自己換頁、嵌入頁換分頁、兩項的上方切換）：只換這一筆，不疊歷史
  if (same && cur.lvl === 'item') return [{ op: 'replace', label: cur, hash: t.hash }];
  if (same && cur.lvl === 'menu') return [{ op: 'push', label: itemLabel(cur.pos + 1, t.mod, cur, cur.pos), hash: t.hash }];
  if (!t.menu) return [{ op: 'push', label: itemLabel(cur.pos + 1, t.mod, cur, cur.base), hash: t.hash }];
  const m = menuLabel(cur.pos + 1, t.mod, cur);
  return [{ op: 'push', label: m, hash: t.menuHash }, { op: 'push', label: itemLabel(m.pos + 1, t.mod, m, m.pos), hash: t.hash }];
}

/**
 * 沒有標籤的一筆（剛打開的網址、模組或小幫手直接改 location.hash、電腦版時期留下的）→ 接手：
 *   cur 有值：這一筆是剛剛疊在 cur 上面的，第一步改成就地補標籤；
 *   cur 是 null：全新進來，最底下補 page（預設首頁）。
 */
export function adoptSteps(cur, t, page = 'home') {
  if (!cur) {
    if (t.lvl === 'shell') return [{ op: 'replace', label: shellLabel(0, t.page), hash: t.hash }];
    const base = shellLabel(0, page);
    return [{ op: 'replace', label: base, hash: `#/${page}` }].concat(planSteps(base, t));
  }
  const steps = planSteps(cur, t);
  if (steps && steps[0].op === 'push') return [{ ...steps[0], op: 'replace' }].concat(steps.slice(1));
  // 同一項／同一頁，但堆疊已經多了一筆：標籤照舊、位置加一（返回一樣回到上層）
  const label = { ...cur, pos: cur.pos + 1 };
  if (!steps) return [{ op: 'replace', label: { ...menuLabel(cur.pos + 1, t.mod, cur) }, hash: t.hash }];
  return [{ op: 'replace', label, hash: t.hash }];
}

/** 嵌入頁偷偷疊了 extra 筆 → 最上面補一筆一樣的（返回一定先碰到殼的紀錄） */
export function guardLabel(cur, extra) { return { ...cur, pos: cur.pos + extra + 1 }; }

/** 一、兩項變成三項以上（例：在嵌入頁裡換店）：現在這一筆改成圖示頁，那一項疊在上面 */
export function insertMenuSteps(cur, menuHash, hash) {
  const m = menuLabel(cur.pos, cur.mod, cur);
  return [{ op: 'replace', label: m, hash: menuHash }, { op: 'push', label: itemLabel(m.pos + 1, cur.mod, m, m.pos), hash }];
}

/** 這一項其實沒有圖示頁（嵌入頁說只有一、兩項）→ 返回直接回到底下的殼頁面 */
export function withoutMenu(cur) { return cur && cur.lvl !== 'shell' ? { ...cur, lvl: 'item', up: cur.base } : cur; }

/** 按左上角返回：history.go(幾)；沒有上層回 0（呼叫端改用直接換網址）。extra＝嵌入頁剛疊、還沒補 guard 的筆數 */
export function backDelta(cur, extra = 0) {
  if (!cur || !(cur.up >= 0) || cur.up >= cur.pos) return 0;
  return cur.up - (cur.pos + Math.max(0, extra));
}

/**
 * 瀏覽器上一頁／下一頁到了 land，接下來怎麼辦 → { act:'show' } 就停在這裡；{ act:'go', delta } 還沒回到上層，再往回。
 *   往前（下一頁）、已經到上層或更底下 → 停。
 *   還在同一項的中間紀錄（guard 底下、別的功能的舊紀錄）→ 一次跳到上層。
 * 位置的算法：按一次返回＝cur.pos − 1；標籤上的 pos 只會偏小（同一筆標籤被嵌入頁的紀錄共用），取大的。
 */
export function landing(cur, land) {
  if (!cur || !land || land.pos >= cur.pos || !(cur.up >= 0) || land.pos <= cur.up) return { act: 'show' };
  return { act: 'go', delta: cur.up - Math.max(land.pos, cur.pos - 1) };
}
