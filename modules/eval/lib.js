/**
 * modules/eval/lib.js — 績效評核共用小工具：樣式、星等元件、草稿、等待鈕、季度文字。
 * 計分不在這裡（後端 EvalCalc.gs 算；前端即時小計用 modules/eval-shared/calc.js）。
 */
'use strict';

export const STYLE = `
.ev-wrap{display:flex;flex-direction:column;gap:16px;max-width:860px}
.ev-note{color:var(--muted);font-size:calc(14px*var(--fz));line-height:1.6}
.ev-person{border:1px solid var(--line);border-radius:var(--radius);background:var(--card)}
.ev-person>summary{cursor:pointer;padding:12px 14px;font-weight:600;display:flex;gap:8px;align-items:center;list-style:none}
.ev-person>summary::-webkit-details-marker{display:none}
.ev-person[open]>summary{border-bottom:1px solid var(--line)}
.ev-person .ev-body{padding:8px 14px 14px;display:flex;flex-direction:column;gap:14px}
.ev-cat{font-weight:700;margin-top:4px}
.ev-item{display:flex;flex-direction:column;gap:6px}
.ev-item-label{font-weight:600}
.ev-stars{display:flex;gap:4px}
.ev-star{width:40px;height:40px;border-radius:8px;border:1px solid var(--line);background:var(--card);font-size:calc(22px*var(--fz));line-height:1;cursor:pointer;color:#bbb}
.ev-star.on{color:var(--warn);border-color:var(--warn);background:var(--warn-light)}
.ev-star:disabled{cursor:default}
.ev-levels{font-size:calc(13px*var(--fz));color:var(--muted);margin:0;padding-left:0;list-style:none}
.ev-levels li.on{color:var(--ink);font-weight:600}
.ev-state{font-size:calc(13px*var(--fz));color:var(--muted);font-weight:400;margin-left:auto}
.ev-state.done{color:var(--ok)}
.ev-table td.num,.ev-table th.num{text-align:right;font-variant-numeric:tabular-nums}
.ev-table tr.sub td{font-weight:700;background:var(--bg)}
.ev-table tr.grand td{font-weight:700;border-top:2px solid var(--line)}
.ev-down{color:var(--danger)}
.ev-msg{border-left:3px solid var(--line);padding:6px 10px;margin:6px 0;white-space:pre-wrap}
.ev-msg small{display:block;color:var(--muted);margin-top:4px}
.ev-hl{background:var(--warn-light)}
.ev-row-act{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ev-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media (max-width:640px){.ev-grid2{grid-template-columns:1fr}.ev-star{width:36px;height:36px}}
/* ---- 單位結果（2026-12-22 外觀改版）：工具列、摘要四格、藍色說明、總覽表（手機變一人一張卡）---- */
.ev-wrap.ev-wide{max-width:none}
.evr-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.evr-bar2{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.evr-sp{flex:1 1 auto}
.evr-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.evr-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.evr-sel{appearance:none;-webkit-appearance:none;height:40px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px*var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.evr-sum{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden}
.evr-cell{padding:14px 18px;min-width:0}
.evr-cell+.evr-cell{border-left:1px solid var(--line)}
.evr-k{font-size:calc(13.5px*var(--fz));color:var(--muted)}
.evr-v{font-size:calc(28px*var(--fz));font-weight:700;line-height:1.25;margin-top:2px}
.evr-v small{font-size:calc(18px*var(--fz));font-weight:600}
.evr-vt{font-size:calc(22px*var(--fz))}
.evr-s{font-size:calc(13px*var(--fz));color:var(--muted);margin-top:2px}
.evr-bar{height:6px;border-radius:99px;background:var(--line);margin-top:8px;overflow:hidden}
.evr-bar i{display:block;height:100%;background:var(--brand);border-radius:99px}
.evr-info{display:flex;align-items:center;gap:10px;padding:11px 16px;border-radius:12px;background:color-mix(in srgb,var(--brand) 9%,var(--card));color:var(--brand);font-size:calc(14px*var(--fz));line-height:1.5}
.evr-i{flex:0 0 auto;width:18px;height:18px;border:1.5px solid currentColor;border-radius:50%;font-size:calc(12px*var(--fz));font-weight:700;display:inline-flex;align-items:center;justify-content:center}
.evr-short{display:none}
.evr-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden}
.evr-title-row{padding:14px 18px 10px;font-weight:700}
.evr-wrap{border:0;border-radius:0;overflow-x:visible}
.evr-table{min-width:0;width:100%}
.evr-table th{font-size:calc(12.5px*var(--fz-tbl));color:var(--muted);white-space:nowrap}
.evr-table td{vertical-align:middle}
.evr-name a{font-weight:600;color:var(--ink);text-decoration:none}
.evr-title{color:var(--muted)}
.evr-dash{color:var(--muted);opacity:.55}
.evr-ok{color:var(--ok);font-weight:600}
.evr-total strong{font-size:calc(16px*var(--fz))}
.evr-tier{display:block;color:var(--muted);font-size:calc(12px*var(--fz));font-weight:400}
.evr-none{background:var(--bg);color:var(--muted)}
.evr-actc{text-align:right;white-space:nowrap}
.evr-act{color:var(--brand);font-weight:600;text-decoration:none}
.evr-mline{display:none}
.ev-warn-card{border-left:4px solid #d97706;background:#fff7ed}
.ev-warn-card p{margin:4px 0}
@media (max-width:860px){
  .evr-bar2{gap:8px}
  .evr-bar2 .evr-selw:first-child{flex:1 1 100%}
  .evr-bar2 .evr-selw:first-child .evr-sel{width:100%}
  .evr-sp{display:none}
  .evr-bar2 .btn{flex:0 0 auto;margin-left:0}
  .evr-sum{grid-template-columns:repeat(3,minmax(0,1fr))}
  .evr-c4{display:none}
  .evr-cell{padding:12px 14px}
  .evr-v{font-size:calc(24px*var(--fz))}
  .evr-long{display:none}.evr-short{display:inline}
  .evr-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
  .evr-table,.evr-table tbody{display:block}
  .evr-table tr{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:baseline;column-gap:8px;row-gap:2px;padding:12px 16px;border-bottom:1px solid var(--line)}
  .evr-table td{display:block;border:0;padding:0}
  .evr-table td.evr-name{grid-column:1;grid-row:1;font-size:calc(16px*var(--fz))}
  .evr-table td.evr-title{grid-column:2;grid-row:1;font-size:calc(13.5px*var(--fz))}
  .evr-table td.evr-total{grid-column:3;grid-row:1;text-align:right}
  .evr-table td.evr-tier,.evr-table .evr-tier{display:none}
  .evr-table td.evr-mline{display:block;grid-column:1/3;grid-row:2;color:var(--muted);font-size:calc(13.5px*var(--fz))}
  .evr-table td.evr-actc{grid-column:3;grid-row:2;font-size:calc(13.5px*var(--fz))}
  .evr-table td.evr-hide-m{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .evr-table tr.evr-note-row td.ev-note{grid-column:1/4;grid-row:2}
  .evr-table td.evr-mline{min-width:0;white-space:normal;overflow-wrap:anywhere}
  .evr-table tr[data-hidden] td.evr-mline{grid-column:1/4;grid-row:3}
}
.evr-empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding:48px 20px;background:var(--card);border-radius:14px;box-shadow:var(--shadow)}
.evr-empty h3{margin:0;font-size:calc(18px*var(--fz))}
.evr-empty p{margin:0;color:var(--muted);font-size:calc(14.5px*var(--fz));max-width:360px;line-height:1.6}
.evr-empty-i{width:44px;height:44px;border-radius:50%;background:var(--bg);color:var(--muted);display:flex;align-items:center;justify-content:center;font-size:calc(22px*var(--fz))}
@media print{.ev-noprint{display:none!important}.ev-print-head{display:block!important}}
.ev-print-head{display:none;font-size:calc(18px*var(--fz));font-weight:700;margin-bottom:8px}
`;

