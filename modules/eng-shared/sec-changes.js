/** modules/eng-shared/sec-changes.js — 變更單與預算：四格金額＋還在跑的一張一張卡（四步進度、下一步按鈕）＋完工的收成一列 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';
import { CHANGE_STEPS } from './consts.js';

const AT = { wait: 1, signed: 2, work: 3, done: 4 };       // 現在在第幾步（前面的都做完了）

function stateTag(c) {
  if (c.state === 'wait') return U.tag(`等簽回・第 ${c.waitDays || 1} 天`, 'warn');
  if (c.state === 'signed') return U.tag('可以通知廠商', 'info');
  return U.tag('廠商施工中', 'info');
}
/** 卡片最下面：還沒簽回＝一顆整排主按鈕（下面兩個小動作：改這張、作廢）；簽回之後＝左邊看簽回的報價單、右邊下一步 */
function nextStep(c, v) {
  const attrs = { 'data-no': c.no };
  if (c.state === 'wait') {
    return v.edit
      ? U.btn(`${U.icon.camera}<span>上傳簽回的報價單</span>`, 'chg-signed', { kind: 'primary', block: true, attrs })
        + `<div class="eng-cg-m2">${U.link('改這張單', 'chg-edit', attrs)}${U.link('作廢這張單', 'chg-void', attrs)}</div>`
      : '';
  }
  const file = U.link(`${U.icon.file}<span>簽回的報價單</span>`, 'chg-file', attrs);
  const go = !v.edit ? '' : c.state === 'signed' ? U.btn('通知廠商了', 'chg-notify', { kind: 'primary', attrs }) : U.btn('廠商完工了', 'chg-finish', { kind: 'tonal', attrs });
  return `<div class="eng-cg-f">${file}${go}</div>`;
}
function openCard(c, v) {
  const at = AT[c.state];
  const dates = [C.d(c.opened), c.signed ? C.d(c.signed) : '', c.notified ? C.d(c.notified) : '', c.finished ? C.d(c.finished) : ''];
  return U.card(`<div class="eng-cg-h"><span>變更單 ${U.esc(c.no)}</span>${stateTag(c)}</div>
    <div class="eng-cg-m"><h3>${U.esc(c.title)}</h3><b>${U.signed(c.amt)}</b></div>
    <p class="eng-cg-s">${U.esc(c.vendor)}・${c.days ? `工期多 ${c.days} 天` : '不影響工期'}</p>
    ${U.flow(CHANGE_STEPS.map((text, i) => ({ text, sub: i < at ? dates[i] : '', state: i < at ? 'done' : i === at ? 'now' : 'todo' })))}
    ${nextStep(c, v)}`, 'eng-cg');
}
/** 完工的：一張一列，點下去看簽回的報價單 */
const doneRow = (c) => U.row({
  title: `${U.esc(c.no)}　${U.esc(c.title)}`, right: U.signed(c.amt), sub: `${U.esc(c.vendor)}・${C.d(c.signed)} 簽回`,
  rightSub: U.okMark(`${C.d(c.finished)} 完工`), chevron: true, act: 'chg-file', attrs: { 'data-no': c.no }
});

