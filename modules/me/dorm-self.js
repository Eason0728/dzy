/**
 * modules/me/dorm-self.js — 住宿同仁自己的宿舍合約：首頁提醒、「我的資料」裡的「我的宿舍合約」、確認續租（2027-01-01 Eason）
 * 後端規則與開關見 apps-script/platform/DormSelf.gs（開關關、舊後端、沒有合約的人：這裡什麼都不畫）。
 * 讀＝平台 action dormMine；寫＝Mac mini 路由 svc/dorm-renew（要當場重讀宿舍後端，走法同 modules/approvals/travel-net.js）。
 * 讀不到不等於沒有合約：後端說他有（maybe），或這次登入讀到過，才顯示「暫時讀不到」；其他人不顯示，免得沒住宿的人看到宿舍字樣。
 */
'use strict';

import { BACKENDS } from '../../platform/config.js';
import { getToken } from '../../platform/auth.js';
import { routeUrl } from '../../platform/route.js';
import { isDryRun, notifyDryRun } from '../../platform/dryrun.js';

const SOON_DAYS = 30;
const LATE_MS = 4000;             // 首頁每個模組只等 5 秒：宿舍這列超過 4 秒才回來就這次不列
const RENEW_TIMEOUT_MS = 75000;   // 後端最久＝寫入前後各重讀宿舍後端一次（各 30 秒）＋排隊；等久一點，少一點「結果不明」

let seenUid = '';   // 這次開頁讀到過合約的帳號
const uidOf = (ctx) => String((ctx.user && ctx.user.id) || '');

/** 回 {state:'ok', contracts, confirm}｜{state:'off'}（沒開或舊後端）｜{state:'fail', show}（show＝這個人應該有合約，要講讀不到） */
export async function fetchMine(ctx) {
  let r = null;
  try { r = await ctx.api.call('me', 'dormMine', {}); } catch (e) { r = null; }
  const d = (r && r.data) || {};
  if (r && r.ok === true) {
    if (d.enabled === false) return { state: 'off' };
    if (d.enabled === true && Array.isArray(d.contracts)) {
      if (d.contracts.length) seenUid = uidOf(ctx);
      return { state: 'ok', contracts: d.contracts, confirm: d.confirm || {} };
    }
  }
  if (r && r.error === '不支援的操作') return { state: 'off' };
  return { state: 'fail', show: d.maybe === true || (!!seenUid && seenUid === uidOf(ctx)) };
}

/** 'terminated'｜'confirmed'（核對通過才算）｜'checking'（已送出、核對中）｜'monthly'（已轉月租、還沒確認）｜'due'（30 天內到期或剛過期）｜'later' */
export function stateOf(c, fmt) {
  if (c.terminated) return 'terminated';
  if (c.confirmed_at) return 'confirmed';
  if (c.checking) return 'checking';
  if (c.indefinite) return 'monthly';
  return c.term_end && c.term_end <= fmt.date(new Date(Date.now() + SOON_DAYS * 86400000)) ? 'due' : 'later';
}

/** 首頁待辦列。keep＝把「我的資料」提醒關掉的人也看得到（同帳號狀態） */
export async function dormAlerts(ctx) {
  const m = await fetchMine(ctx);
  const row = (level, text) => ({ level, text, view: 'profile', params: { dorm: 1 }, keep: true });
  if (m.state === 'fail' && m.show) return [row('info', '你的宿舍合約暫時讀不到，請稍後再看')];
  if (m.state !== 'ok') return [];
  return m.contracts.map((c) => {
    const s = stateOf(c, ctx.fmt);
    if (s === 'terminated') return row('warn', '你的宿舍合約已標記終止，搬走時請配合點交');
    if (s === 'monthly') return row('warn', '你的宿舍合約已轉為月租，請確認續租');
    if (s !== 'due') return null;
    const md = `${Number(c.term_end.slice(5, 7))}/${Number(c.term_end.slice(8, 10))}`;
    return row('warn', `你的宿舍合約 ${md} ${c.term_end < ctx.fmt.date(new Date()) ? '已到期' : '到期'}，請確認是否續租`);
  }).filter(Boolean);
}

