/**
 * modules/pnl/views/month-picker.js — 損益模組共用「年＋月」兩個下拉的月份選擇器
 *
 * 取代原本一次列 24 個月的長下拉與 <input type="month">。對外行為不變：
 *   - 畫面上有一個隱藏的 <input type="hidden">，帶原本的 data-role／data-f，value 就是 'YYYY-MM'；
 *   - 使用者換年或換月時，這個隱藏欄位更新並觸發 input、change（冒泡），
 *     呼叫端原本的 change／input 處理（讀 e.target.value、依 data-role 判斷）一行都不用改。
 * 可選範圍 ＝ [min, max] 再加上「目前值」（網址帶來的月份不在範圍內時，原本也會多列一個，這裡一樣）。
 * 範圍外的月份在月份下拉裡是 disabled；範圍外的年份不列。換年時原本選的月份不可選 → 改成該年最後一個可選月份。
 * 純函式（pickerRange…monthPickerHtml）可在 node 測；bindMonthPickers 才碰 DOM。
 */
'use strict';

const pad2 = (n) => String(n).padStart(2, '0');
const ym = (y, m) => y + '-' + pad2(m);
const isYm = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));

/** 月份往前／往後 n 個月（'YYYY-MM'） */
export function shiftYm(month, delta) {
  let y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) + delta;
  y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1;
  return ym(y, m);
}

/**
 * 可選範圍。max 必填（通常＝本月）；min 省略時＝max 往前 (span-1) 個月（預設 24 個月，跟原本長下拉一致）；
 * extra＝目前值（不在範圍內也要能顯示）。
 */
export function pickerRange(o) {
  const max = isYm(o.max) ? o.max : '2099-12';
  const min = isYm(o.min) ? o.min : shiftYm(max, -((o.span || 24) - 1));
  const extra = isYm(o.extra) ? o.extra : '';
  return { min, max, extra };
}

export function allowedYm(value, r) {
  return isYm(value) && ((value >= r.min && value <= r.max) || value === r.extra);
}

/** 年份清單（新到舊） */
export function pickerYears(r) {
  const lo = Number(r.min.slice(0, 4)), hi = Number(r.max.slice(0, 4));
  const ys = [];
  for (let y = hi; y >= lo; y--) ys.push(y);
  if (r.extra) { const e = Number(r.extra.slice(0, 4)); if (ys.indexOf(e) === -1) { ys.push(e); ys.sort((a, b) => b - a); } }
  return ys;
}

/** 某年 1～12 月，每個標是否可選 */
export function pickerMonths(year, r) {
  const out = [];
  for (let m = 1; m <= 12; m++) out.push({ m, ok: allowedYm(ym(year, m), r) });
  return out;
}

/** 換到 year 年：原本的月份可選就沿用，否則改成該年最後一個可選月份；該年完全沒有可選月份回 '' */
export function monthForYear(year, month, r) {
  const mm = Number(month);
  if (allowedYm(ym(year, mm), r)) return ym(year, mm);
  const ms = pickerMonths(year, r).filter((x) => x.ok);
  return ms.length ? ym(year, ms[ms.length - 1].m) : '';
}

const WRAP_STYLE = 'display:flex;gap:8px;align-items:center;min-width:0;max-width:100%';
// 年下拉要完整顯示「2026 年」、月下拉「12 月」：不能再用 min-width:0（會被擠到只剩「2026 ⌄」）。
// 先給 em 保底（舊瀏覽器不認 max-content 時用），再用 max-content 讓選單至少跟最長的選項一樣寬；放不下時由外層換行，不截字。
const SEL_STYLE = 'flex:1 1 auto;min-width:6.5em;min-width:max-content;width:auto';

function monthOptionsHtml(year, r, curM) {
  return pickerMonths(year, r).map((x) => `<option value="${pad2(x.m)}"${x.ok ? '' : ' disabled'}${x.m === curM ? ' selected' : ''}>${x.m} 月</option>`).join('');
}

