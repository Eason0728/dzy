/**
 * 待我簽（spec §7）：一張單一列，點一列開右邊面板（金額、欄位、照片縮圖、簽核進度），核准／退回固定在面板底部；離職單本人簽名關。
 * 2026-12-14：多一區「月底代墊彙整」（apvTodo.data.monthly；開關關且沒有待辦時後端不回這欄，當成空）。
 * 2026-12-22 改外觀：工具列（搜尋、種類、單位、「N 張等你簽・共 M 元」）、拿掉標題說明卡；請求與動作不變。
 * 2026-12-30「一鍵核定」：工具列一顆按鈕 → 確認清單（預設全勾）→ 逐張循序送既有的 apvDecide（不新增後端 action）。
 *   只收「單張的『核准』按鈕會出現」的單；月底代墊彙整、需本人簽名的單不在內。
 *   範圍＝清單上現在看得到的單（有搜尋／篩選就只算篩出來的）：核的是有金額的單，沒顯示在畫面上的不可以冒出來。
 */
'use strict';

import { LIST_CAP, STATUS } from '../lib.js';   // 檔尾 othersPeek 用
import { mountCardList } from '../list-view.js';
import { mountMonthly } from '../monthly.js';
import { typeTag } from '../cards.js';
import { domOf } from '../widgets.js';
import { money, errText, visibleActions, costText, refreshBadges } from '../lib.js';

const sumOf = (fs) => fs.reduce((a, f) => a + (typeof f.amount === 'number' ? f.amount : 0), 0);

// ── 一鍵核定 ──────────────────────────────────────────
const hasAct = (f, act) => visibleActions(f, 'sign').some((a) => a.act === act);
/** 同一單號只留第一張：確認清單的張數、金額、實際送出才會是同一份 */
const once = (fs) => fs.filter((f, i) => fs.findIndex((x) => x.id === f.id) === i);
/** 有「本人簽名」動作的單一律不列入一鍵核定（後端目前不會同時給核准與簽名，這是保險） */
export const approvable = (forms) => once(forms.filter((f) => hasAct(f, 'approve') && !hasAct(f, 'sign')));
export const needSign = (forms) => once(forms.filter((f) => hasAct(f, 'sign')));
/** 勾選的單 → 要送的快照（只留 id／rev／step，之後清單重讀也不影響） */
export function pickItems(forms, checked) {
  return approvable(forms).filter((f) => checked.has(f.id)).map((f) => ({ id: f.id, rev: f.rev, step: f.step }));
}
export function totalText(forms) {
  const withAmt = forms.filter((f) => typeof f.amount === 'number');
  return `已選 ${forms.length} 張${withAmt.length ? `・金額合計 NT$ ${money(sumOf(withAmt))}` : ''}`;
}

/** 後端明確回絕＝這一張確定沒核成；不在這裡的（逾時、斷線、系統例外、看不懂的回應）一律當「不知道有沒有寫進去」 */
const REFUSED = ['conflict', 'forbidden', 'not_found', 'bad_request', 'busy', 'not_inited', 'unauthorized'];

/**
 * 依序一張一張送（不並行、不重送）。send(payload) → Promise<api 回應>。
 * 回 {ok:[id], failed:[{id,msg}], unknown:{no,id}|null, unsent:[id], dryrun}
 * 停下不再送：結果不明、登入過期、試跑模式、離開待我簽畫面。
 */
export async function runApproveBatch(items, { send, onProgress, isAlive }) {
  const out = { ok: [], failed: [], unknown: null, unsent: [], dryrun: false };
  const restFrom = (i) => items.slice(i).map((x) => x.id);
  for (let i = 0; i < items.length; i++) {
    const { id, rev, step } = items[i];
    if (isAlive && !isAlive()) { out.unsent = restFrom(i); break; }
    if (onProgress) onProgress(i + 1, items.length);
    let r = null;
    try { r = await send({ id, rev, step, decision: 'approve' }); } catch (e) { r = null; }
    if (r && r.ok) {
      if (r.dryrun || (r.data && r.data.dryRun)) { out.dryrun = true; out.unsent = restFrom(i); break; }
      out.ok.push(id);
    } else if (r && REFUSED.indexOf(r.error) !== -1) {
      out.failed.push({ id, msg: errText(r) });
      if (r.error === 'unauthorized') { out.unsent = restFrom(i + 1); break; }
    } else {
      out.unknown = { no: i + 1, id };
      out.unsent = restFrom(i + 1);
      break;
    }
  }
  return out;
}

