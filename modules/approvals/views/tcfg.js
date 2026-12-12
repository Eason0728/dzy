/**
 * 差旅設定（docs/approvals/travel-spec.md 第 8.3 節）：每公里費率、停車每日上限、餐費金額、餐費門檻時數、送單期限天數、
 * 不給餐費關鍵字、地標清單。只有 role admin 看得到分頁（manifest platform.permex，同核決權限）。
 * 讀 apvTravelCfgGet、存 apvTravelCfgSave {expected_ver, cfg}（不符回 conflict）；每次存都在後端多一版（附加不改），下方列最近 20 版修改紀錄。
 * 欄位名沿用單上的費率快照（spec 1.3）：rate_c（每公里元數×100）、park_cap、meal_amt、meal_min_h、deadline_days、nomeal_keys，另加 landmarks。
 * 費率在畫面上輸入「每公里 4.5 元」，存給後端時換成 rate_c＝450（rateToC：只拆字串，不是任何一張單的金額）。
 */
'use strict';

import { errText, isConflict, fmtHundredth, rateToC } from '../lib.js';
import { domOf } from '../widgets.js';

const INT_RE = /^\d{1,6}$/;
const NUM_RE = /^\d{1,2}(\.\d)?$/;

/** 後端 cfg → 表單用的字串欄位 */
export function cfgToForm(cfg, landmarksFallback) {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  const lms = Array.isArray(c.landmarks) ? c.landmarks : (Array.isArray(landmarksFallback) ? landmarksFallback : []);
  return {
    rate: c.rate_c === undefined ? '' : fmtHundredth(c.rate_c),
    park_cap: c.park_cap === undefined ? '' : String(c.park_cap),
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
  return { cfg: { rate_c: rate, park_cap: Number(f.park_cap), meal_amt: Number(f.meal_amt), meal_min_h: Number(f.meal_min_h), deadline_days: Number(f.deadline_days), nomeal_keys: keys, landmarks: lms } };
}

const FIELD_LABEL = { rate_c: '每公里費率', park_cap: '停車每日上限', meal_amt: '餐費金額', meal_min_h: '餐費門檻時數', deadline_days: '送單期限天數', nomeal_keys: '不給餐費關鍵字', landmarks: '地標' };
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

function newLmId() { return 'LM' + Math.random().toString(36).slice(2, 7).toUpperCase(); }

export function mountTcfg(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let ver = 0;
  let orig = null;     // 伺服器上的 cfg
  let form = null;     // 編輯中的字串欄位
  let log = [];
  let info = { on: false, fare_ver: '' };

  function logHtml() {
    if (!log.length) return '<p class="text-muted">還沒有修改紀錄（沒有人存過設定，目前用系統預設值）。</p>';
    return `<ul data-role="tcfg-log">${log.slice(0, 20).map((e) => {
      const ch = Array.isArray(e.changes) ? e.changes.map((c) => (typeof c === 'string' ? c : `${FIELD_LABEL[c.field] || c.field}：${c.from === undefined ? '' : c.from} → ${c.to === undefined ? '' : c.to}`)) : [];
      const at = e.at ? ctx.fmt.datetime(e.at) : '';
      return `<li>第 ${esc(e.ver)} 版　${esc(at)}　${esc(e.by_name || e.by || e.updated_by || '')}${ch.length ? `<ul>${ch.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}</li>`;
    }).join('')}</ul>`;
  }
  function lmRow(l, i) {
    return `<div class="card stack" data-role="lm-row" data-i="${i}">
      <div class="form-grid-2">
        <div class="field"><label class="field-label" for="lm-name-${i}">名稱</label><input class="input" id="lm-name-${i}" data-lm="name" data-i="${i}" maxlength="30" value="${esc(l.name)}"></div>
        <div class="field"><div class="field-label">狀態</div><div class="checkbox-row"><input type="checkbox" id="lm-on-${i}" data-lm="on" data-i="${i}"${l.on ? ' checked' : ''}><label for="lm-on-${i}">同仁送單時可選</label></div></div>
        <div class="field"><label class="field-label" for="lm-lat-${i}">緯度</label><input class="input" id="lm-lat-${i}" data-lm="lat" data-i="${i}" inputmode="decimal" value="${esc(l.lat)}"></div>
        <div class="field"><label class="field-label" for="lm-lng-${i}">經度</label><input class="input" id="lm-lng-${i}" data-lm="lng" data-i="${i}" inputmode="decimal" value="${esc(l.lng)}"></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-danger" data-act="lm-del" data-i="${i}">刪除這個地標</button></div>
    </div>`;
  }
  function draw(msg) {
    el.innerHTML = `
      <div class="card stack"><div class="card-title">差旅設定</div>
        <p class="text-muted">差旅餐費的費率與上限。存檔後，新送出（和被退回後再送）的單照新的設定算；已送出的單照送出當時的設定，不會回頭變。目前版本 ${esc(ver)}。</p>
        <p class="field-hint">票價表版本：${esc(info.fare_ver || '—')}　新送單開關：${info.on ? '開' : '關'}（開關由系統設定，這裡不能改）</p></div>
      <div class="card stack">
        <div class="form-grid-2">
          <div class="field"><label class="field-label" for="tc-rate">每公里費率（元）</label><input class="input" id="tc-rate" data-fld="rate" inputmode="decimal" value="${esc(form.rate)}"></div>
          <div class="field"><label class="field-label" for="tc-park">停車每日上限（元）</label><input class="input" id="tc-park" data-fld="park_cap" inputmode="numeric" value="${esc(form.park_cap)}"></div>
          <div class="field"><label class="field-label" for="tc-meal">餐費補助金額（元）</label><input class="input" id="tc-meal" data-fld="meal_amt" inputmode="numeric" value="${esc(form.meal_amt)}"></div>
          <div class="field"><label class="field-label" for="tc-minh">餐費門檻（出差滿幾小時）</label><input class="input" id="tc-minh" data-fld="meal_min_h" inputmode="decimal" value="${esc(form.meal_min_h)}"></div>
          <div class="field"><label class="field-label" for="tc-dl">送單期限（出差日起幾天內）</label><input class="input" id="tc-dl" data-fld="deadline_days" inputmode="numeric" value="${esc(form.deadline_days)}"></div>
        </div>
        <div class="field"><label class="field-label" for="tc-keys">不給餐費的地點關鍵字（一行一個，地點含這些字就不給；每個最多 10 字）</label>
          <textarea class="input" id="tc-keys" data-fld="keys" rows="6">${esc(form.keys)}</textarea></div>
      </div>
      <div class="card stack"><div class="card-title">地標（同仁送單時可選，不用打地址）</div>
        <p class="field-hint">座標請自己用地圖確認後填入（台灣範圍：緯度 21.8～25.4、經度 119.3～122.1）；存檔前會先列出改了什麼。</p>
        <div data-role="lm-list">${form.landmarks.map(lmRow).join('') || '<p class="text-muted">還沒有地標。</p>'}</div>
        <div class="btn-row"><button type="button" class="btn btn-secondary" data-act="lm-add">新增地標</button></div></div>
      <div class="card stack"><div class="btn-row">
        <button type="button" class="btn btn-secondary" data-act="reset">還原</button>
        <button type="button" class="btn btn-primary" data-act="save">儲存</button></div>
        <p class="field-hint" data-role="tcfg-msg">${esc(msg || '')}</p></div>
      <div class="card stack"><div class="card-title">修改紀錄（最近 20 版）</div>${logHtml()}</div>`;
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

  function onClick(e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!b) return;
    const a = b.getAttribute('data-act');
    if (a === 'save') save();
    else if (a === 'reset') { form = cfgToForm(orig); draw('已還原成伺服器上的版本'); }
    else if (a === 'lm-add') { form.landmarks.push({ id: '', name: '', lat: '', lng: '', on: true }); draw(); }
    else if (a === 'lm-del') { form.landmarks.splice(Number(b.getAttribute('data-i')), 1); draw(); }
  }
  function onInput(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    const f = t.getAttribute('data-fld');
    if (f) { form[f] = t.value; return; }
    const lm = t.getAttribute('data-lm');
    if (lm) { const row = form.landmarks[Number(t.getAttribute('data-i'))]; if (row) row[lm] = lm === 'on' ? t.checked : t.value; }
  }
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onInput);
  load();
  return () => { alive = false; el.removeEventListener('click', onClick); el.removeEventListener('input', onInput); el.removeEventListener('change', onInput); };
}
