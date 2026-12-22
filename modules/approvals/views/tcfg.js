/**
 * 差旅設定（docs/approvals/travel-spec.md 第 8.3 節）：每公里費率、停車每日上限、餐費金額、餐費門檻時數、送單期限天數、
 * 不給餐費關鍵字、地標清單。只有 role admin 看得到分頁（manifest platform.permex，同核決權限）。
 * 讀 apvTravelCfgGet、存 apvTravelCfgSave {expected_ver, cfg}（不符回 conflict）；每次存都在後端多一版（附加不改），下方列最近 20 版修改紀錄。
 * 欄位名沿用單上的費率快照（spec 1.3）：rate_c（每公里元數×100）、park_cap、meal_amt、meal_min_h、deadline_days、nomeal_keys，另加 landmarks。
 * 費率在畫面上輸入「每公里 4.5 元」，存給後端時換成 rate_c＝450（rateToC：只拆字串，不是任何一張單的金額）。
 * 2026-12-22 改外觀（只動畫面）：補助標準一張卡（數字三欄）、地標改成表格＋開關、修改紀錄放右邊；
 * 欄位、按鈕、說明文字、存檔 payload（apvTravelCfgSave {expected_ver, cfg}）都不變。
 */
'use strict';

import { errText, isConflict, fmtHundredth, rateToC } from '../lib.js';
import { domOf } from '../widgets.js';
import { APVS_BASE_CSS } from '../thr-adv.js';   // 兩個設定頁共用的卡片／輸入框／文字按鈕樣式（只是字串常數）

const LOG_FOLD = 3;
const INT_RE = /^\d{1,6}$/;
const NUM_RE = /^\d{1,2}(\.\d)?$/;

/** 後端 cfg → 表單用的字串欄位 */
export function cfgToForm(cfg, landmarksFallback) {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  const lms = Array.isArray(c.landmarks) ? c.landmarks : (Array.isArray(landmarksFallback) ? landmarksFallback : []);
  return {
    rate: c.rate_c === undefined ? '' : fmtHundredth(c.rate_c),
    park_cap: c.park_cap === undefined ? '' : String(c.park_cap),
    stay_cap: c.stay_cap === undefined ? '' : String(c.stay_cap),      // 住宿每晚上限（2026-12-14）；後端舊設定版本沒有這欄時 cfgGet 回 1200
    stay_cap_on: c.stay_cap !== undefined,
    meal_amt: c.meal_amt === undefined ? '' : String(c.meal_amt),
    meal_min_h: c.meal_min_h === undefined ? '' : String(c.meal_min_h),
    deadline_days: c.deadline_days === undefined ? '' : String(c.deadline_days),
    keys: Array.isArray(c.nomeal_keys) ? c.nomeal_keys.join('\n') : '',
    landmarks: lms.map((l) => ({ id: String(l.id || ''), name: String(l.name || ''), lat: l.lat === undefined || l.lat === null ? '' : String(l.lat), lng: l.lng === undefined || l.lng === null ? '' : String(l.lng), on: l.on !== false }))
  };
}