export function summaryHtml(res, esc) {
  return `<div class="stack apv-oc" data-role="apv-oc-result">
    <p data-role="apv-oc-ok">核定成功 ${res.ok.length} 張</p>
    ${res.failed.length ? `<div data-role="apv-oc-failed">沒核成 ${res.failed.length} 張：<ul>${res.failed.map((x) => `<li>${esc(x.id)}：${esc(x.msg)}</li>`).join('')}</ul></div>` : ''}
    ${res.unknown ? `<p class="apv-oc-bad" data-role="apv-oc-unknown">第 ${res.unknown.no} 張（${esc(res.unknown.id)}）結果不明${res.unsent.length ? `、後面 ${res.unsent.length} 張未送出` : ''}，請重新整理後確認</p>`
    : res.unsent.length ? `<p class="apv-oc-bad" data-role="apv-oc-unsent">未送出 ${res.unsent.length} 張</p>` : ''}
  </div>`;
}

const OC_CSS = `
.apv-oc-btn{white-space:nowrap}
@media (max-width: 860px){.apv-oc-btn{flex:1 1 100%}}
/* 中間寬度的明細面板固定蓋在右邊 360px（list-view.js）：面板開著時工具列讓出同樣寬度，按鈕往左排、不被蓋住 */
@media (min-width: 861px) and (max-width: 1339px){.apl-root[data-scope="sign"][data-panel="1"] .apl-bar{padding-right:360px}}
.apv-oc{color:var(--ink)}
.apv-oc p{margin:0}
.apv-oc ul{margin:4px 0 0;padding-left:20px;overflow-wrap:anywhere}
.apv-oc-row{display:flex;align-items:flex-start;flex-wrap:wrap;gap:3px 12px;min-height:44px;padding:10px 0;border-bottom:1px solid var(--hairline, var(--line));cursor:pointer}
.apv-oc-row input{flex:0 0 auto;width:22px;height:22px;margin:0;accent-color:var(--brand);scroll-margin:8px 0 56px}
.apv-oc-main{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:3px;overflow-wrap:anywhere}
.apv-oc-main small{color:var(--muted);font-size:calc(13px * var(--fz))}
.apv-oc-why{flex:0 0 100%;box-sizing:border-box;padding-left:34px;font-size:calc(13px * var(--fz));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.apv-oc-main b{white-space:nowrap}
.apv-oc-amt{flex:0 0 auto;white-space:nowrap;font-variant-numeric:tabular-nums}
.apv-oc-total{position:sticky;bottom:0;background:var(--card);padding:10px 0 4px;font-weight:700;box-shadow:0 4px 0 var(--card)}
.apv-oc-bad{color:var(--danger)}`;

export function confirmHtml(forms, skipped, esc, filtered, why = () => '—') {
  const rows = forms.map((f) => {
    const who = f.sender ? [f.sender.name, f.sender.unit_name].filter(Boolean).join('・') : '';
    const more = [f.subject && f.subject.name ? `對象：${f.subject.name}` : '', f.cost_unit ? costText(f.cost_unit, f.type) : ''].filter(Boolean).join('　');
    return `<label class="apv-oc-row" data-role="apv-oc-row" data-id="${esc(f.id)}">
      <input type="checkbox" value="${esc(f.id)}" checked>
      <span class="apv-oc-main"><span>${typeTag(f.type, esc)} <b>${esc(f.id)}</b></span><small>${esc(who)}</small>${more ? `<small>${esc(more)}</small>` : ''}${f.warn_n > 0 ? `<span><span class="tag tag-warn">有 ${esc(f.warn_n)} 項要注意</span></span>` : ''}</span>
      <b class="apv-oc-amt">${typeof f.amount === 'number' ? `NT$ ${esc(money(f.amount))}` : ''}</b>
      <small class="apv-oc-why">事由：<span data-role="apv-oc-why" data-id="${esc(f.id)}">${esc(why(f))}</span></small>
    </label>`;
  }).join('');
  return `<div class="apv-oc" data-role="apv-oc-confirm"><style>${OC_CSS}</style>
    ${filtered ? `<p data-role="apv-oc-scope"><b>只列目前篩選出的 ${forms.length} 張</b>，清單上沒顯示的單不會核定</p>` : ''}
    <div>${rows}</div>
    ${skipped ? `<p data-role="apv-oc-skip">另有 ${skipped} 張需要親自簽名，請個別處理</p>` : ''}
    <div class="apv-oc-total" data-role="apv-oc-total">${esc(totalText(forms))}</div>
  </div>`;
}