export function addStyle(el) {
  const s = document.createElement('style');
  s.textContent = STYLE;
  el.appendChild(s);
}

/** '2026-Q4' → '2026 年第 4 季' */
export function qLabel(q) {
  const m = /^(\d{4})-Q([1-4])$/.exec(String(q || ''));
  return m ? `${m[1]} 年第 ${m[2]} 季` : String(q || '');
}

// 顯示用四捨五入到一位；同後端 evRound1_ 先收斂 12 位有效數字（15.15 不會顯示成 15.1）
export const r1 = (n) => (n === null || n === undefined || n === '' ? '—' : String(Math.round(Number((Number(n) * 10).toPrecision(12))) / 10));

/**
 * 慢動作按鈕（舊站 btnWaiting）：顯示「文字…」，一秒後起「文字… N 秒」。回傳 done(enable=true)。
 */
export function btnWaiting(btn, text) {
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = text + '…';
  const t0 = Date.now();
  const timer = setInterval(() => { btn.textContent = `${text}… ${Math.floor((Date.now() - t0) / 1000)} 秒`; }, 1000);
  return (enable = true) => { clearInterval(timer); btn.textContent = orig; btn.disabled = !enable; };
}

/** 草稿（只認本人；比照稽核草稿 dzy.u.<user id>.*）。localStorage 失敗一律忽略 */
export function draftKey(ctx, kind, quarter) {
  const uid = ctx.user && ctx.user.id ? ctx.user.id : 'anon';
  return `dzy.u.${uid}.ev_draft_${kind}_${quarter}`;
}
export function draftLoad(key) { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
export function draftSave(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* 無痕或滿了：忽略 */ } }
export function draftClear(key) { try { localStorage.removeItem(key); } catch (e) { /* 忽略 */ } }

