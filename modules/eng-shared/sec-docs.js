/**
 * modules/eng-shared/sec-docs.js — 圖面：專案裡的「圖面」分頁，與「文件圖面」功能（每家店一個資料夾）共用同一套畫面。
 * 檔名點得開：看這一版的預覽、看每一版（舊版保留）、上傳新版、改檔名。預覽現階段是示意的假頁，點擊路徑是真的。
 * 兩個地方只差「換頁要帶哪些參數」：env.docParams(extra) 由外殼給（專案內是 { id, tab:'docs', … }，文件圖面是 { id, … }）。
 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import { DOC_CATS } from './consts.js';

const line = (info) => (info.n ? `${info.n} 份，最近更新 ${C.d(info.latest.date)} ${U.esc(info.latest.name)}` : '還沒有圖面');

function filesCard(ds, v, base) {
  const files = ds.files;
  const upload = v.edit ? U.btn(`${U.icon.plus}<span>上傳圖面</span>`, 'doc-upload', { kind: 'secondary', block: true }) : '';
  if (!files.length) return U.empty('這家店還沒有圖面', '平面圖、水電圖、消防安檢資料都放在這裡；上傳新版時舊版會保留', v.edit ? U.btn('上傳圖面', 'doc-upload', { kind: 'primary' }) : '');
  return U.card(DOC_CATS.map((cat) => {
    const list = files.filter((f) => f.cat === cat);
    return list.length ? U.band(cat) + list.map((f) => U.row({ title: U.esc(f.name), right: `第 ${f.ver} 版`, sub: [C.d(f.date), U.esc(f.by), U.esc(f.why)].filter(Boolean).join(' · '), chevron: true, act: 'go', attrs: C.goAttr(base({ doc: f.name })) })).join('') : '';
  }).join('')) + upload;
}

/** 一份圖面的頁：預覽（示意）＋每一版。ver 是正在看哪一版 */
function detail(ds, name, ver, v, base) {
  const f = ds.files.find((x) => x.name === name);
  if (!f) return U.empty('找不到這份圖面', '可能被改名了，回上一頁重新選');
  const cur = f.versions.find((x) => String(x.ver) === String(ver)) || f.versions[0];
  const old = cur.ver !== f.ver;
  const acts = v.edit
    ? U.acts(U.btn(`${U.icon.plus}<span>上傳新版</span>`, 'doc-upload', { kind: 'primary', attrs: { 'data-name': f.name, 'data-cat': f.cat } }), U.btn('改檔名', 'doc-rename', { kind: 'secondary', attrs: { 'data-name': f.name } }))
    : '';
  return U.lead(`${U.esc(f.cat)} · 第 ${cur.ver} 版${old ? '（舊版）' : '（最新）'}`, `${C.d(cur.date)} · ${U.esc(cur.by)}${cur.why ? ' · ' + U.esc(cur.why) : ''}`)
    + (old ? U.note(`這是舊版，最新的是第 ${f.ver} 版。`, 'warn') : '')
    + U.card(`<div class="eng-prev"><div class="eng-prev-pg is-plan" role="img" aria-label="圖面預覽（示範）"><i></i><i></i><i></i><i></i><i></i></div><p>示範預覽：正式版這裡會顯示「${U.esc(f.name)}」第 ${cur.ver} 版的原檔（${U.esc(cur.file)}）</p></div>`)
    + acts
    + U.label('每一版（舊版都保留）')
    + U.card(f.versions.map((x) => U.row({
      title: `第 ${x.ver} 版${x.ver === f.ver ? '（最新）' : ''}`, sub: [C.d(x.date), U.esc(x.by), U.esc(x.why)].filter(Boolean).join(' · '),
      right: x.ver === cur.ver ? U.okMark('正在看') : '', chevron: x.ver !== cur.ver, sel: x.ver === cur.ver,
      act: 'go', attrs: C.goAttr(base({ doc: f.name, ver: x.ver }))
    })).join(''));
}

