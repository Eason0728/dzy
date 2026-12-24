/**
 * 模組 manifest 驗證器 —— 分層契約的守門員
 *
 * 正本規格：docs/spec.md §4.1（代號格式）、§4.2（權限碼）、§4.5（manifest 欄位）。
 * 這裡的每一條規則都對應那份文件的一行；要改規則，先改 spec.md 再改這裡。
 *
 * 設計原則：**不合格就明確指名是哪個欄位錯、錯在哪**，絕不靜默略過。
 * 一個模組寫錯 manifest 卻安靜地不出現在首頁，是最難查的那種 bug。
 */

import { DEPARTMENTS, WORK_GROUPS } from './config.js';
import { tabLinkOf } from './tabs.js';

/** 模組代號／命名空間／後端代號／分頁代號共用的格式 */
export const ID_RE = /^[a-z][a-z0-9-]{1,19}$/;

/** 權限碼：兩段或三段，點分隔，例 audit.read、audit.read.own */
export const PERM_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){1,2}$/;

/** 平台登入前畫面用掉的路由字，不能當模組 id（2026-10-11，docs/personnel/spec.md §7.1） */
// apps／todo／account：手機版底部四格的殼頁面（2026-11-06）
export const RESERVED_IDS = ['claim', 'forgot', 'home', 'apps', 'todo', 'account'];

const REQUIRED_KEYS = ['id', 'ns', 'backend', 'name', 'desc', 'icon', 'requires', 'views', 'entry'];
// keepAlive（切走後保留畫面的毫秒數）、dynamicTabs（頁頂分頁由模組動態決定）是 shell.js 實際會讀的欄位（2026-10-25 審查 A-08）
// work（手機功能頁的工作分類）、accountMenu（分頁列進手機「我」頁）：2026-11-06 手機版改版
// openHooks（沒有模組權限的人也照跑的掛鉤，2026-11-10）：只准 mine（手機「我送出的」，後端只回本人的資料）
// tabLink（分頁列最右邊的連結，營運工具的「在新分頁開啟」，2026-12-19）：{text, href(https)}
// alertSettings（拿得到 ctx.alertPrefs，只准「我的資料」）、alertsKeep（提醒關掉時 alerts() 仍照跑、只留 keep:true 的項目）：2026-11-17 提醒開關
const KNOWN_KEYS = REQUIRED_KEYS.concat(['color', 'dept', 'keepAlive', 'dynamicTabs', 'work', 'accountMenu', 'openHooks', 'openReturn', 'alertSettings', 'alertsKeep', 'tabLink']);
/** openHooks 可以列的掛鉤：只有 mine。待我處理的清單與核准（quick／decide）、已處理（decided）、首頁件數（alerts／badge）不准對沒有權限的人開 */
export const OPEN_HOOKS = ['mine'];

/**
 * @param {object} m 模組 manifest
 * @returns {{ok: boolean, errors: string[], warnings: string[]}}
 */