let askSeq = 0;      // 首頁宿舍讀取的序號：只認最後一次開始的；送出確認也加一，讓送出前就開始的讀取作廢
let newest = null;   // {token, rows}：最後一次讀取的結果（還沒回來＝null）
let redraw = null;   // {token, at, rows}：比其他提醒晚回來的宿舍列，補畫那一次直接用，不重讀

/** 送出確認前後呼叫：之前還沒回來的首頁讀取全部不要（裡面還寫著「請確認續租」） */
function dropDormAlerts() { askSeq++; newest = null; redraw = null; }

/**
 * 首頁用：開始讀，回一個「現在拿得到的宿舍列」函式。它不等宿舍（只讓同一批回應處理完）；
 * 還沒回來就先給空的，LATE_MS 內回來而且有東西才請殼重畫這個模組一次。換帳號（token 不同）、有更新的讀取 → 晚到的丟掉。
 */
export function startDormAlerts(ctx) {
  const t0 = Date.now();
  const token = getToken();
  const held = redraw;
  redraw = null;
  if (held && held.token === token && t0 - held.at < LATE_MS) return async () => held.rows;
  const my = ++askSeq;
  newest = null;
  let taken = false;
  dormAlerts(ctx).then((rows) => {
    if (my !== askSeq || token !== getToken()) return;
    newest = { token, rows };
    if (!taken || !rows.length || Date.now() - t0 > LATE_MS || typeof ctx.refreshBadges !== 'function') return;
    redraw = { token, at: Date.now(), rows };
    ctx.refreshBadges();
  }).catch((e) => console.warn('[me] 宿舍提醒算不出來', e));
  return async () => { await new Promise((r) => setTimeout(r, 0)); taken = true; return newest && newest.token === token ? newest.rows : []; };
}

/** 送出確認。回 {ok:true, contract}｜{ok:false, error}（後端明確說沒寫入）｜null（結果不明：不可自動重送，要重讀狀態） */
export async function postRenew(contractId, textVer, fetchFn) {
  const url = routeUrl(BACKENDS.platform || '').replace(/\/api$/, '/svc/dorm-renew');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RENEW_TIMEOUT_MS);
  try {
    const res = await (fetchFn || fetch)(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, signal: ctrl.signal,
      body: JSON.stringify({ token: getToken() || '', contract_id: contractId, text_ver: textVer }) });
    const j = await res.json();
    if (j && j.ok === true && j.data && j.data.contract) return { ok: true, contract: j.data.contract };
    // code UNKNOWN＝已送出但還沒核對完，要重讀狀態
    if (j && j.ok === false && typeof j.code === 'string' && j.code !== 'UNKNOWN') return { ok: false, error: j.error || '還沒有確認，請稍後再試' };
    return null;
  } catch (e) { return null; } finally { clearTimeout(timer); }
}

const CSS = `
.me-dorm-t{padding:16px 22px 4px;font-weight:700;font-size:calc(17px * var(--fz))}
.me-dorm-f{align-items:center;justify-content:space-between}
.me-dorm-f small{flex:1 1 9em;color:var(--muted);font-size:calc(13px * var(--fz))}
.me-dorm-f .btn{min-height:44px}
@media (max-width:860px){.me-dorm-t{padding:14px 16px 2px}.me-dorm-f .btn{flex:1 1 100%;order:-1}}
`;

