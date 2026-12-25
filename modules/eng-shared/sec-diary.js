/** modules/eng-shared/sec-diary.js — 施工日誌。暫時版。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';

export default {
  id: 'diary', name: '施工日誌', short: '日誌',
  can: (role) => role === 'eng',
  status(p) {
    const x = C.diaryInfo(p);
    return { text: x.last ? `上一篇 ${C.d(x.last.date)} · ${x.last.trades.join('、')}` : '還沒開始寫' };
  },
  today() { return []; },
  badge() { return 0; },
  digest(p) {
    return p.diary.slice(0, 2).map((e) => U.row({ title: `${C.d(e.date)} · ${e.trades.join('、')}`, sub: e.text })).join('') || U.empty('還沒有日誌', '');
  },
  page(p) {
    const x = C.diaryInfo(p);
    if (!x.n) return U.empty('還沒有日誌', '進場施工後，每天寫一篇：點工種、拍照就好');
    return U.lead(x.wroteToday ? '今天寫過了' : `今天 ${C.TODAY_TEXT}還沒寫`) + U.card(p.diary.map((e) => U.band(C.d(e.date), U.esc(e.by)) + `<div class="eng-pad"><b>${U.esc(e.trades.join('、'))}</b><p>${U.esc(e.text)}</p>${e.issue ? `<p>${U.bad('狀況：' + e.issue)}</p>` : ''}${U.thumbs(e.photos)}</div>`).join(''));
  },
  footer(p, role) {
    if (role !== 'eng' || !C.isLive(p)) return null;
    const x = C.diaryInfo(p);
    return x.wroteToday ? null : { note: `今天 ${C.TODAY} 還沒寫日誌`, html: U.btn('寫今天的日誌', 'diary-new', { kind: 'primary' }) };
  },
  on(act, el, env) {
    if (act === 'diary-new') { env.demo(); return true; }
    return false;
  },
  css: `.eng-pad{padding:12px 16px}`
};