/** 確認清單 → 逐張送 → 重讀清單＋摘要。forms＝清單上看得到的單；env: {filtered, isAlive(), setLeave(fn), refresh(), view（list-view 給 bar.bind 的那組：loaded、loadReasons、printReason）} */
async function oneClick(ctx, forms, env) {
  const esc = ctx.fmt.esc;
  const list = approvable(forms);
  if (!list.length) return;
  // 事由（跟清單卡片同一個取法）：讀過的直接帶，沒讀過的開框後補讀。沒寫事由時卡片拿單號頂著，這裡單號已經列了，寫「—」
  const why = (f) => { const t = env.view.printReason(f); return t && t !== f.id ? t : ''; };
  const body = domOf(confirmHtml(list, needSign(forms).length, esc, env.filtered, (f) => why(f) || '讀取中…'));
  const answer = ctx.ui.dialog({ title: '一鍵核定', body, actions: [
    { label: '取消', value: null, variant: 'secondary' }, { label: `確認核定 ${list.length} 張`, value: 'ok', variant: 'primary' }] });
  const okBtn = body.closest('.dialog').querySelector('.dialog-actions .btn-primary');
  const checked = () => new Set(Array.from(body.querySelectorAll('input:checked')).map((x) => x.value));
  body.addEventListener('change', () => {
    const on = checked();
    const sel = list.filter((f) => on.has(f.id));
    body.querySelector('[data-role="apv-oc-total"]').textContent = totalText(sel);
    okBtn.textContent = `確認核定 ${sel.length} 張`;
    okBtn.disabled = !sel.length;
  });
  // 共用對話框（platform/ui.js）的 Tab 只在按鈕之間繞，勾選框走不到：這個框開著時自己接手 Tab
  const box0 = body.closest('.dialog');
  const onTab = (e) => {
    if (e.key !== 'Tab' || !box0.isConnected) return;
    const els = Array.from(box0.querySelectorAll('input, button')).filter((x) => !x.disabled);
    const i = els.indexOf(document.activeElement);
    const next = els[i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + els.length) % els.length];
    e.preventDefault();
    e.stopPropagation();
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  };
  // 離開待我簽就把確認框關掉。切分頁會 unmount（setLeave）；切到別的功能只是收起來（keepAlive），要看 hashchange
  const leave = () => answer.close(null);
  env.setLeave(leave);
  window.addEventListener('hashchange', leave);
  window.addEventListener('keydown', onTab, true);
  // 事由一張一張補（併發、快取走清單那套），不擋按鈕；只改畫面上的字，要送哪幾張早在 list 定好了。
  // 只認清單現在那一版（loaded 取最後一筆）：清單中途重讀、單子不在了就停，免得一直重讀
  let asking = true;
  list.forEach(async (f) => {
    await env.view.loadReasons(() => (asking ? env.view.loaded().filter((x) => x.id === f.id).slice(-1) : []), () => {});
    const cell = Array.from(body.querySelectorAll('[data-role="apv-oc-why"]')).find((x) => x.getAttribute('data-id') === f.id);
    if (cell) cell.textContent = why(f) || '—';
  });
  const choice = await answer;
  asking = false;
  window.removeEventListener('keydown', onTab, true);
  window.removeEventListener('hashchange', leave);
  env.setLeave(null);
  if (choice !== 'ok') return;
  const items = pickItems(list, checked());
  if (!env.isAlive() || !items.length) { ctx.ui.toast('沒有核定任何單，請回「待我簽」再按一次「一鍵核定」', 'warn'); return; }

  // 進度框沒有按鈕；送出期間蓋住畫面。按 Esc、點灰底、手機返回關掉它就再開回來
  const progress = domOf('<p data-role="apv-oc-progress" role="status"></p>').firstChild;
  let running = true;
  let box = null;
  const hold = () => {
    box = ctx.ui.dialog({ title: '核定中，請不要關閉', body: progress, actions: [] });
    box.then(() => { if (running) hold(); });
  };
  hold();
  const res = await runApproveBatch(items, {
    send: (payload) => ctx.api.call('approvals', 'apvDecide', payload),
    onProgress: (i, n) => { progress.textContent = `第 ${i} 張／共 ${n} 張`; },
    isAlive: env.isAlive
  });
  running = false;
  box.close(null);
  if (env.isAlive()) env.refresh();   // 跟單張核准一樣重讀清單（不等它讀完，摘要先出來）
  if (res.dryrun) { ctx.ui.toast('試跑模式，未真的送出', 'info'); return; }
  refreshBadges(ctx);   // 成功、部分失敗、中途停下都重算一次；放在清單重讀送出之後，清單不會被併批拖住
  await ctx.ui.dialog({ title: '一鍵核定結果', body: domOf(`<style>${OC_CSS}</style>${summaryHtml(res, esc)}`), actions: [{ label: '知道了', value: null, variant: 'primary' }] });
}