/** 表單 → 要存的 cfg；有問題回 {error}（範圍同後端 apvTravelCfgSave；後端才是正本） */
export function formToCfg(f) {
  const rate = rateToC(f.rate);
  if (rate === null) return { error: '每公里費率要是 0.01～100 元，最多 2 位小數' };
  const ranged = (v, lo, hi, label, re) => {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (!re.test(s)) return `${label}要是 ${lo}～${hi} 的數字`;
    const n = Number(s);
    return n >= lo && n <= hi ? '' : `${label}要是 ${lo}～${hi} 的數字`;
  };
  const e1 = ranged(f.park_cap, 0, 100000, '停車每日上限', /^\d{1,6}$/); if (e1) return { error: e1 };
  const stayGiven = String(f.stay_cap === undefined || f.stay_cap === null ? '' : f.stay_cap).trim() !== '';
  if (stayGiven || f.stay_cap_on === true) { const e1b = ranged(f.stay_cap, 0, 100000, '住宿每晚上限', /^\d{1,6}$/); if (e1b) return { error: e1b }; }
  const e2 = ranged(f.meal_amt, 0, 10000, '餐費金額', INT_RE); if (e2) return { error: e2 };
  const e3 = ranged(f.meal_min_h, 0, 24, '餐費門檻時數', NUM_RE); if (e3) return { error: e3 };
  const e4 = ranged(f.deadline_days, 1, 365, '送單期限天數', INT_RE); if (e4) return { error: e4 };
  const keys = String(f.keys || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (keys.length > 50) return { error: '不給餐費的關鍵字最多 50 個' };
  if (keys.some((k) => k.length > 10)) return { error: '每個關鍵字 1～10 字' };
  if (new Set(keys).size !== keys.length) return { error: '關鍵字有重複' };
  const lms = [];
  for (let i = 0; i < (f.landmarks || []).length; i++) {
    const l = f.landmarks[i];
    const n = i + 1;
    if (!String(l.name || '').trim()) return { error: `第 ${n} 個地標沒填名稱` };
    const lat = Number(String(l.lat).trim());
    const lng = Number(String(l.lng).trim());
    if (String(l.lat).trim() === '' || !isFinite(lat) || lat < 21.8 || lat > 25.4) return { error: `第 ${n} 個地標緯度要在台灣範圍（21.8～25.4）` };
    if (String(l.lng).trim() === '' || !isFinite(lng) || lng < 119.3 || lng > 122.1) return { error: `第 ${n} 個地標經度要在台灣範圍（119.3～122.1）` };
    lms.push({ id: String(l.id || ''), name: String(l.name).trim(), lat, lng, on: l.on !== false });
  }
  if (lms.length > 200) return { error: '地標最多 200 筆' };
  if (new Set(lms.map((l) => l.name)).size !== lms.length) return { error: '地標名稱有重複' };
  const cfg = { rate_c: rate, park_cap: Number(f.park_cap), meal_amt: Number(f.meal_amt), meal_min_h: Number(f.meal_min_h), deadline_days: Number(f.deadline_days), nomeal_keys: keys, landmarks: lms };
  if (stayGiven) cfg.stay_cap = Number(String(f.stay_cap).trim());
  return { cfg };
}

/**
 * 一次貼上多筆地標：每行「名稱,緯度,經度」，分隔符接受半形逗號、全形逗號、Tab；空白行略過；前後空白去掉；名稱可含空格。
 * 純函式：existingNames＝畫面清單裡已有的名稱（不覆蓋、同名當錯誤）。範圍規則同 formToCfg（緯 21.8–25.4、經 119.3–122.1、總數 ≤200、名稱不可重複、名稱 ≤30 字）。
 * 回 {ok:true, items:[{name,lat,lng}]}（lat／lng 是去空白後的字串，跟畫面欄位一樣；存檔時才轉數字），或 {ok:false, errors:[{line,msg}]}（line 是文字框的第幾行，從 1 算、空白行也算；line 0＝整批的問題）。有任何一項錯就整批不收。
 */
export const LM_MAX = 200;
export const LM_NAME_MAX = 30;
const COORD_RE = /^-?\d{1,3}(\.\d+)?$/;
export function parseLandmarkPaste(text, existingNames) {
  const have = new Set((existingNames || []).map((n) => String(n || '').trim()).filter(Boolean));
  const seen = new Map();   // 本批名稱 → 第幾行
  const items = [];
  const errors = [];
  const lines = String(text === undefined || text === null ? '' : text).split(/\r\n|\r|\n/);
  lines.forEach((raw, idx) => {
    if (!raw.trim()) return;
    const n = idx + 1;
    const err = (msg) => errors.push({ line: n, msg });
    const parts = raw.split(/[,，\t]/).map((x) => x.trim());
    if (parts.length !== 3) { err(`要是「名稱,緯度,經度」三欄（現在有 ${parts.length} 欄）`); return; }
    const [name, latS, lngS] = parts;
    let bad = false;
    if (!name) { err('沒填名稱'); bad = true; }
    else if (name.length > LM_NAME_MAX) { err(`名稱最多 ${LM_NAME_MAX} 字（現在 ${name.length} 字）`); bad = true; }
    const lat = COORD_RE.test(latS) ? Number(latS) : NaN;
    const lng = COORD_RE.test(lngS) ? Number(lngS) : NaN;
    const latOk = isFinite(lat) && lat >= 21.8 && lat <= 25.4;
    const lngOk = isFinite(lng) && lng >= 119.3 && lng <= 122.1;
    if (!latOk || !lngOk) {
      const swapped = isFinite(lat) && isFinite(lng) && lat >= 119.3 && lat <= 122.1 && lng >= 21.8 && lng <= 25.4;
      err(swapped ? '緯度與經度好像填反了（緯度要在 21.8～25.4、經度要在 119.3～122.1）' : !latOk ? '緯度要在台灣範圍（21.8～25.4）' : '經度要在台灣範圍（119.3～122.1）');
      bad = true;
    }
    if (name && name.length <= LM_NAME_MAX) {
      if (have.has(name)) { err(`名稱「${name}」清單裡已經有了（不會覆蓋，要改請直接改清單裡那筆）`); bad = true; }
      else if (seen.has(name)) { err(`名稱「${name}」跟第 ${seen.get(name)} 行重複`); bad = true; }
      else seen.set(name, n);
    }
    if (!bad) items.push({ name, lat: latS, lng: lngS });
  });
  if (!errors.length && !items.length) return { ok: false, errors: [{ line: 0, msg: '沒有可加入的資料（每行「名稱,緯度,經度」）' }] };
  if (!errors.length && have.size + items.length > LM_MAX) errors.push({ line: 0, msg: `地標最多 ${LM_MAX} 筆（清單已有 ${have.size} 筆，這次要加 ${items.length} 筆）` });
  return errors.length ? { ok: false, errors } : { ok: true, items };
}

const FIELD_LABEL = { rate_c: '每公里費率', park_cap: '停車每日上限', stay_cap: '住宿每晚上限', meal_amt: '餐費金額', meal_min_h: '餐費門檻時數', deadline_days: '送單期限天數', nomeal_keys: '不給餐費關鍵字', landmarks: '地標' };
function shown(k, v) {
  if (k === 'rate_c') return `${fmtHundredth(v)} 元`;
  if (k === 'nomeal_keys') return (v || []).join('、') || '（無）';
  if (k === 'landmarks') return `${(v || []).length} 筆`;
  return String(v);
}
/** 儲存前顯示「改了什麼」：回字串陣列（空＝沒改） */
export function diffTravelCfg(before, after) {
  const out = [];
  const b = before || {};
  Object.keys(FIELD_LABEL).forEach((k) => {
    if (k === 'landmarks') return;
    if (JSON.stringify(b[k]) !== JSON.stringify(after[k])) out.push(`${FIELD_LABEL[k]}：${b[k] === undefined ? '（未設定）' : shown(k, b[k])} → ${shown(k, after[k])}`);
  });
  const bl = Array.isArray(b.landmarks) ? b.landmarks : [];
  const al = after.landmarks || [];
  const key = (l) => l.name;
  al.filter((l) => !bl.some((x) => key(x) === key(l))).forEach((l) => out.push(`新增地標：${l.name}（${l.lat}, ${l.lng}）`));
  bl.filter((l) => !al.some((x) => key(x) === key(l))).forEach((l) => out.push(`刪除地標：${l.name}`));
  al.forEach((l) => {
    const o = bl.find((x) => key(x) === key(l));
    if (o && (Number(o.lat) !== l.lat || Number(o.lng) !== l.lng || (o.on !== false) !== (l.on !== false))) out.push(`修改地標：${l.name}（${l.lat}, ${l.lng}${l.on === false ? '，停用' : ''}）`);
  });
  return out;
}


const H = 'var(--hairline, var(--line))';
const TCFG_CSS = `
${APVS_BASE_CSS}
/* ---- 差旅設定：上方說明＋儲存，下方左邊補助標準與地點、右邊修改紀錄 ---- */
.apvs-root.apvs-tcfg{container:apvs-t / inline-size}
.apvs-t-desc{display:flex;flex-direction:column;gap:4px;min-width:0}
.apvs-tgrid{display:grid;grid-template-columns:minmax(0,1fr);grid-template-areas:"main" "log" "acts";gap:var(--space-3);align-items:start}
.apvs-tmain{grid-area:main;display:flex;flex-direction:column;gap:var(--space-3);min-width:0}
.apvs-tlog{grid-area:log}
.apvs-tact{grid-area:acts;display:flex;align-items:center;gap:12px 16px;flex-wrap:wrap;padding:14px 18px;background:var(--card);border-radius:14px;box-shadow:var(--shadow)}
.apvs-tact .apvs-msg{flex:1 1 220px;min-width:0}
.apvs-tact .apvs-acts{margin-left:auto}
.apvs-ch{display:flex;align-items:center;gap:12px;padding:16px 18px 6px;flex-wrap:wrap}
.apvs-ch h2{margin:0;font-size:calc(16px * var(--fz));font-weight:700;line-height:var(--lh-tight);flex:1 1 auto;min-width:0}
.apvs-link{border:0;background:none;padding:6px 2px;font:inherit;font-size:calc(14px * var(--fz));font-weight:600;color:var(--brand);cursor:pointer;white-space:nowrap}
.apvs-link:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.apvs-cb{padding:8px 18px 18px;display:flex;flex-direction:column;gap:12px;min-width:0}
.apvs-fg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 14px}
.apvs-fld{min-width:0}
.apvs-fld>label{display:block;font-size:calc(12.5px * var(--fz));color:var(--muted);font-weight:600;margin-bottom:4px;line-height:var(--lh-tight)}
.apvs-root .apvs-fld input.input{text-align:right}
.apvs-root textarea.input{min-height:76px}

/* 地點表格 */
.apvs-lmh,.apvs-lmrow{display:grid;grid-template-columns:minmax(150px,1.6fr) minmax(96px,1fr) minmax(96px,1fr) 64px 52px;gap:10px;align-items:center;padding:8px 18px}
.apvs-lmh{background:var(--bg);color:var(--muted);font-size:calc(12.5px * var(--fz));font-weight:600;padding-top:10px;padding-bottom:10px}
.apvs-lmrow{border-top:1px solid ${H}}
.apvs-lmrow[data-on="0"] .input{color:var(--muted)}
.apvs-lmrow[data-on="0"] .apvs-lm-n .input{text-decoration:none}
.apvs-lmempty{padding:14px 18px;color:var(--muted);font-size:calc(14px * var(--fz))}
.apvs-lm-on{display:flex;align-items:center;gap:8px}
.apvs-ontx{display:none;font-size:calc(13px * var(--fz));color:var(--muted)}
.apvs-sw{position:relative;display:inline-block;width:46px;height:28px;flex:0 0 auto}
.apvs-sw input{position:absolute;left:0;top:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.apvs-knob{position:absolute;left:0;top:0;right:0;bottom:0;border-radius:999px;background:#c9c1ba;transition:background .15s;pointer-events:none}
.apvs-knob::after{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:transform .15s}
.apvs-sw input:checked+.apvs-knob{background:var(--ok)}
.apvs-sw input:checked+.apvs-knob::after{transform:translateX(18px)}
.apvs-sw input:focus-visible+.apvs-knob{outline:2px solid var(--brand);outline-offset:2px}
.apvs-paste{padding:14px 18px 18px;border-top:1px solid ${H};display:flex;flex-direction:column;gap:10px}
.apvs-paste label{font-size:calc(13px * var(--fz));font-weight:600}
.apvs-paste .apvs-acts .btn{min-height:40px}
.apvs-pmsg{font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.apvs-pmsg:empty{display:none}
.apvs-pmsg ul{margin:4px 0 0;padding-left:1.2em}

/* 修改紀錄 */
.apvs-log{list-style:none;margin:0;padding:0}
.apvs-lg{padding:12px 18px;border-top:1px solid ${H};display:flex;flex-direction:column;gap:3px;min-width:0}
.apvs-lg-ch{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;font-size:calc(14px * var(--fz));font-weight:600;overflow-wrap:anywhere}
.apvs-lg-m{font-size:calc(12.5px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.apvs-logfoot{padding:10px 18px 14px;border-top:1px solid ${H}}
.apvs-lognone{padding:4px 18px 16px;color:var(--muted);font-size:calc(14px * var(--fz));line-height:var(--lh-base)}

@container apvs-t (min-width: 900px){
  .apvs-tgrid{grid-template-columns:minmax(0,1fr) 300px;grid-template-areas:"main log" "acts log";grid-template-rows:auto 1fr}
}
@media (max-width: 860px){
  .apvs-tact{padding:14px 16px}
  .apvs-ch,.apvs-cb,.apvs-paste,.apvs-lg,.apvs-logfoot{padding-left:16px;padding-right:16px}
  .apvs-fg{grid-template-columns:repeat(2,minmax(0,1fr))}
  .apvs-lmh{display:none}
  .apvs-lmrow{grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:"n n" "la lo" "on x";gap:10px 12px;padding:14px 16px}
  .apvs-lm-n{grid-area:n}
  .apvs-lm-la{grid-area:la}
  .apvs-lm-lo{grid-area:lo}
  .apvs-lm-on{grid-area:on}
  .apvs-lm-x{grid-area:x;text-align:right}
  .apvs-lb{display:block;font-size:calc(12.5px * var(--fz));color:var(--muted);font-weight:600;margin:0 0 4px}
  .apvs-lm-on .apvs-lb{display:none}
  .apvs-ontx{display:inline}
  .apvs-acts{width:100%}
  .apvs-acts .btn{flex:1 1 0}
}
`;

function newLmId() { return 'LM' + Math.random().toString(36).slice(2, 7).toUpperCase(); }

export function mountTcfg(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let ver = 0;
  let orig = null;     // 伺服器上的 cfg
  let form = null;     // 編輯中的字串欄位
  let log = [];
  let info = { on: false, fare_ver: '' };
  let pasteText = '';  // 「一次貼上多筆」文字框內容（有錯時保留讓人改；畫面重畫也不丟）
  let pasteMsg = '';
  let pasteErr = false;
  let logAll = false;  // 修改紀錄：預設只列最近 3 筆，按「看全部」展開到 20 筆（只是畫面）

  function logHtml() {
    if (!log.length) return '<p class="apvs-lognone">還沒有修改紀錄（沒有人存過設定，目前用系統預設值）。</p>';
    const all = log.slice(0, 20);
    const shownLog = logAll ? all : all.slice(0, LOG_FOLD);
    return `<ul class="apvs-log" data-role="tcfg-log">${shownLog.map((e) => {
      const ch = Array.isArray(e.changes) ? e.changes.map((c) => (typeof c === 'string' ? c : `${FIELD_LABEL[c.field] || c.field}：${c.from === undefined ? '' : c.from} → ${c.to === undefined ? '' : c.to}`)) : [];
      const at = e.at ? ctx.fmt.datetime(e.at) : '';
      return `<li class="apvs-lg">${ch.length ? `<ul class="apvs-lg-ch">${ch.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}<div class="apvs-lg-m">第 ${esc(e.ver)} 版　${esc(at)}　${esc(e.by_name || e.by || e.updated_by || '')}</div></li>`;
    }).join('')}</ul>${all.length > LOG_FOLD ? `<div class="apvs-logfoot"><button type="button" class="apvs-link" data-act="log-more">${logAll ? '收合' : `看全部 ${all.length} 筆`}</button></div>` : ''}`;
  }
  function lmRow(l, i) {
    return `<div class="apvs-lmrow" data-role="lm-row" data-i="${i}" data-on="${l.on ? 1 : 0}">
      <div class="apvs-lm-n"><label class="apvs-lb" for="lm-name-${i}">名稱</label><input class="input" id="lm-name-${i}" data-lm="name" data-i="${i}" maxlength="30" value="${esc(l.name)}"></div>
      <div class="apvs-lm-la"><label class="apvs-lb" for="lm-lat-${i}">緯度</label><input class="input" id="lm-lat-${i}" data-lm="lat" data-i="${i}" inputmode="decimal" value="${esc(l.lat)}"></div>
      <div class="apvs-lm-lo"><label class="apvs-lb" for="lm-lng-${i}">經度</label><input class="input" id="lm-lng-${i}" data-lm="lng" data-i="${i}" inputmode="decimal" value="${esc(l.lng)}"></div>
      <div class="apvs-lm-on"><span class="apvs-sw"><input type="checkbox" id="lm-on-${i}" data-lm="on" data-i="${i}"${l.on ? ' checked' : ''}><span class="apvs-knob"></span></span><label class="apvs-sr" for="lm-on-${i}">同仁送單時可選</label><span class="apvs-ontx" aria-hidden="true">使用中</span></div>
      <div class="apvs-lm-x"><button type="button" class="apvs-del" data-act="lm-del" data-i="${i}">刪除</button></div>
    </div>`;
  }
  function pasteMsgHtml() {
    if (!pasteMsg) return '';
    const MAXSHOW = 10;
    if (!pasteErr) return esc(pasteMsg);
    const errs = pasteMsg;
    return `<p><strong>整批沒有加入，請改好後再按一次：</strong></p><ul>${errs.slice(0, MAXSHOW).map((e) => `<li>${e.line ? `第 ${esc(e.line)} 行：` : ''}${esc(e.msg)}</li>`).join('')}</ul>${errs.length > MAXSHOW ? `<p>…還有 ${esc(errs.length - MAXSHOW)} 項問題</p>` : ''}`;
  }
  function draw(msg) {
    el.innerHTML = `<style>${TCFG_CSS}</style>
      <div class="apvs-root apvs-tcfg">
        <h2 class="card-title apvs-sr">差旅設定</h2>
        <div class="apvs-t-desc">
          <p class="apvs-desc">差旅單的計算規則與常去地點。差旅餐費的費率與上限。存檔後，新送出（和被退回後再送）的單照新的設定算；已送出的單照送出當時的設定，不會回頭變。目前版本 ${esc(ver)}。</p>
          <p class="apvs-hint">票價表版本：${esc(info.fare_ver || '—')}　新送單開關：${info.on ? '開' : '關'}（開關由系統設定，這裡不能改）</p>
        </div>
        <div class="apvs-tgrid">
          <div class="apvs-tmain">
            <div class="apvs-card"><div class="apvs-ch"><h2>補助標準</h2></div>
              <div class="apvs-cb">
                <div class="apvs-fg">
                  <div class="apvs-fld"><label for="tc-rate">每公里費率（元）</label><input class="input" id="tc-rate" data-fld="rate" inputmode="decimal" value="${esc(form.rate)}"></div>
                  <div class="apvs-fld"><label for="tc-park">停車每日上限（元）</label><input class="input" id="tc-park" data-fld="park_cap" inputmode="numeric" value="${esc(form.park_cap)}"></div>
                  <div class="apvs-fld"><label for="tc-stay">住宿每晚上限（元）</label><input class="input" id="tc-stay" data-fld="stay_cap" inputmode="numeric" value="${esc(form.stay_cap)}"></div>
                  <div class="apvs-fld"><label for="tc-meal">餐費補助金額（元）</label><input class="input" id="tc-meal" data-fld="meal_amt" inputmode="numeric" value="${esc(form.meal_amt)}"></div>
                  <div class="apvs-fld"><label for="tc-minh">餐費門檻（出差滿幾小時）</label><input class="input" id="tc-minh" data-fld="meal_min_h" inputmode="decimal" value="${esc(form.meal_min_h)}"></div>
                  <div class="apvs-fld"><label for="tc-dl">送單期限（出差日起幾天內）</label><input class="input" id="tc-dl" data-fld="deadline_days" inputmode="numeric" value="${esc(form.deadline_days)}"></div>
                </div>
                <p class="apvs-hint">住宿明細每晚最多補助這個金額（核給＝發票總金額與「晚數 × 每晚上限」取小）；新送單與退回再送照這個算，已送出的單不變。</p>
                <div class="apvs-fld"><label for="tc-keys">不給餐費的地點關鍵字（一行一個，地點含這些字就不給；每個最多 10 字）</label>
                  <textarea class="input" id="tc-keys" data-fld="keys" rows="4">${esc(form.keys)}</textarea></div>
              </div>
            </div>
            <div class="apvs-card"><div class="apvs-ch"><h2>地標（同仁送單時可選，不用打地址）</h2><button type="button" class="apvs-link" data-act="lm-add">＋ 新增地標</button></div>
              <div class="apvs-cb" style="padding-bottom:12px"><p class="apvs-hint">座標請自己用地圖確認後填入（台灣範圍：緯度 21.8～25.4、經度 119.3～122.1）；存檔前會先列出改了什麼。開關打開＝同仁送單時可以選。</p></div>
              <div class="apvs-lmh" aria-hidden="true"><span>名稱</span><span>緯度</span><span>經度</span><span>使用中</span><span></span></div>
              <div data-role="lm-list">${form.landmarks.map(lmRow).join('') || '<p class="apvs-lmempty">還沒有地標。</p>'}</div>
              <div class="apvs-paste">
                <label for="lm-paste">一次貼上多筆（每行一個地標：名稱,緯度,經度）</label>
                <textarea class="input" id="lm-paste" data-paste="1" rows="4" placeholder="例：測試地標甲,24.8,120.97">${esc(pasteText)}</textarea>
                <p class="apvs-hint">逗號（半形、全形都可以）或 Tab 分隔，可直接從試算表貼上；空白行會略過。有任何一行有問題就整批都不加入，並指出是第幾行。加入後還沒存檔，請按最下面的儲存。</p>
                <div class="apvs-acts"><button type="button" class="btn btn-secondary" data-act="lm-paste-add">加入清單</button></div>
                <div data-role="lm-paste-msg" class="apvs-pmsg"${pasteErr ? ' style="color:var(--danger)"' : ''}>${pasteMsgHtml()}</div>
              </div>
            </div>
          </div>
          <div class="apvs-tact"><p class="apvs-msg" data-role="tcfg-msg">${esc(msg || '')}</p>
            <div class="apvs-acts">
              <button type="button" class="btn btn-secondary" data-act="reset">還原</button>
              <button type="button" class="btn btn-primary" data-act="save">儲存</button>
            </div>
          </div>
          <div class="apvs-card apvs-tlog"><div class="apvs-ch"><h2>修改紀錄（最近 20 版）</h2></div>${logHtml()}</div>
        </div>
      </div>`;
  }
  function setMsg(t) { const m = el.querySelector('[data-role="tcfg-msg"]'); if (m) m.textContent = t || ''; }

  async function load() {
    el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
    const r = await ctx.api.call('approvals', 'apvTravelCfgGet', {});
    if (!alive) return;
    if (!r || !r.ok || !r.data || r.dryrun) { el.innerHTML = `<div class="card" data-role="apv-error"><p class="text-muted">${esc(r && r.dryrun ? '試跑模式不讀差旅設定' : errText(r))}</p></div>`; return; }
    const d = r.data;
    orig = Object.assign({}, d.cfg || {});
    if (!Array.isArray(orig.landmarks)) orig.landmarks = Array.isArray(d.landmarks) ? d.landmarks : [];   // 後端把地標放在 data.landmarks（cfg 內沒有），合起來才能在「確認要改的地方」比出新增／刪除
    ver = d.ver !== undefined ? d.ver : (orig.ver || 0);
    info = { on: d.on === true, fare_ver: d.fare_ver || orig.fare_ver || '' };
    log = Array.isArray(d.log) ? d.log : [];
    form = cfgToForm(orig, d.landmarks);
    pasteText = ''; pasteMsg = ''; pasteErr = false; logAll = false;
    draw();
  }

  async function save() {
    const x = formToCfg(form);
    if (x.error) { setMsg(x.error); ctx.ui.toast(x.error, 'warn'); return; }
    const diffs = diffTravelCfg(orig, x.cfg);
    if (!diffs.length) { setMsg('沒有改動'); ctx.ui.toast('沒有改動', 'info'); return; }
    const body = domOf(`<p>儲存後，新送出的單照新的設定算；已送出的單不受影響。</p><ul data-role="tcfg-diff">${diffs.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>`);
    const v = await ctx.ui.dialog({ title: '確認要改的地方', body, actions: [
      { label: '取消', value: null, variant: 'secondary' }, { label: '確定儲存', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok') return;
    // 新增的地標先給暫時代號（後端若自己編號會覆蓋）
    x.cfg.landmarks.forEach((l) => { if (!l.id) l.id = newLmId(); });
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('approvals', 'apvTravelCfgSave', { expected_ver: ver, cfg: x.cfg }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r || !r.ok) {
      if (isConflict(r)) { ctx.ui.toast('這份設定剛被別人改過，已重新讀取最新版，請再確認', 'warn'); await load(); return; }
      setMsg(errText(r)); ctx.ui.toast(errText(r), 'danger'); return;
    }
    ctx.ui.toast('已儲存', 'ok');
    await load();
  }

  function addPasted() {
    const r = parseLandmarkPaste(pasteText, form.landmarks.map((l) => l.name));
    if (!r.ok) { pasteErr = true; pasteMsg = r.errors; draw(); ctx.ui.toast('整批沒有加入：' + (r.errors[0].line ? `第 ${r.errors[0].line} 行` : '') + r.errors[0].msg, 'warn'); return; }
    r.items.forEach((x) => form.landmarks.push({ id: '', name: x.name, lat: x.lat, lng: x.lng, on: true }));   // form 隨每次輸入更新，其他未存的編輯都還在
    pasteText = ''; pasteErr = false;
    pasteMsg = `已加入 ${r.items.length} 筆，還沒儲存，請按最下面的儲存`;
    draw();
    ctx.ui.toast(pasteMsg, 'ok');
  }
  function onClick(e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!b) return;
    const a = b.getAttribute('data-act');
    if (a === 'save') save();
    else if (a === 'reset') { form = cfgToForm(orig); pasteText = ''; pasteMsg = ''; pasteErr = false; draw('已還原成伺服器上的版本'); }
    else if (a === 'lm-paste-add') addPasted();
    else if (a === 'lm-add') { form.landmarks.push({ id: '', name: '', lat: '', lng: '', on: true }); draw(); }
    else if (a === 'lm-del') { form.landmarks.splice(Number(b.getAttribute('data-i')), 1); draw(); }
    else if (a === 'log-more') { logAll = !logAll; draw(); }
  }
  function onInput(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-paste')) { pasteText = t.value; return; }
    const f = t.getAttribute('data-fld');
    if (f) { form[f] = t.value; return; }
    const lm = t.getAttribute('data-lm');
    if (lm) {
      const row = form.landmarks[Number(t.getAttribute('data-i'))];
      if (row) row[lm] = lm === 'on' ? t.checked : t.value;
      if (lm === 'on' && row && t.closest) { const r = t.closest('[data-role="lm-row"]'); if (r) r.setAttribute('data-on', row.on ? '1' : '0'); }   // 停用的那列字變淡（只是畫面）
    }
  }
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onInput);
  load();
  return () => { alive = false; el.removeEventListener('click', onClick); el.removeEventListener('input', onInput); el.removeEventListener('change', onInput); };
}