export default {
  id: 'changes', name: '變更單與預算', short: '變更單',
  can: (v) => v.changes,
  today(p, v) {
    const one = (c) => ({ title: c.state === 'wait' ? `變更單 ${c.no} 等加盟主簽回` : `變更單 ${c.no} 已簽回，還沒通知廠商`, sub: c.state === 'wait' ? `第 ${c.waitDays} 天 · ${c.title}` : c.title, alertTail: c.state === 'wait' ? `第 ${c.waitDays} 天` : '', go: { id: p.id, tab: 'changes' } });
    return p.c.changes.stuck.filter((c) => v.eng || c.state === 'wait').map(one);
  },
  badge(p) { return p.c.changes.stuck.length; },
  page(p, v) {
    const s = p.c.changes;
    const b = C.budgetLine(p, U.money);
    const live = p.changes.filter((c) => c.state !== 'done');
    const done = p.changes.filter((c) => c.state === 'done');
    const busy = live.some((c) => c.state === 'wait' || c.state === 'signed');     // 已經有一顆主按鈕了
    return U.kpis([
      { k: '原預算', v: U.money(p.budget), s: '簽約時的金額' },
      { k: '已簽回的變更', v: s.countedN ? U.signed(s.delta) : '0', s: s.countedN ? `${s.countedN} 張` : '還沒有' },
      { k: '預估總額', v: U.money(s.est), s: b.text, bad: b.kind === 'bad', ok: b.kind === 'ok' },
      { k: '已請款', v: U.money(p.billed), s: `佔預估總額 ${s.billedPct}%`, link: v.edit ? U.link('登記請款', 'chg-bill') : '' }
    ], s.waitN ? `<span>另有 ${s.waitN} 張等簽回 <b>${U.signed(s.waitSum)}</b>，簽回後才算進預估總額</span>` : '')
      + (v.edit ? U.btn(`${U.icon.plus}<span>開變更單</span>`, 'chg-new', { kind: busy ? 'outline' : 'primary', block: true }) : '')
      + (live.length ? `<div class="eng-cg-grid eng-stack">${live.map((c) => openCard(c, v)).join('')}</div>` : '')
      + (done.length ? U.card(U.cardHead(`已完工 ${done.length} 張`) + done.map(doneRow).join('')) : '')
      + (p.changes.length ? '' : U.empty('還沒有變更單', '現場要改東西時，先開單給加盟主簽'));
  },
  /** 下一層：簽回的報價單（點「簽回的報價單」或已完工的那一列） */
  sub(p, v, params) {
    if (!params.no || !params.file) return null;
    const c = (p.changes || []).find((x) => x.no === params.no);
    if (!c) return { crumb: { backText: '變更單', backGo: { id: p.id, tab: 'changes' }, title: '找不到這張變更單' }, html: U.empty('找不到這張變更單', '可能已經作廢了') };
    const files = c.files || [];
    const cur = Math.min(Math.max(0, Number(params.f) || 0), Math.max(0, files.length - 1));
    return {
      crumb: { backText: '變更單', backGo: { id: p.id, tab: 'changes' }, title: `變更單 ${U.esc(c.no)} 簽回的報價單` },
      html: U.lead(`${U.esc(c.title)}　${U.signed(c.amt)}`, `${U.esc(c.vendor)} · ${c.signed ? C.d(c.signed) + ' 簽回' : '還沒簽回'}`)
        + (files.length
          ? U.card(files.map((f, i) => U.row({ title: U.esc(f), sub: i === cur ? '正在看這一份' : '點一下看', lead: U.icon.file, chevron: i !== cur, act: 'go', attrs: C.goAttr({ id: p.id, tab: 'changes', no: c.no, file: 1, f: i }), sel: i === cur })).join(''))
            + U.card(`<div class="eng-prev"><div class="eng-prev-pg" role="img" aria-label="報價單預覽（示範）"><i></i><i></i><i></i><i></i><i></i></div><p>示範預覽：正式版這裡會顯示加盟主簽回的報價單原檔（${U.esc(files[cur])}）</p></div>`)
          : U.empty('還沒有簽回的報價單', '加盟主簽好之後，拍照或選檔上傳'))
    };
  },
  footer() { return null; },
  async on(act, el, env) {
    const no = el.getAttribute('data-no');
    const pid = env.p && env.p.id;
    if (act === 'chg-new') { env.nav({ id: pid, tab: 'changes', form: 'chg-new' }); return true; }
    if (act === 'chg-edit') { env.nav({ id: pid, tab: 'changes', form: 'chg-edit', no }); return true; }
    if (act === 'chg-signed') { env.nav({ id: pid, tab: 'changes', form: 'chg-signed', no }); return true; }
    if (act === 'chg-bill') { env.nav({ id: pid, tab: 'changes', form: 'chg-bill' }); return true; }
    if (act === 'chg-file') { env.nav({ id: pid, tab: 'changes', no, file: 1, f: 0 }); return true; }
    if (act === 'chg-notify') {
      if (!(await env.confirm(`變更單 ${no} 要通知廠商開工了嗎？`))) return true;
      await env.run(() => Store.notifyVendor(pid, no), '記下了：已通知廠商');
      return true;
    }
    if (act === 'chg-finish') {
      if (!(await env.confirm(`變更單 ${no} 廠商完工了嗎？`))) return true;
      await env.run(() => Store.finishChange(pid, no), '記下了：廠商完工');
      return true;
    }
    if (act === 'chg-void') {
      if (!(await env.confirm(`要作廢變更單 ${no} 嗎？作廢後不能復原。`))) return true;
      await env.run(() => Store.voidChange(pid, no), `變更單 ${no} 已作廢`);
      return true;
    }
    return false;
  },
  css: `
.eng-cg{display:flex;flex-direction:column;padding:14px 16px 16px}
.eng-cg-h{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:24px;font-size:calc(14px * var(--fz));color:var(--muted);line-height:1.4}
.eng-cg-m{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:baseline;margin-top:4px}
.eng-cg-m h3{font-size:calc(18px * var(--fz));font-weight:700;line-height:1.4;overflow-wrap:anywhere}
.eng-cg-m b{font-size:calc(24px * var(--fz));font-weight:700;line-height:1.3;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.eng-card .eng-row-t{font-variant-numeric:tabular-nums}
.eng-cg-s{font-size:calc(14px * var(--fz));color:var(--muted);line-height:1.5}
.eng-cg .eng-fl{margin-top:16px}
.eng-cg > .btn,.eng-cg-f{margin-top:16px}
.eng-cg-f{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;min-height:44px}
.eng-cg-f:not(:has(.btn)){margin:8px 0 -8px}
.eng-cg-f .btn{margin-left:auto}
.eng-cg-f .eng-link{margin:0}
.eng-cg-m2{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:4px}
.eng-cg-m2 .eng-link{margin:0}
.eng-prev{display:flex;flex-direction:column;align-items:center;gap:12px;padding:16px}
.eng-prev-pg{display:flex;flex-direction:column;gap:10px;width:min(100%,280px);aspect-ratio:3/4;padding:24px 20px;border:1px solid var(--line);border-radius:6px;background:var(--bg)}
.eng-prev-pg i{display:block;height:8px;border-radius:4px;background:color-mix(in srgb, var(--muted) 38%, var(--card))}
.eng-prev-pg i:nth-child(1){width:60%;height:12px}
.eng-prev-pg i:nth-child(3){width:85%}
.eng-prev-pg i:nth-child(4){width:70%}
.eng-prev-pg i:nth-child(5){width:45%}
.eng-prev p{font-size:calc(13px * var(--fz));color:var(--muted);text-align:center;line-height:1.5}
`
};