/**
 * 年＋月選單的 HTML。
 *   o.value  目前值 'YYYY-MM'（空或不合法 → 取 max）
 *   o.max    上限（必填，通常＝本月）；o.min 下限（省略＝max 往前 24 個月）
 *   o.role   隱藏欄位的 data-role；o.f 隱藏欄位的 data-f（設定頁用）
 *   o.id     年下拉的 id（給 <label for>）；o.cls 兩個下拉的 class（預設 'input'，pm／pv 頁面自帶樣式傳 ''）
 *   o.label  無障礙名稱前綴（預設「月份」→ aria-label「月份（年）」「月份（月）」）
 */
export function monthPickerHtml(esc, o) {
  const r = pickerRange({ max: o.max, min: o.min, span: o.span, extra: o.value });
  const value = allowedYm(o.value, r) ? o.value : r.max;
  const y = Number(value.slice(0, 4)), m = Number(value.slice(5, 7));
  const cls = o.cls === undefined ? 'input' : o.cls;
  const clsAttr = cls ? ` class="${esc(cls)}"` : '';
  const label = o.label || '月份';
  const years = pickerYears(r).map((yy) => `<option value="${yy}"${yy === y ? ' selected' : ''}>${yy} 年</option>`).join('');
  return `<span class="pnl-mp" data-mp-root data-mp-min="${esc(r.min)}" data-mp-max="${esc(r.max)}" data-mp-extra="${esc(r.extra)}" style="${WRAP_STYLE}">`
    + `<input type="hidden" data-role="${esc(o.role || 'pnl-month')}"${o.f ? ` data-f="${esc(o.f)}"` : ''} value="${esc(value)}">`
    + `<select${clsAttr}${o.id ? ` id="${esc(o.id)}"` : ''} data-mp="y" aria-label="${esc(label)}（年）" style="${SEL_STYLE}">${years}</select>`
    + `<select${clsAttr} data-mp="m" aria-label="${esc(label)}（月）" style="${SEL_STYLE}">${monthOptionsHtml(y, r, m)}</select></span>`;
}

function rangeOf(root) {
  return { min: root.getAttribute('data-mp-min'), max: root.getAttribute('data-mp-max'), extra: root.getAttribute('data-mp-extra') || '' };
}

function fire(node, type) {
  const E = node.ownerDocument.defaultView.Event;
  node.dispatchEvent(new E(type, { bubbles: true }));
}

/**
 * 在容器上綁一次（可重複呼叫、可在容器 innerHTML 重畫後繼續有效）：
 * 年／月下拉一變，就更新隱藏欄位並依序觸發 input、change。回傳解除函式。
 */
export function bindMonthPickers(container) {
  if (container.__pnlMpBound) return container.__pnlMpBound;
  const onChange = (e) => {
    const t = e.target;
    const mp = t && t.getAttribute && t.getAttribute('data-mp');
    if (!mp) return;
    e.stopPropagation();   // 內部的年／月下拉不當成表單欄位，呼叫端只看隱藏欄位的事件
    if (e.type === 'input') return;
    const root = t.closest('[data-mp-root]');
    if (!root) return;
    const r = rangeOf(root);
    const hid = root.querySelector('input[type="hidden"]');
    const ySel = root.querySelector('[data-mp="y"]'), mSel = root.querySelector('[data-mp="m"]');
    const year = Number(ySel.value);
    const next = monthForYear(year, mSel.value, r);
    if (!next) return;
    if (mp === 'y') {
      mSel.innerHTML = monthOptionsHtml(year, r, Number(next.slice(5, 7)));
    }
    mSel.value = next.slice(5, 7);
    if (hid.value === next) return;
    hid.value = next;
    fire(hid, 'input');
    fire(hid, 'change');
  };
  // 捕獲階段攔截內部下拉的 input／change，避免呼叫端的處理函式把它們當成沒有 data-role 的欄位
  container.addEventListener('change', onChange, true);
  container.addEventListener('input', onChange, true);
  const off = () => {
    container.removeEventListener('change', onChange, true);
    container.removeEventListener('input', onChange, true);
    container.__pnlMpBound = null;
  };
  container.__pnlMpBound = off;
  return off;
}
