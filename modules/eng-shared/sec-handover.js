/** modules/eng-shared/sec-handover.js — 點交：四格數字＋缺失＋逐項清單（每一列看得到狀態與按鈕） */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';

const PHOTO = `<i class="eng-ho-ph" role="img" aria-label="有照片">${U.icon.photo}</i>`;

function defectRow(x, i, v) {
  const open = x.state === 'open';
  const fixed = x.state === 'fixed';
  const tag = open ? U.tag('待修', 'bad') : fixed ? U.tag('等複查', 'warn') : U.okMark('複查通過');
  const line = open ? `${C.d(x.due)} 前修好` : fixed ? `${C.d(x.fixed)} 修好` : `${C.d(x.passed)} 複查通過`;
  return `<div class="eng-ho-r"><div class="eng-ho-t"><h4>${U.esc(x.text)}</h4><p>${tag}<span>${U.esc(x.vendor)}・${line}</span></p></div>` +
    `${v.edit && !x.state.match(/closed/) ? U.btn(open ? '修好了' : '複查通過', open ? 'ho-fixed' : 'ho-pass', { kind: 'tonal', attrs: { 'data-d': i } }) : ''}</div>`;
}
function itemRow(x, v, fail) {
  const right = x.ok ? PHOTO + U.okMark('已確認')
    : x.bad ? PHOTO + U.tag('有問題', 'bad')
      : !v.edit ? U.muted('還沒確認')
        : fail ? `<span class="eng-ho-f">${U.tag('照片沒傳上去', 'bad')}</span>` + U.btn('重傳這張', 'ho-retry', { kind: 'secondary', attrs: { 'data-n': x.name } })
          : U.btn('有問題', 'ho-bad', { kind: 'secondary', attrs: { 'data-n': x.name } }) + U.btn(`${U.icon.camera}<span>拍照確認</span>`, 'ho-ok', { kind: 'tonal', attrs: { 'data-n': x.name } });
  return `<div class="eng-ho-i"><h4>${U.esc(x.name)}${fail ? `<span class="eng-ho-fe">${U.esc(fail.err)}</span>` : ''}</h4><div class="eng-ho-a${x.ok || x.bad ? ' is-seen' : ''}">${right}</div></div>`;
}

/** 拍照確認：選好照片就上傳，傳上去才算確認；沒傳上去就在那一列寫清楚、留一顆「重傳這張」 */
async function confirmWith(env, name, meta) {
  const res = await Store.uploadFile(meta);
  if (!res.ok) {
    env.st.fail = env.st.fail || {};
    env.st.fail[name] = { err: res.error, meta: Object.assign({}, meta, { retryOf: res.retryOf }) };
    env.toast(`「${name}」的照片沒傳上去：${res.error}`, 'warn');
    env.rerender();
    return;
  }
  if (env.st.fail) delete env.st.fail[name];
  await env.run(() => Store.confirmItem(env.p.id, name, { fileIds: [res.id] }), `「${name}」確認了`);
}