/** 在 slot 畫「我的宿舍合約」；沒有合約、沒開、讀不到又不確定有沒有 → slot 留空（整塊不出現） */
export async function mountDormBlock(slot, ctx, isAlive) {
  const esc = ctx.fmt.esc;
  let mine = null;
  let busy = false;

  function statusText(c, s) {
    if (s === 'terminated') return '已標記終止，搬走時請配合點交';
    if (s === 'confirmed') return `已確認續租 ${c.confirmed_at.slice(0, 10)}`;
    if (s === 'checking') return '已送出，系統核對中';
    if (s === 'monthly') return '已轉為月租，還沒確認續租';
    return s === 'due' ? '快到期，還沒確認續租' : '租約中（到期前 30 天可在這裡確認續租）';
  }

  // 「我的資料」切走後會保留 30 分鐘不重載，所以核對中、讀不到要給一顆重新整理
  const RELOAD = '<div class="me-idf me-dorm-f"><small></small><button type="button" class="btn btn-secondary" data-role="dorm-reload">重新整理</button></div>';

  function card(c) {
    const s = stateOf(c, ctx.fmt);
    const kv = (k, v) => `<div class="me-kvr"><dt>${k}</dt><dd>${esc(v)}</dd></div>`;
    return `<div class="me-card" data-role="dorm-card" data-state="${s}"><div class="me-dorm-t">我的宿舍合約</div><dl class="me-kv">
      ${kv('房間床位', c.room)}${kv('月租', ctx.fmt.money(c.rent) + ' 元')}${kv('到期日', c.indefinite ? `不定期（首期到 ${c.term_end}）` : c.term_end)}
      <div class="me-kvr"><dt>狀態</dt><dd data-role="dorm-status">${esc(statusText(c, s))}</dd></div></dl>
      ${s === 'monthly' || s === 'due' ? `<div class="me-idf me-dorm-f"><small>不續住請盡快告知人資</small>
        <button type="button" class="btn btn-primary" data-role="dorm-renew" data-id="${esc(c.contract_id)}">確認續租（月租）</button></div>` : s === 'checking' ? RELOAD : ''}</div>`;
  }
  const note = (text) => `<div class="me-card" data-role="dorm-card" data-state="fail"><div class="me-dorm-t">我的宿舍合約</div><dl class="me-kv"><div class="me-sb">${text}</div></dl>${RELOAD}</div>`;

  function draw(html) { slot.innerHTML = html ? `<style>${CSS}</style>${html}` : ''; }
  async function load() {
    const m = await fetchMine(ctx);
    if (!isAlive()) return m;
    if (m.state === 'ok') { mine = m; draw(m.contracts.map(card).join('')); }
    else draw(m.state === 'fail' && m.show ? note('暫時讀不到，請稍後再看。') : '');
    return m;
  }

  async function renew(btn) {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    const id = btn.getAttribute('data-id');
    try {
      if (!(await ctx.ui.confirm(mine.confirm.text))) return;
      if (isDryRun()) { notifyDryRun('platform', 'dorm-renew'); return; }
      ctx.ui.loading(true);
      dropDormAlerts();
      let r;
      let again = null;
      try {
        r = await postRenew(id, mine.confirm.ver);
        if (!(r && r.ok)) again = await load();   // 沒成功或結果不明：重讀狀態，不重送
      } finally { ctx.ui.loading(false); }
      dropDormAlerts();
      if (!isAlive()) return;
      const now = r && r.ok ? r.contract : again.state === 'ok' ? again.contracts.find((c) => c.contract_id === id) : null;
      if (r && r.ok) { mine.contracts = mine.contracts.map((c) => (c.contract_id === id ? now : c)); draw(mine.contracts.map(card).join('')); }
      if (now && (now.confirmed_at || now.checking)) {
        if (now.confirmed_at) ctx.ui.toast('已確認續租', 'ok');   // 核對中：卡片已寫「已送出，系統核對中」，不跳成功
        if (typeof ctx.refreshBadges === 'function') ctx.refreshBadges();
      } else if (r) ctx.ui.toast(r.error, 'danger');
      else if (again.state === 'ok') ctx.ui.toast('剛才沒有收到結果，重新讀取後還沒有確認紀錄，請再按一次', 'warn');
      else draw(note('不確定剛才有沒有送出，請過一會兒重新整理再看。'));
    } finally { busy = false; btn.disabled = false; }
  }
  slot.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-role="dorm-renew"]') : null;
    if (btn) { renew(btn); return; }
    const again = e.target && e.target.closest ? e.target.closest('[data-role="dorm-reload"]') : null;
    if (again && !busy) { again.disabled = true; load(); }
  });

  await load();
  if (isAlive() && ctx.params && ctx.params.dorm && slot.firstChild && slot.scrollIntoView) slot.scrollIntoView({ block: 'center' });
}
