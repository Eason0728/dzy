/** modules/eng-shared/sec-docs.js — 圖面（專案內）＋文件圖面功能。暫時版。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import { DOC_STORES, DOC_CATS } from './data.js';

function filesCard(id) {
  const x = C.docsInfo(id);
  if (!x.n) return U.empty('還沒有圖面', '') + U.btn('上傳圖面', 'doc-upload', { kind: 'secondary', block: true });
  return U.card(DOC_CATS.map((cat) => {
    const list = x.files.filter((f) => f.cat === cat);
    return list.length ? U.band(cat) + list.map((f) => U.row({ title: f.name, right: `第 ${f.ver} 版`, sub: [C.d(f.date), f.by, f.why].filter(Boolean).join(' · '), chevron: true, act: 'doc-open' })).join('') : '';
  }).join('')) + U.btn('上傳圖面', 'doc-upload', { kind: 'secondary', block: true });
}
const line = (id) => { const x = C.docsInfo(id); return x.n ? `${x.n} 份，最近更新 ${C.d(x.latest.date)} ${x.latest.name}` : '還沒有圖面'; };
export default {
  id: 'docs', name: '圖面', short: '圖面',
  can: (role) => role === 'eng',
  status(p) { const x = C.docsInfo(p.id); return x.n ? { text: `${C.d(x.latest.date)} 更新 ${x.latest.name}`, right: `${x.n} 份` } : { text: '還沒有圖面' }; },
  today() { return []; },
  badge() { return 0; },
  digest(p) { return C.docsInfo(p.id).files.slice().sort((a, b) => C.docDateNum(b.date) - C.docDateNum(a.date)).slice(0, 3).map((f) => U.row({ title: f.name, right: `第 ${f.ver} 版`, sub: `${C.d(f.date)} · ${f.by}` })).join('') || U.empty('還沒有圖面', ''); },
  page(p) { return U.lead(U.esc(line(p.id))) + filesCard(p.id); },
  footer() { return null; },
  /** 文件圖面功能：某家店 */
  storePage(store) { return U.backRow('全部門市', C.goAttr({})) + U.headline(store.store, U.esc(line(store.id)), U.esc(`${store.brand} · ${store.note}`)) + filesCard(store.id); },
  /** 文件圖面功能：每家店一列 */
  storesPage() {
    const none = DOC_STORES.filter((s) => !s.files).length;
    return U.headline(`${DOC_STORES.length} 家店${none ? `，${none} 家還沒有圖面` : ''}`, '') + U.searchBox('找店名', 'doc-search')
      + U.card(DOC_STORES.map((s) => U.row({ title: s.store, right: s.files ? `${C.docsInfo(s.id).n} 份` : U.muted('還沒有'), sub: [s.brand, s.note, s.updated ? `${C.d(s.updated)} 更新` : ''].filter(Boolean).join(' · '), chevron: true, act: 'go', attrs: C.goAttr({ id: s.id }) })).join(''));
  },
  on() { return false; },
  css: ``
};
