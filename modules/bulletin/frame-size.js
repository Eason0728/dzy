/**
 * modules/bulletin/frame-size.js — 公告專區 iframe 的高度計算（純函式，沒有 DOM；2026-12-24）
 *
 * 為什麼自己算：共用樣式 .bulletin-frame 的高度是寫死的 100dvh − 190px（手機 − 152px），那兩個數字是「上方殼列」的估計值，
 * 12/22 拿掉頁頂說明列之後就多出一截；再加上 .page 底部留白（電腦 70px、手機 84px＋安全區）被擠在 iframe 下面，約 50px 空白。
 * 共用樣式還有別的模組在用（門市營運等），所以不動它，由公告專區執行時量框的實際位置、自己算高度。
 *
 * 輸入（單位都是 px）：
 *   vh        視窗高度（window.innerHeight）
 *   top       框上緣到「文件頂端」的距離（getBoundingClientRect().top ＋ 已捲動量）
 *   tabTop    手機底部四格上緣到「視窗頂端」的距離；電腦版沒有底部四格就傳 null
 *   padBottom 框外層 .page 的底部留白
 * 輸出：{ height, minHeight, marginBottom }；量不出來（輸入不是有限數字、視窗高度 ≤ 0）回 null＝呼叫端什麼都不改。
 *
 * 算法：
 *   電腦：框底貼視窗底（高度＝vh − top）。margin-bottom 取負的 padBottom，抵掉 .page 底部留白，整頁剛好一個視窗高、不出現多餘直向捲軸。
 *   手機：框底停在底部四格上面留 8px（高度＝tabTop − 8 − top）。margin-bottom 抵掉的是「留白超出四格＋間隙」的那一段，四格那一段保留。
 * 最小高度：電腦 520px（同原本 .bulletin-frame）；手機 240px——原本共用樣式在手機的 440px 會讓 320×568 這種矮螢幕的框底被四格蓋住，
 *   所以公告專區自己放寬；視窗本身比「最小高度＋上方殼列」還矮時（例如手機橫放），框保持最小高度、整頁出現捲軸，不硬縮到看不見。
 */
'use strict';

export const MIN_HEIGHT_DESKTOP = 520;
export const MIN_HEIGHT_MOBILE = 240;
export const MOBILE_GAP = 8;

function num(x) { return typeof x === 'number' && Number.isFinite(x); }

export function computeFrameSize(m) {
  if (!m || !num(m.vh) || m.vh <= 0 || !num(m.top) || m.top < 0) return null;
  const pad = num(m.padBottom) && m.padBottom > 0 ? m.padBottom : 0;
  const mobile = num(m.tabTop) && m.tabTop > 0 && m.tabTop <= m.vh;
  const reserve = mobile ? (m.vh - m.tabTop) + MOBILE_GAP : 0;   // 框底到視窗底要留的距離
  const minHeight = mobile ? MIN_HEIGHT_MOBILE : MIN_HEIGHT_DESKTOP;
  const height = Math.max(minHeight, Math.floor(m.vh - m.top - reserve));
  const marginBottom = 0 - Math.max(0, Math.floor(pad - reserve));   // 0 - x：留白剛好抵完時是 0、不是 -0
  return { height, minHeight, marginBottom };
}

/** 變成 inline style 片段（沒量到＝空字串；inline 的優先順序本來就高過共用樣式與手機版樣式，不需要 !important） */
export function sizeStyle(sz) {
  if (!sz) return '';
  return 'height:' + sz.height + 'px;min-height:' + sz.minHeight + 'px;margin-bottom:' + sz.marginBottom + 'px';
}

/** 兩次量測結果是否相同（相同就不再寫 style，避免和 ResizeObserver 互相觸發） */
export function sameSize(a, b) {
  return !!a && !!b && a.height === b.height && a.minHeight === b.minHeight && a.marginBottom === b.marginBottom;
}