export function validateManifest(m) {
  const errors = [];
  const warnings = [];
  const at = (field) => `manifest.${field}`;

  if (!m || typeof m !== 'object') {
    return { ok: false, errors: ['manifest 不是物件（模組的 manifest.js 是否忘了 export default？）'], warnings };
  }

  for (const k of REQUIRED_KEYS) {
    if (m[k] === undefined) errors.push(`${at(k)} 缺少必填欄位`);
  }
  for (const k of Object.keys(m)) {
    if (!KNOWN_KEYS.includes(k)) warnings.push(`${at(k)} 不是已知欄位，會被忽略`);
  }

  checkId(m.id, 'id', errors);
  if (typeof m.id === 'string' && RESERVED_IDS.includes(m.id)) {
    errors.push(`${at('id')}「${m.id}」是平台保留字（${RESERVED_IDS.join('、')}），不能當模組代號`);
  }
  checkId(m.ns, 'ns', errors);
  checkId(m.backend, 'backend', errors);
  checkId(m.icon, 'icon', errors);
  if (m.dept !== undefined && !DEPARTMENTS.some((d) => d.id === m.dept)) {
    errors.push(`${at('dept')}「${m.dept}」不是已知部門代碼（${DEPARTMENTS.map((d) => d.id).join('、')}）`);
  }

  if (m.work !== undefined && !WORK_GROUPS.some((g) => g.id === m.work)) {
    errors.push(`${at('work')}「${m.work}」不是已知工作分類（${WORK_GROUPS.map((g) => g.id).join('、')}）`);
  }
  if (m.accountMenu !== undefined && typeof m.accountMenu !== 'boolean') {
    errors.push(`${at('accountMenu')} 必須是 true／false`);
  }
  for (const k of ['alertSettings', 'alertsKeep', 'openReturn']) {
    if (m[k] !== undefined && typeof m[k] !== 'boolean') errors.push(`${at(k)} 必須是 true／false`);
  }
  if (m.tabLink !== undefined && !tabLinkOf(m)) errors.push(`${at('tabLink')} 必須是 { text: 1~12 字, href: https 網址 }`);
  if (m.alertSettings === true && m.id !== 'me') errors.push(`${at('alertSettings')} 只准「我的資料」（me）使用`);
  if (m.openHooks !== undefined && !(Array.isArray(m.openHooks) && m.openHooks.every((h) => OPEN_HOOKS.includes(h)))) {
    errors.push(`${at('openHooks')} 必須是陣列，而且只能列 ${OPEN_HOOKS.join('、')}（沒有模組權限的人也會跑這些掛鉤）`);
  }

  checkText(m.name, 'name', 2, 8, errors);
  checkText(m.desc, 'desc', 1, 20, errors);

  checkPermList(m.requires, 'requires', m.ns, errors, { allowEmpty: false });
  checkViews(m.views, m.ns, errors);

  // backend 與 ns 不同會讓後端「安靜地不下發通行碼」（spec.md §4.1 的約束）。
  // 2026-08-15 對抗審查修正：原本這裡只發警告、模組照樣上架——但 spec 寫的是
  // 「backend 必須等於 ns」，只警告等於允許違規上線，而失敗長相是
  // 「模組載入正常、只有呼叫後端才失敗」，最難查的那一種。改成驗證錯誤，直接擋下來。
  if (typeof m.backend === 'string' && typeof m.ns === 'string' && m.backend !== m.ns) {
    errors.push(
      `manifest.backend「${m.backend}」必須等於 manifest.ns「${m.ns}」（spec §4.1）：` +
      '通行碼下發是拿 backend 當權限前綴去查權限的，兩者不同會導致安靜地不發碼。' +
      '真的需要兩者不同，要先改 spec §5.2 的下發邏輯，不能只改 manifest'
    );
  }

  if (m.entry !== undefined && typeof m.entry !== 'function') {
    errors.push(`${at('entry')} 必須是函式（例 () => import('./index.js')），目前是 ${typeof m.entry}`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

function checkId(v, field, errors) {
  if (v === undefined) return;
  if (typeof v !== 'string') {
    errors.push(`manifest.${field} 必須是字串，目前是 ${typeof v}`);
    return;
  }
  if (!ID_RE.test(v)) {
    errors.push(`manifest.${field}「${v}」格式不符 ${ID_RE}（小寫開頭、只能小寫英數與連字號、長度 2–20）`);
  }
}

function checkText(v, field, min, max, errors) {
  if (v === undefined) return;
  if (typeof v !== 'string') {
    errors.push(`manifest.${field} 必須是字串，目前是 ${typeof v}`);
    return;
  }
  const n = Array.from(v).length;
  if (n < min || n > max) {
    errors.push(`manifest.${field}「${v}」長度 ${n}，規定 ${min}–${max} 字`);
  }
}

/**
 * 權限碼清單。每個權限碼的第一段必須等於這個模組的 ns，或平台自身的 platform——
 * 這條擋住「A 模組偷用 B 模組權限」，是分層邊界的實際執行點。
 */
function checkPermList(v, field, ns, errors, { allowEmpty }) {
  if (v === undefined) return;
  if (!Array.isArray(v)) {
    errors.push(`manifest.${field} 必須是陣列，目前是 ${typeof v}`);
    return;
  }
  if (!allowEmpty && v.length === 0) {
    errors.push(`manifest.${field} 不能是空陣列（模組至少要宣告一個進入所需的權限碼）`);
  }
  v.forEach((p, i) => {
    if (typeof p !== 'string' || !PERM_RE.test(p)) {
      errors.push(`manifest.${field}[${i}]「${p}」不是合法權限碼（格式如 audit.read、audit.read.own）`);
      return;
    }
    const head = p.split('.')[0];
    if (ns && head !== ns && head !== 'platform') {
      errors.push(`manifest.${field}[${i}]「${p}」的命名空間是「${head}」，與 manifest.ns「${ns}」不符`);
    }
  });
}

function checkViews(views, ns, errors) {
  if (views === undefined) return;
  if (!Array.isArray(views)) {
    errors.push(`manifest.views 必須是陣列，目前是 ${typeof views}`);
    return;
  }
  if (views.length === 0) {
    errors.push('manifest.views 不能是空陣列（模組至少要有一個分頁，陣列第一個是預設分頁）');
    return;
  }

  const seen = new Set();
  views.forEach((v, i) => {
    const where = `manifest.views[${i}]`;
    if (!v || typeof v !== 'object') {
      errors.push(`${where} 必須是物件 { id, name, requires }`);
      return;
    }
    checkId(v.id, `views[${i}].id`, errors);
    checkText(v.name, `views[${i}].name`, 2, 8, errors);
    checkPermList(v.requires, `views[${i}].requires`, ns, errors, { allowEmpty: true });

    if (typeof v.id === 'string') {
      if (seen.has(v.id)) errors.push(`${where}.id「${v.id}」與前面的分頁重複（路由會打架）`);
      seen.add(v.id);
    }
  });
}

/**
 * 給 shell 開機時用：驗不過就在 console 明確報錯並回 false，讓那個模組不上架，
 * 但不影響其他模組（一個模組寫壞不該讓整個系統開不起來）。
 */
export function reportManifest(m, source) {
  const { ok, errors, warnings } = validateManifest(m);
  const label = source || (m && m.id) || '(不明模組)';
  warnings.forEach((w) => console.warn(`[manifest] ${label}：${w}`));
  if (!ok) {
    console.error(`[manifest] ${label} 驗證失敗，此模組不會上架：`);
    errors.forEach((e) => console.error(`  · ${e}`));
  }
  return ok;
}
