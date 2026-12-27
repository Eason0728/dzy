/** modules/eng-shared/sec-handover.js — 點交：四格數字＋缺失＋逐項清單（每一列看得到狀態與按鈕）。狀態（點交中／完成）與缺失的流程由後端定。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import * as F from './files.js';
import * as Store from './store.js';
import { HV_LOCK_MSG, HV_MAX, HV_FULL_MSG, HV_ITEM_STALE_MSG } from './consts.js';

/** 灰底提示（有內距；.eng-root p 會把一般 .eng-note 的內距歸零） */
const padNote = (text) => `<p class="eng-note is-warn is-pad">${text}</p>`;

/** 第 5 站（點交）已標完成：後端不准再新增項目、不准把項目判有問題（station_done）；畫面不給按，改顯示這一行 */
const locked = (p) => { const s = p && p.c && p.c.stations && p.c.stations.list && p.c.stations.list[4]; return !!(s && s.done); };
/** 缺失卡上面一行白話：第一次看到「複查」的地方 */
const RECHECK = U.hint('「複查」＝廠商說修好了，你自己再去看一次：好了按「複查通過」，還沒好按「還沒修好」退回去。');
const PHOTO = `<i class="eng-ho-ph" role="img" aria-label="有照片">${U.icon.photo}</i>`;

function defectRow(x, v) {
  const open = x.state === 'open';
  const fixed = x.state === 'fixed';
  const tag = open ? U.tag('待修', 'bad') : fixed ? U.tag('等複查', 'warn') : U.okMark('複查通過');
  const line = open ? (x.due ? `${C.d(x.due)} 前修好` : '待修') : fixed ? `${C.d(x.fixed)} 修好` : `${C.d(x.closed)} 複查通過`;
  const who = x.vendor ? `${U.esc(x.vendor)}・` : '';
  const acts = !v.edit || x.state === 'closed' ? ''
    : open ? U.btn('修好了', 'ho-fixed', { kind: 'tonal', attrs: { 'data-fid': x.id, 'data-ver': x.ver } })
      : U.btn('複查通過', 'ho-pass', { kind: 'tonal', attrs: { 'data-fid': x.id, 'data-ver': x.ver } }) + U.link('還沒修好', 'ho-nopass', { 'data-fid': x.id });
  return `<div class="eng-ho-r"><div class="eng-ho-t"><h4>${U.esc(x.text)}</h4><p>${tag}<span>${who}${line}</span></p></div>${acts ? `<div class="eng-ho-ra">${acts}</div>` : ''}</div>`;
}
function itemRow(x, v, fail, lock) {
  const right = x.ok ? PHOTO + U.okMark('已確認')
    : x.bad ? PHOTO + U.tag('有問題', 'bad')
      : !v.edit ? U.muted('還沒確認')
        : fail ? `<span class="eng-ho-f">${U.tag('照片沒傳上去', 'bad')}</span>` + U.btn('重傳這張', 'ho-retry', { kind: 'secondary', attrs: { 'data-iid': x.id } })
          : (lock ? '' : U.btn('有問題', 'ho-bad', { kind: 'secondary', attrs: { 'data-iid': x.id } })) + U.btn(`${U.icon.camera}<span>拍照確認</span>`, 'ho-ok', { kind: 'tonal', attrs: { 'data-iid': x.id } });
  const seen = !!(x.ok || x.bad);
  const ed = !!v.edit && !lock;   // 「改」：只有工程部、而且這一站還沒標完成
  const edit = ed ? `<button type="button" class="eng-ho-ed" data-act="ho-edit" data-iid="${U.esc(x.id)}" aria-label="修改「${U.esc(x.name)}」">${U.icon.edit}<span>改</span></button>` : '';
  return `<div class="eng-ho-i${ed ? ' is-ed' : ''}${ed && seen ? ' is-seen-row' : ''}"><h4>${U.esc(x.name)}${fail ? `<span class="eng-ho-fe">${U.esc(fail.err)}</span>` : ''}</h4><div class="eng-ho-a${seen ? ' is-seen' : ''}">${right}</div>${edit}</div>`;
}
/** 逐區一張卡 */
function areaCards(items, v, fails, lock) {
  return Array.from(new Set(items.map((x) => x.area))).map((a) => {
    const list = items.filter((x) => x.area === a);
    return U.card(U.cardHead(U.esc(a), `已確認 ${list.filter((x) => x.ok).length} / ${list.length}`) + list.map((x) => itemRow(x, v, fails[x.id], lock)).join(''));
  }).join('');
}
/** 清單最下面：加一項（滿了變灰並說明）；這一站已標完成就換成一句怎麼辦；只能看的人什麼都沒有 */
const listEnd = (v, lock, count) => {
  if (!v.edit) return '';
  if (lock) return padNote(HV_LOCK_MSG);
  const full = count >= HV_MAX;
  return U.btn(`${U.icon.plus}<span>加一項</span>`, 'ho-add', { kind: 'secondary', block: true, disabled: full }) + (full ? U.hint(HV_FULL_MSG) : '');
};

