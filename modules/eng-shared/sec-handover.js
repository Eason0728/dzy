/** modules/eng-shared/sec-handover.js — 點交：四格數字＋缺失＋逐項清單（每一列看得到狀態與按鈕） */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';

const PHOTO = `<i class="eng-ho-ph" role="img" aria-label="有照片">${U.icon.photo}</i>`;

function defectRow(x, role) {
  const open = x.state === 'open';
  return `<div class="eng-ho-r"><div class="eng-ho-t"><h4>${U.esc(x.text)}</h4><p>${open ? U.tag('待修', 'bad') : U.tag('等複查', 'warn')}<span>${U.esc(x.vendor)}・${open ? `${C.d(x.due)} 前修好` : `${C.d(x.fixed)} 修好`}</span></p></div>` +
    `${role === 'eng' ? U.btn(open ? '修好了' : '複查通過', open ? 'ho-fixed' : 'ho-pass', { kind: 'tonal', attrs: { 'data-t': x.text } }) : ''}</div>`;
}
function itemRow(x, role) {
  const right = x.ok ? PHOTO + U.okMark('已確認')
    : x.bad ? PHOTO + U.tag('有問題', 'bad')
      : role === 'eng' ? U.btn('有問題', 'ho-bad', { kind: 'secondary', attrs: { 'data-n': x.name } }) + U.btn(`${U.icon.camera}<span>拍照確認</span>`, 'ho-ok', { kind: 'tonal', attrs: { 'data-n': x.name } })
        : U.muted('還沒確認');
  return `<div class="eng-ho-i"><h4>${U.esc(x.name)}</h4><div class="eng-ho-a${x.ok || x.bad ? ' is-seen' : ''}">${right}</div></div>`;
}

export default {
  id: 'handover', name: '點交', short: '點交',
  can: (role) => role === 'eng',
  status(p) {
    const h = C.handoverStats(p);
    if (h.state === 'done') return { text: `${C.d(h.date)} 點交完成` };
    if (h.state === 'todo') return { text: `預計 ${C.d(h.date)}` };
    return { text: `已確認 ${h.okN}／${h.total}${h.openDefects.length ? '，' + U.bad(`${h.openDefects.length} 個缺失沒修好`) : ''}`, bad: h.openDefects.length > 0 };
  },
  today(p) {
    const h = C.handoverStats(p);
    return h.openDefects.map((x) => ({ title: `點交缺失：${x.text}`, sub: `${x.vendor} · ${C.d(x.due)} 前修好`, go: { id: p.id, tab: 'handover' } }))
      .concat(h.fixedDefects.map((x) => ({ title: `缺失修好了，等你複查：${x.text}`, sub: `${x.vendor} · ${C.d(x.fixed)} 修好`, go: { id: p.id, tab: 'handover' } })));
  },
  badge(p) { const h = C.handoverStats(p); return h.openDefects.length + h.fixedDefects.length; },
  digest() { return ''; },
  page(p, role) {
    const h = C.handoverStats(p);
    if (h.state === 'todo') {
      return U.empty('點交還沒開始', `預計 ${C.d(h.date)} 點交。到時候這裡會列出設備與裝修，逐項拍照確認`,
        role === 'eng' ? U.btn('先看點交清單', 'ho-list', { kind: 'secondary' }) : '');
    }
    if (h.state === 'done') return U.empty(`${C.d(h.date)} 點交完成`, '每一項都拍照確認過，缺失都修好了');
    const areas = Array.from(new Set(h.items.map((x) => x.area)));
    const left = h.notOkN;
    return U.kpis([
      { k: '已確認', v: `${h.okN} / ${h.total}`, unit: '項', s: `預計 ${C.d(h.date)} 點交` },
      { k: '還沒確認', v: h.untouchedN, unit: '項', s: h.untouchedN ? '要拍照確認' : '都看過了' },
      { k: '缺失待修', v: h.openDefects.length, unit: '項', s: h.openDefects.length ? '修好才算點交完成' : '沒有', bad: h.openDefects.length > 0 },
      { k: '等你複查', v: h.fixedDefects.length, unit: '項', s: h.fixedDefects.length ? '廠商說修好了' : '沒有', warn: h.fixedDefects.length > 0 }
    ])
      + (h.defects.length ? U.card(U.cardHead('點交缺失') + h.defects.map((x) => defectRow(x, role)).join('')) : '')
      + areas.map((a) => {
        const list = h.items.filter((x) => x.area === a);
        return U.card(U.cardHead(U.esc(a), `已確認 ${list.filter((x) => x.ok).length} / ${list.length}`) + list.map((x) => itemRow(x, role)).join(''));
      }).join('')
      + (role === 'eng' ? U.btn(left ? `還有 ${left} 項，全部確認才能完成點交` : '完成點交', 'ho-finish', { kind: 'primary', block: true, disabled: left > 0 }) : '');
  },
  footer() { return null; },
  on(act, el, env) {
    const h = env.p && env.p.handover;
    if (!h) return false;
    const n = el.getAttribute('data-n');
    const it = n ? h.items.find((x) => x.name === n) : null;
    if (act === 'ho-ok' && it) { it.ok = true; it.bad = false; env.rerender(); return true; }
    return false;
  },
  css: `
.eng-ho-r,.eng-ho-i{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-top:1px solid var(--hairline, var(--line))}
.eng-ho-i{min-height:60px;padding:7px 16px}
.eng-ho-r h4,.eng-ho-i h4{margin:0;min-width:0;font-size:calc(16px * var(--fz));font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.eng-ho-t{min-width:0}
.eng-ho-t p{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin-top:4px;font-size:calc(14px * var(--fz));color:var(--muted);line-height:1.45}
.eng-ho-r > .btn{flex:0 0 auto}
.eng-ho-a{flex:0 0 auto;display:flex;align-items:center;gap:8px}
.eng-ho-a.is-seen{display:grid;grid-template-columns:auto minmax(calc(66px * var(--fz)),auto);gap:12px}
.eng-ho-a.is-seen > :last-child{justify-self:end}
.eng-ho-ph{display:grid;place-items:center;width:40px;height:40px;border-radius:8px;background:var(--bg);color:var(--muted)}
.eng-ho-ph .eng-ic{width:20px;height:20px}
`
};