export function mountSign(el, ctx) {
  let mon = null;
  let alive = true;
  let loadedCount = 0;   // 這次載入的張數（用來判斷清單有沒有被篩掉）
  let shown = [];        // 清單上現在看得到的單：list-view 每次重畫清單都拿它呼叫 summary
  let btn = null;
  let panelHost = null;
  let closeConfirm = null;   // 確認框開著時＝關掉它
  const setShown = (fs) => { shown = fs; if (btn) btn.hidden = !approvable(fs).length; };
  const unmount = mountCardList(el, ctx, {
    scope: 'sign',
    empty: '目前沒有等你簽的單',
    emptyGo: true,
    peek: othersPeek(ctx),
    summary: (fs) => {
      setShown(fs);
      return fs.length ? `${fs.length} 張等你簽・共 ${money(sumOf(fs))} 元` : '';
    },
    bar: {
      html: () => '',
      right: () => `<style>${OC_CSS}</style><button type="button" class="btn btn-primary apv-oc-btn" data-role="apv-oneclick" hidden>一鍵核定</button>`,
      bind: (bar, reload, view) => {
        btn = bar.querySelector('[data-role="apv-oneclick"]');
        btn.addEventListener('click', async () => {
          if (btn.disabled) return;
          btn.disabled = true;
          try {
            await oneClick(ctx, shown.slice(), { view, filtered: shown.length < loadedCount,isAlive: () => alive, setLeave: (fn) => { closeConfirm = fn; }, refresh: () => { if (panelHost) panelHost.close(); reload(); } });
          } finally { btn.disabled = false; }
        });
      }
    },
    extra: (slot, reload, host) => {
      panelHost = host;
      mon = mountMonthly(slot, ctx, { scope: 'sign', title: '月底代墊彙整', host, onChanged: reload });
      return mon;
    },
    load: async () => {
      setShown([]);
      const r = await ctx.api.call('approvals', 'apvTodo', {});
      if (!r || !r.ok) return r || { ok: false };
      const lists = (Array.isArray(r.data && r.data.monthly) ? r.data.monthly : []).filter((m) => m && m.act !== 'resend');
      if (mon) mon.set(lists, false);
      const forms = Array.isArray(r.data && r.data.sign) ? r.data.sign : [];
      loadedCount = forms.length;
      return { ok: true, empty: lists.length ? '沒有其他等你簽的單' : undefined, sections: [{ forms }] };
    }
  });
  return () => { alive = false; if (closeConfirm) closeConfirm(); unmount(); };
}

// ── 系統管理員：「所有人待簽的單」（2026-12-31），只能看、不能代簽 ──
// 另外讀 apvList、交給 list-view 的 peek 區；不進 apvTodo.sign，所以一鍵核定、張數與金額合計都算不到它（後端回的 can 照原樣，不靠它分）。
// 只認 role admin：人資、管理部有 platform.staff，apvList 也會回全部給他們，不可用權限碼判斷
/** 單子的格式對不對：單號、種類要有字，狀態要是認得的，關卡的候選人有給就要是清單。不對的不可被篩選默默丟掉、變成「沒有人有待簽的單」 */
const goodForm = (f) => {
  const text = (v) => typeof v === 'string' && v.trim() !== '';
  const steps = (f && f.route && f.route.steps) || [];
  return !!f && text(f.id) && text(f.type) && text(f.status) && Object.keys(STATUS).indexOf(f.status) !== -1
    && Array.isArray(steps) && steps.every((x) => !x || x.candidates == null || Array.isArray(x.candidates));
};
export function othersPeek(ctx) {
  if (!ctx.user || ctx.user.role !== 'admin') return null;
  return {
    title: '所有人待簽的單', note: '只能看，不能代簽', empty: '目前沒有人有待簽的單', cap: `只載入最近 ${LIST_CAP} 張，可能不完整`,
    load: async () => {
      const r = await ctx.api.call('approvals', 'apvList', { status: 'signing' });
      if (!r || !r.ok) return r || { ok: false };
      const all = r.data && r.data.forms;
      if (!Array.isArray(all) || !all.every(goodForm)) return { ok: false, error: '回應格式不對' };
      // 後端用單上存的狀態篩，回來的可能已變成找不到簽核人（在「待我辦」）或已簽完：不算待簽
      return { ok: true, capped: all.length >= LIST_CAP, forms: all.filter((f) => f.status === 'signing') };
    }
  };
}
