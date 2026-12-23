/**
 * modules/approvals/menu-place.js — 全部單據每列「⋯」選單的擺放（2026-12-23）
 *
 * 以前選單是絕對定位、只會放在按鈕下方，不看視窗：清單最後幾列（尤其字體設特大、選單變高）展開時，
 * 最下面的「作廢」落在視窗底部之外，被切掉約 20px、點不到。
 * 現在選單固定在視窗座標（position:fixed），打開與捲動／換大小時量按鈕與視窗再放一次：
 *   垂直：預設在按鈕下方；下方（扣掉手機底部分頁列）放不下就改往上；兩邊都不夠就選空間大的那邊、限制高度、選單內自己捲。
 *   水平：右緣對齊按鈕右緣（向左展開），放不下改左緣對齊，最後夾進視窗。
 * 做法同 modules/inspection/lib.js 的 placeMenu（模組之間不互相 import，這裡自己一份）。只量位置，不碰選單內容與點擊行為。
 */
'use strict';

/** 手機底部會蓋住內容的固定列（平台分頁列 .m-tabs）：回視窗底部扣掉它之後的可用下緣 */
export function usableBottom() {
  let bottom = window.innerHeight;
  const n = document.querySelector('.m-tabs');
  if (!n) return bottom;
  const cs = window.getComputedStyle(n);
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position !== 'fixed') return bottom;
  const r = n.getBoundingClientRect();
  if (r.height > 0 && r.top > window.innerHeight / 3 && r.top < bottom) bottom = r.top;
  return bottom;
}

/** 把展開的選單放到整個都在可視範圍內的位置（menu 需為 position:fixed） */
export function placeMenu(btn, menu) {
  const M = 8, GAP = 4;
  menu.style.maxHeight = '';
  menu.style.left = '0px';
  menu.style.top = '0px';
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const b = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  let h = menu.offsetHeight;
  let left = b.right - w;
  if (left < M) left = b.left;
  left = Math.max(M, Math.min(left, vw - M - w));
  const below = usableBottom() - M - (b.bottom + GAP);
  const above = b.top - GAP - M;
  let top;
  if (h <= below) top = b.bottom + GAP;
  else if (h <= above) top = b.top - GAP - h;
  else if (below >= above) { h = Math.max(80, below); menu.style.maxHeight = `${h}px`; top = b.bottom + GAP; }
  else { h = Math.max(80, above); menu.style.maxHeight = `${h}px`; top = b.top - GAP - h; }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}
