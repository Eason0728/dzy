/** modules/eng-shared/sec-changes.js — 變更單與預算：四格金額＋還在跑的一張一張卡（四步進度、下一步按鈕）＋完工的收成一張卡 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';

const STEPS = ['開單', '加盟主簽回', '通知廠商', '廠商完工'];
const AT = { wait: 1, signed: 2, work: 3, done: 4 };       // 現在在第幾步（前面的都做完了）

function stateTag(c) {
  if (c.state === 'wait') return U.tag(`等簽回・第 ${c.waitDays || 1} 天`, 'warn');
  if (c.state === 'signed') return U.tag('可以通知廠商', 'info');
  return U.tag('廠商施工中', 'info');
}
/** 卡片最下面：還沒簽回＝一顆整排主按鈕；簽回之後＝左邊看簽回的報價單、右邊下一步 */
function nextStep(c, role) {
  const attrs = { 'data-no': c.no };
  if (c.state === 'wait') return role === 'eng' ? U.btn(`${U.icon.camera}<span>上傳簽回的報價單</span>`, 'chg-signed', { kind: 'primary', block: true, attrs }) : '';
  const file = U.link(`${U.icon.file}<span>簽回的報價單</span>`, 'chg-file', attrs);
  const go = role !== 'eng' ? '' : c.state === 'signed' ? U.btn('通知廠商了', 'chg-notify', { kind: 'primary', attrs }) : U.btn('廠商完工了', 'chg-finish', { kind: 'tonal', attrs });
  return `<div class="eng-cg-f">${file}${go}</div>`;
}
function openCard(c, role) {
  const at = AT[c.state];
  const dates = [C.d(c.opened), c.signed ? C.d(c.signed) : '', '', ''];
  return U.card(`<div class="eng-cg-h"><span>變更單 ${U.esc(c.no)}</span>${stateTag(c)}</div>
    <div class="eng-cg-m"><h3>${U.esc(c.title)}</h3><b>${U.signed(c.amt)}</b></div>
    <p class="eng-cg-s">${U.esc(c.vendor)}・${c.days ? `工期多 ${c.days} 天` : '不影響工期'}</p>
    ${U.flow(STEPS.map((text, i) => ({ text, sub: dates[i], state: i < at ? 'done' : i === at ? 'now' : 'todo' })))}
    ${nextStep(c, role)}`, 'eng-cg');
}
/** 完工的：一張一列，點下去看簽回的報價單 */
const doneRow = (c) => U.row({
  title: `${U.esc(c.no)}　${U.esc(c.title)}`, right: U.signed(c.amt), sub: `${U.esc(c.vendor)}・${C.d(c.signed)} 簽回`,
  rightSub: U.okMark(`${C.d(c.finished)} 完工`), chevron: true, act: 'chg-file', attrs: { 'data-no': c.no }
});

export default {
  id: 'changes', name: '變更單與預算', short: '變更單',
  can: (role) => role !== 'ops',
  status(p) {
    const s = C.changeStats(p);
    const b = C.budgetLine(p, U.money);
    const wait = s.stuck.filter((c) => c.state === 'wait').length;
    return { text: [b.kind === 'bad' ? U.bad(b.text) : b.text, wait ? `${wait} 張等簽回` : ''].filter(Boolean).join('，'), bad: b.kind === 'bad', right: U.money(s.est) };
  },
  today(p, role) {
    const one = (c) => ({ title: c.state === 'wait' ? `變更單 ${c.no} 等加盟主簽回` : `變更單 ${c.no} 已簽回，還沒通知廠商`, sub: c.state === 'wait' ? `第 ${c.waitDays} 天 · ${c.title}` : c.title, alertTail: c.state === 'wait' ? `第 ${c.waitDays} 天` : '', go: { id: p.id, tab: 'changes' } });
    return C.changeStats(p).stuck.filter((c) => role === 'eng' || c.state === 'wait').map(one);
  },
  badge(p) { return C.changeStats(p).stuck.length; },
  digest() { return ''; },
  page(p, role) {
    const s = C.changeStats(p);
    const b = C.budgetLine(p, U.money);
    const wait = p.changes.filter((c) => c.state === 'wait');
    const waitSum = wait.reduce((n, c) => n + c.amt, 0);
    const live = p.changes.filter((c) => c.state !== 'done');
    const done = p.changes.filter((c) => c.state === 'done');
    const busy = live.some((c) => c.state === 'wait' || c.state === 'signed');     // 已經有一顆主按鈕了
    return U.kpis([
      { k: '原預算', v: U.money(p.budget), s: '簽約時的金額' },
      { k: '已簽回的變更', v: s.countedN ? U.signed(s.delta) : '0', s: s.countedN ? `${s.countedN} 張` : '還沒有' },
      { k: '預估總額', v: U.money(s.est), s: b.text, bad: b.kind === 'bad', ok: b.kind === 'ok' },
      { k: '已請款', v: U.money(p.billed), s: `佔預估總額 ${Math.round(p.billed / s.est * 100)}%`, link: role === 'eng' ? U.link('登記請款', 'chg-bill') : '' }
    ], wait.length ? `<span>另有 ${wait.length} 張等簽回 <b>${U.signed(waitSum)}</b>，簽回後才算進預估總額</span>` : '')
      + (role === 'eng' ? U.btn(`${U.icon.plus}<span>開變更單</span>`, 'chg-new', { kind: busy ? 'outline' : 'primary', block: true }) : '')
      + live.map((c) => openCard(c, role)).join('')
      + (done.length ? U.card(U.cardHead(`已完工 ${done.length} 張`) + done.map(doneRow).join('')) : '')
      + (p.changes.length ? '' : U.empty('還沒有變更單', '現場要改東西時，先開單給加盟主簽'));
  },
  footer() { return null; },
  on(act, el, env) {
    const no = el.getAttribute('data-no');
    const c = env.p && no ? env.p.changes.find((x) => x.no === no) : null;
    if (act === 'chg-signed' && c) { c.state = 'signed'; c.signed = C.TODAY; env.rerender(); return true; }
    if (act === 'chg-notify' && c) { c.state = 'work'; env.rerender(); return true; }
    if (act === 'chg-finish' && c) { c.state = 'done'; c.finished = C.TODAY; env.rerender(); return true; }
    if (act === 'chg-new' || act === 'chg-file' || act === 'chg-bill') { env.demo(); return true; }
    return false;
  },
  css: `
.eng-cg{display:flex;flex-direction:column;padding:14px 16px 16px}
.eng-cg-h{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:24px;font-size:calc(14px * var(--fz));color:var(--muted);line-height:1.4}
.eng-cg-m{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:baseline;margin-top:4px}
.eng-cg-m h3{font-size:calc(17px * var(--fz));font-weight:700;line-height:1.4;overflow-wrap:anywhere}
.eng-cg-m b{font-size:calc(24px * var(--fz));font-weight:700;line-height:1.3;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.eng-card .eng-row-t{font-variant-numeric:tabular-nums}
.eng-cg-s{font-size:calc(14px * var(--fz));color:var(--muted);line-height:1.5}
.eng-cg .eng-fl{margin-top:16px}
.eng-cg > .btn,.eng-cg-f{margin-top:16px}
.eng-cg-f{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;min-height:44px}
.eng-cg-f:not(:has(.btn)){margin:8px 0 -8px}
.eng-cg-f .btn{margin-left:auto}
.eng-cg-f .eng-link{margin:0}
`
};