/**
 * 一題星等：label＋五顆星＋五級說明（預設展開，Eason 2026-10-02 指定）。
 * onChange(value)；value 1～5 或 null。readOnly 時不能點。
 */
export function starItem(esc, item, value, onChange, readOnly) {
  const box = document.createElement('div');
  box.className = 'ev-item';
  box.setAttribute('data-role', 'ev-item');
  box.setAttribute('data-key', item.key);
  const lv = Array.isArray(item.levels) ? item.levels : [];
  box.innerHTML = `<div class="ev-item-label">${esc(item.label)}</div>
    <div class="ev-stars" role="radiogroup" aria-label="${esc(item.label)}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="ev-star" data-star="${n}" aria-label="${n} 顆星" ${readOnly ? 'disabled' : ''}>★</button>`).join('')}</div>
    ${lv.length ? `<ul class="ev-levels">${lv.map((t, i) => `<li data-lv="${5 - i}">${5 - i}★ ${esc(t)}</li>`).join('')}</ul>` : ''}`;
  let v = value || null;
  const paint = () => {
    box.querySelectorAll('.ev-star').forEach((b) => b.classList.toggle('on', v !== null && Number(b.dataset.star) <= v));
    box.querySelectorAll('.ev-levels li').forEach((li) => li.classList.toggle('on', v !== null && Number(li.dataset.lv) === v));
  };
  if (!readOnly) {
    box.querySelectorAll('.ev-star').forEach((b) => b.addEventListener('click', () => { v = Number(b.dataset.star); paint(); onChange && onChange(v); }));
  }
  paint();
  return box;
}

/** 一組題目（態度／表現）→ 回傳 {el, values()}；values 長度＝題數，未評為 null */
export function starGroup(esc, title, bank, initial, onChange, readOnly) {
  const el = document.createElement('div');
  el.className = 'ev-cat-wrap';
  const vals = bank.map((_, i) => (initial && initial[i]) || null);
  const h = document.createElement('div');
  h.className = 'ev-cat';
  h.textContent = title;
  el.appendChild(h);
  bank.forEach((it, i) => el.appendChild(starItem(esc, it, vals[i], (v) => { vals[i] = v; onChange && onChange(); }, readOnly)));
  return { el, values: () => vals.slice(), complete: () => vals.every((v) => v !== null) };
}

/** 後端 evFail_(code, message) 的錯誤碼 → 人話（沒帶 message 時用；對照 apps-script/platform/Eval.gs） */
const ERR_ZH = {
  window_closed: '現在不是填寫期間（每季第一個月 1～5 號）',
  bad_request: '資料格式不對，請檢查後再試',
  forbidden: '沒有權限',
  unauthorized: '登入已過期，請重新登入',
  duplicate: '已經有一筆相同的資料',
  not_in_unit: '這位同仁不在你的單位',
  not_inited: '績效評核還沒初始化，請系統管理員先設定',
  no_scope: '你目前沒有可評核的對象',
  finalized: '這一季已經定稿，不能再改',
  busy: '系統忙碌中，請稍後再試',
  published: '這一季成績已公布，不能再改分；要改請人資先解除公布',
  no_ratings: '這一季這位同仁沒有任何評分，不能打分',
  window_open: '填寫期間（每季第一個月 1～5 號）不能定稿，6 號以後再定稿'
};
/**
 * 錯誤回應 → 給人看的字。平台 api.js transformResponse_ 會把後端 {ok:false, error:code, message:文字} 壓成
 * {error: code, data:{message}}（2026-10-29 資料帶入測試：畫面只剩「儲存失敗：window_closed」）→ 先讀 data.message，
 * 再讀 message，再把已知碼翻中文，最後才原樣顯示 error。
 */
export function errText(r) {
  if (!r) return '連不上伺服器，請稍後再試';
  const m = (r.data && typeof r.data.message === 'string' && r.data.message) || (typeof r.message === 'string' && r.message) || '';
  if (m) return m;
  const code = typeof r.error === 'string' ? r.error : '';
  return ERR_ZH[code] || code || '發生錯誤';
}