export default {
  id: 'handover', name: '點交', short: '點交',
  can: (v) => v.handover,
  today(p) {
    const h = p.c.handover;
    return h.openDefects.map((x) => ({ title: `點交缺失：${x.text}`, sub: `${x.vendor} · ${C.d(x.due)} 前修好`, go: { id: p.id, tab: 'handover' } }))
      .concat(h.fixedDefects.map((x) => ({ title: `缺失修好了，等你複查：${x.text}`, sub: `${x.vendor} · ${C.d(x.fixed)} 修好`, go: { id: p.id, tab: 'handover' } })));
  },
  badge(p) { const h = p.c.handover; return h.openDefects.length + h.fixedDefects.length; },
  page(p, v, st) {
    const h = p.c.handover;
    if (h.state === 'todo') {
      return U.empty('點交還沒開始', `預計 ${C.d(h.date)} 點交。開始後這裡會列出設備與裝修，逐項拍照確認`,
        v.edit ? U.btn('開始點交', 'ho-start', { kind: 'primary' }) : '');
    }
    if (h.state === 'done') return U.empty(`${C.d(h.date)} 點交完成`, '每一項都拍照確認過，缺失都修好了');
    const areas = Array.from(new Set(h.items.map((x) => x.area)));
    const pending = h.notOkN + h.openDefects.length + h.fixedDefects.length;
    const closedN = h.defects.filter((x) => x.state === 'closed').length;
    const fails = st.fail || {};
    const hide = '<input class="eng-ho-file" type="file" accept="image/*" capture="environment" hidden tabindex="-1" aria-hidden="true">';
    return U.kpis([
      { k: '已確認', v: `${h.okN} / ${h.total}`, unit: '項', s: `預計 ${C.d(h.date)} 點交` },
      { k: '還沒確認', v: h.untouchedN, unit: '項', s: h.untouchedN ? '要拍照確認' : '都看過了' },
      { k: '缺失待修', v: h.openDefects.length, unit: '項', s: h.openDefects.length ? '修好才算點交完成' : '沒有', bad: h.openDefects.length > 0 },
      { k: '等你複查', v: h.fixedDefects.length, unit: '項', s: h.fixedDefects.length ? '廠商說修好了' : '沒有', warn: h.fixedDefects.length > 0 }
    ])
      + (h.defects.length ? U.card(U.cardHead('點交缺失', closedN ? `${closedN} 項已複查通過` : '') + h.defects.map((x, i) => defectRow(x, i, v)).join('')) : '')
      + areas.map((a) => {
        const list = h.items.filter((x) => x.area === a);
        return U.card(U.cardHead(U.esc(a), `已確認 ${list.filter((x) => x.ok).length} / ${list.length}`) + list.map((x) => itemRow(x, v, fails[x.name])).join(''));
      }).join('')
      + (v.edit ? U.btn(pending ? `還有 ${pending} 項沒處理完，全部做完才能完成點交` : '完成點交', 'ho-finish', { kind: 'primary', block: true, disabled: pending > 0 }) : '')
      + hide;
  },
  footer() { return null; },
  after(host, env) {
    const input = host.querySelector('.eng-ho-file');
    if (!input) return;
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      const name = input._item;
      input.value = '';
      if (!f || !name) return;
      await confirmWith(env, name, { name: f.name || `${name}.jpg`, size: f.size, type: f.type });
    });
  },
  async on(act, el, env) {
    const pid = env.p && env.p.id;
    const n = el.getAttribute('data-n');
    if (act === 'ho-start') { await env.run(() => Store.startHandover(pid), '開始點交了'); return true; }
    if (act === 'ho-ok') {
      const input = el.closest('.eng-root').querySelector('.eng-ho-file');
      if (input) { input._item = n; input.click(); }
      return true;
    }
    if (act === 'ho-retry') {
      const f = env.st.fail && env.st.fail[n];
      if (f) await confirmWith(env, n, f.meta);
      return true;
    }
    if (act === 'ho-bad') { env.nav({ id: pid, tab: 'handover', form: 'ho-defect', item: n }); return true; }
    if (act === 'ho-fixed') { await env.run(() => Store.defectFixed(pid, Number(el.getAttribute('data-d'))), '記下了：廠商說修好了'); return true; }
    if (act === 'ho-pass') {
      if (!(await env.confirm('你看過了，真的修好了嗎？通過後這個缺失就結案。'))) return true;
      await env.run(() => Store.defectPass(pid, Number(el.getAttribute('data-d'))), '複查通過');
      return true;
    }
    if (act === 'ho-finish') {
      if (!(await env.confirm('每一項都確認、缺失都結案了。要完成點交嗎？'))) return true;
      await env.run(() => Store.finishHandover(pid), '點交完成');
      return true;
    }
    return false;
  },
  css: `
.eng-ho-r,.eng-ho-i{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-top:1px solid var(--hairline, var(--line))}
.eng-ho-i{min-height:60px;padding:7px 16px}
.eng-ho-r h4,.eng-ho-i h4{margin:0;min-width:0;font-size:calc(16px * var(--fz));font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.eng-ho-fe{display:block;margin-top:2px;font-size:calc(13px * var(--fz));font-weight:400;color:var(--danger)}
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