/** 回 { crumb, html }（有 doc 參數才有）。crumb.backGo 是返回列要去的地方 */
function subOf(ds, v, params, base) {
  if (!params.doc) return null;
  return { crumb: { backText: '圖面', backGo: base({}), title: U.esc(params.doc) }, html: detail(ds, params.doc, params.ver, v, base) };
}

export default {
  id: 'docs', name: '圖面', short: '圖面',
  can: (v) => v.docs,
  today() { return []; },
  badge() { return 0; },
  /** 外殼在畫之前先叫這個，拿到的東西會是 page 與 sub 的最後一個參數 */
  async load(p, v, store) { return store.getDocStore(p.id); },
  page(p, v, st, params, ds) {
    if (!ds) return U.empty('讀不到圖面', '');
    const base = (x) => Object.assign({ id: p.id, tab: 'docs' }, x);
    return U.lead(U.esc(line(ds.info))) + filesCard(ds, v, base);
  },
  sub(p, v, params, ds) {
    if (!ds) return null;
    return subOf(ds, v, params, (x) => Object.assign({ id: p.id, tab: 'docs' }, x));
  },
  footer() { return null; },

  /** 文件圖面功能：某家店。回 { html, crumb? }；crumb 有值＝這是下一層（外殼畫「‹ 圖面」與標題） */
  storePage(ds, v, params) {
    const base = (x) => Object.assign({ id: ds.id }, x);
    const sub = subOf(ds, v, params, base);
    if (sub) return { html: sub.html, crumb: sub.crumb };
    return { html: U.backRow('全部門市', C.goAttr({})) + U.headline(U.esc(ds.store), U.esc(line(ds.info)), U.esc(`${ds.brand} · ${ds.note}`)) + filesCard(ds, v, base) };
  },
  /** 文件圖面功能：每家店一列（電腦是表格、手機是兩行的列）。搜尋時只重畫這一塊 */
  storeRows(list, q) {
    const key = String(q || '').trim();
    const shown = key ? list.filter((s) => s.store.indexOf(key) >= 0 || s.brand.indexOf(key) >= 0) : list;
    return U.table({
      cols: [{ k: 'store', label: '店名' }, { k: 'brand', label: '品牌', w: '120px' }, { k: 'note', label: '狀態', w: '160px' }, { k: 'n', label: '圖面', align: 'right', w: '100px' }, { k: 'at', label: '最近更新', align: 'right', w: '120px' }],
      rows: shown.map((s) => ({
        cells: { store: U.esc(s.store), brand: U.esc(s.brand), note: U.esc(s.note), n: s.n ? `${s.n} 份` : U.muted('還沒有'), at: s.n ? C.d(s.latest.date) : '' },
        title: U.esc(s.store), right: s.n ? `${s.n} 份` : U.muted('還沒有'),
        sub: [U.esc(s.brand), U.esc(s.note), s.n ? `${C.d(s.latest.date)} 更新` : ''].filter(Boolean).join(' · '),
        act: 'go', attrs: C.goAttr({ id: s.id })
      })),
      empty: '沒有符合的門市'
    });
  },
  storesPage(v, list, st) {
    const none = list.filter((s) => !s.n).length;
    return U.headline(`${list.length} 家店${none ? `，${none} 家還沒有圖面` : ''}`, '') + U.searchBox('找店名', 'doc-search', st.q || '')
      + `<div class="eng-dl">${this.storeRows(list, st.q)}</div>`;
  },

  async on(act, el, env) {
    const P = env.docParams;
    if (act === 'doc-upload') {
      const name = el.getAttribute('data-name');
      env.nav(P(Object.assign({ form: 'doc-upload' }, name ? { name, cat: el.getAttribute('data-cat') } : {})));
      return true;
    }
    if (act === 'doc-rename') { env.nav(P({ form: 'doc-rename', name: el.getAttribute('data-name') })); return true; }
    return false;
  },
  css: `.eng-prev-pg.is-plan{aspect-ratio:4/3;width:min(100%,320px)}`
};