/** 拍照確認：選好照片就上傳，傳上去才算確認；沒傳上去就在那一列寫清楚、留一顆「重傳這張」 */
async function confirmWith(env, item, file, session) {
  const res = await F.uploadFile(file, { kind: 'photo', limits: env.v.limits, session });
  env.st.fail = env.st.fail || {};
  if (!res.ok) {
    if (res.final) { delete env.st.fail[item.id]; env.toast(`「${item.name}」：${res.error}`, 'warn'); return; }
    env.st.fail[item.id] = { err: res.error, file, session: res.session };
    env.toast(`「${item.name}」的照片沒傳上去：${res.error}`, 'warn');
    env.rerender();
    return;
  }
  delete env.st.fail[item.id];
  await env.run(`hvok:${item.id}`, (reqId) => Store.confirmItem(item, { ver: item.ver, photos: [res.id], reqId }), `「${item.name}」確認了`);
}

export default {
  id: 'handover', name: '點交', short: '點交',
  can: (v, p) => !!(p && p.handover),
  today() { return []; },
  badge(p) { return (p.handover.defects || []).filter((x) => x.state === 'open' || x.state === 'fixed').length; },
  page(p, v, st) {
    const h = p.handover;
    const items = h.items || [];
    const defects = h.defects || [];
    if (h.state === 'todo') {
      return U.empty('點交還沒開始', `預計 ${C.d(h.date)} 點交。開始後這裡會列出設備與裝修，逐項拍照確認`,
        v.edit ? U.acts(U.btn('開始點交', 'ho-start', { kind: 'primary' }), U.btn('先看點交清單', 'ho-list', { kind: 'secondary' })) : '');
    }
    const openD = defects.filter((x) => x.state === 'open');
    const fixedD = defects.filter((x) => x.state === 'fixed');
    const closedN = defects.filter((x) => x.state === 'closed').length;
    const lock = !!v.edit && locked(p);
    const fails = st.fail || {};
    const stale = st.hvStale ? `<p class="eng-note is-warn is-pad" role="alert">${HV_ITEM_STALE_MSG}</p>` : '';
    const defectCard = defects.length ? RECHECK + U.card(U.cardHead('點交缺失', closedN ? `${closedN} 項已複查通過` : '') + defects.map((x) => defectRow(x, v)).join('')) : '';
    if (h.state === 'done') {
      const st5 = (p.c.stations && p.c.stations.list[4]) || null;
      return stale + U.empty(`${C.d(h.date)} 點交完成`, '每一項都拍照確認過，缺失都修好了',
        v.edit && st5 && !st5.done ? U.btn('把「點交」這一站標成完成', 'ho-station', { kind: 'primary' }) : '')
        + defectCard + areaCards(items, v, fails, lock) + listEnd(v, lock, items.length);
    }
    const okN = items.filter((x) => x.ok).length;
    const untouched = items.filter((x) => !x.ok && !x.bad).length;
    const hide = '<input class="eng-ho-file" type="file" accept="image/*" capture="environment" hidden tabindex="-1" aria-hidden="true">';
    const head = items.length ? U.kpis([
      { k: '已確認', v: `${okN} / ${items.length}`, unit: '項', s: `預計 ${C.d(h.date)} 點交` },
      { k: '還沒確認', v: untouched, unit: '項', s: untouched ? '要拍照確認' : '都看過了' },
      { k: '缺失待修', v: openD.length, unit: '項', s: openD.length ? '修好才算點交完成' : '沒有', bad: openD.length > 0 },
      { k: '等你複查', v: fixedD.length, unit: '項', s: fixedD.length ? '廠商說修好了' : '沒有', warn: fixedD.length > 0 }
    ]) : U.empty('點交清單是空的', v.edit && !lock ? '按下面的「加一項」把要點交的項目加進來' : '');
    return stale + head + defectCard + areaCards(items, v, fails, lock) + listEnd(v, lock, items.length) + hide;
  },
  /** 下一層：還沒開始點交時的「先看點交清單」（只有工程部；內容是後端給的預設項目） */
  sub(p, v, params) {
    if (!params.hvlist || !v.edit || !p.handover || p.handover.state !== 'todo') return null;
    const list = Store.hvList();
    const areas = Array.from(new Set(list.map((x) => x.area)));
    return {
      crumb: { backText: '點交', backGo: { id: p.id, tab: 'handover' }, title: '點交清單' },
      html: list.length
        ? U.lead(`${list.length} 項，分 ${areas.length} 區`, '按「開始點交」時，系統會照這份清單建好項目，到時候逐項拍照確認')
          + areas.map((a) => { const rows = list.filter((x) => x.area === a); return U.card(U.cardHead(U.esc(a), `${rows.length} 項`) + rows.map((x) => U.row({ title: U.esc(x.name) })).join('')); }).join('')
        : U.empty('讀不到點交清單', '回上一頁再試一次')
    };
  },
  footer() { return null; },
  after(host, env) {
    const input = host.querySelector('.eng-ho-file');
    if (!input) return;
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      const id = input._item;
      input.value = '';
      const item = ((env.p.handover || {}).items || []).find((x) => x.id === id);
      if (!f || !item) return;
      await confirmWith(env, item, f, null);
    });
  },
  async on(act, el, env) {
    const p = env.p;
    const pid = p && p.id;
    const iid = el.getAttribute('data-iid');
    const find = (id) => ((p.handover || {}).items || []).find((x) => x.id === id);
    if (act === 'ho-list') { Store.forgetMe(); env.nav({ id: pid, tab: 'handover', hvlist: '1' }); return true; }   // 重讀 engMe：預設清單可能剛被改過
    if (act === 'ho-add') { env.nav({ id: pid, tab: 'handover', form: 'ho-item' }); return true; }
    if (act === 'ho-edit') { env.nav({ id: pid, tab: 'handover', form: 'ho-item', item: iid }); return true; }
    if (act === 'ho-start') { await env.run(`hvstart:${pid}`, (reqId) => Store.startHandover(pid, { ver: p.ver, reqId }), '開始點交了', el); return true; }
    if (act === 'ho-ok') {
      const input = el.closest('.eng-root').querySelector('.eng-ho-file');
      if (input) { input._item = iid; input.click(); }
      return true;
    }
    if (act === 'ho-retry') {
      const f = env.st.fail && env.st.fail[iid];
      const item = find(iid);
      if (f && item) await confirmWith(env, item, f.file, f.session);
      return true;
    }
    if (act === 'ho-bad') { env.nav({ id: pid, tab: 'handover', form: 'ho-defect', item: iid }); return true; }
    if (act === 'ho-fixed') {
      const fid = el.getAttribute('data-fid');
      await env.run(`fix:${fid}`, (reqId) => Store.defectFixed({ id: fid }, { ver: Number(el.getAttribute('data-ver')), date: env.v.today, reqId }), '記下了：廠商說修好了', el);
      return true;
    }
    if (act === 'ho-pass') {
      if (!(await env.confirm('你看過了，真的修好了嗎？通過後這個缺失就結案。'))) return true;
      const fid = el.getAttribute('data-fid');
      await env.run(`pass:${fid}`, (reqId) => Store.defectRecheck({ id: fid }, { ver: Number(el.getAttribute('data-ver')), pass: true, reqId }), '複查通過', el);
      return true;
    }
    if (act === 'ho-nopass') { env.nav({ id: pid, tab: 'handover', form: 'ho-nopass', fid: el.getAttribute('data-fid') }); return true; }
    if (act === 'ho-station') { env.nav({ id: pid, tab: 'progress', form: 'prog-done', i: '4' }); return true; }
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
.eng-ho-ra{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-end;gap:0}
.eng-ho-ra .eng-link{margin:0}
.eng-ho-a{flex:0 0 auto;display:flex;align-items:center;gap:8px}
.eng-ho-a.is-seen{display:grid;grid-template-columns:auto minmax(calc(66px * var(--fz)),auto);gap:12px}
.eng-ho-a.is-seen > :last-child{justify-self:end}
.eng-ho-ph{display:grid;place-items:center;width:40px;height:40px;border-radius:8px;background:var(--bg);color:var(--muted)}
.eng-ho-ph .eng-ic{width:20px;height:20px}
.eng-ho-ed{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:44px;min-height:44px;margin:0;padding:0 4px;border:0;border-radius:8px;background:none;color:var(--brand);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.eng-ho-ed .eng-ic{width:18px;height:18px}
.eng-ho-ed:active{opacity:.55}
.eng-ho-i.is-ed{display:grid;grid-template-columns:minmax(0,1fr) auto auto;column-gap:8px;row-gap:2px;padding:6px 8px 6px 16px}
.eng-ho-i.is-ed > h4{grid-column:1;grid-row:1}
.eng-ho-i.is-ed > .eng-ho-ed{grid-column:3;grid-row:1}
.eng-ho-i.is-ed.is-seen-row > .eng-ho-a{grid-column:2;grid-row:1}
.eng-ho-i.is-ed:not(.is-seen-row) > .eng-ho-a{grid-column:1 / -1;grid-row:2;justify-content:flex-end;padding:0 8px 6px 0}
`
};
