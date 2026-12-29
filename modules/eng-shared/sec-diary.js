/** modules/eng-shared/sec-diary.js — 施工日誌：每天一篇，點工種、拍照、補一句、有沒有狀況。寫過的可以改字（不能刪，日誌是紀錄）。照片是讀回來的縮圖。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';

const wroteToday = (p, v) => !!(p.diary && p.diary[0] && p.diary[0].date === v.today);
/** 底部那一列會不會出現（會的話，「今天還沒寫」就只在那一列講，頁面上不重複） */
const hasFooter = (p, v) => !!(v.edit && p.live && p.diary && !wroteToday(p, v));

export default {
  id: 'diary', name: '施工日誌', short: '日誌',
  can: (v, p) => !!(p && Array.isArray(p.diary)),
  today() { return []; },
  badge() { return 0; },
  page(p, v) {
    const list = p.diary;
    if (!list.length) return U.empty('還沒有日誌', '進場施工後，每天寫一篇：點工種、拍照就好', v.edit && p.live ? U.btn('寫今天的日誌', 'diary-new', { kind: 'primary' }) : '');
    return (hasFooter(p, v) ? '' : U.lead(wroteToday(p, v) ? '今天寫過了' : `今天 ${C.dw(v.today)}還沒寫`))
      + U.card(list.map((e) => U.band(C.dw(e.date), U.esc(e.by))
        + `<div class="eng-pad"><b>${U.esc((e.trades || []).join('、'))}</b>${e.text ? `<p>${U.esc(e.text)}</p>` : ''}${e.issue ? `<p>${U.bad('狀況：' + U.esc(e.issue))}</p>` : ''}${U.thumbs(e.photos)}${v.edit ? `<div class="eng-pad-a">${U.link('改這篇的字', 'diary-edit', { 'data-did': e.id })}</div>` : ''}</div>`).join(''));
  },
  footer(p, v) {
    return hasFooter(p, v) ? { note: `今天 ${C.dw(v.today)}還沒寫日誌`, html: U.btn('寫今天的日誌', 'diary-new', { kind: 'primary' }) } : null;
  },
  async on(act, el, env) {
    if (act === 'diary-new') { env.nav({ id: env.p.id, tab: 'diary', form: 'diary-new' }); return true; }
    if (act === 'diary-edit') { env.nav({ id: env.p.id, tab: 'diary', form: 'diary-edit', did: el.getAttribute('data-did') }); return true; }
    return false;
  },
  css: `.eng-pad{display:flex;flex-direction:column;gap:6px;padding:12px 16px}.eng-pad-a{display:flex;justify-content:flex-end}.eng-pad-a .eng-link{margin:-8px 0 -12px}`
};
