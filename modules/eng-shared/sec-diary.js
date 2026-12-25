/** modules/eng-shared/sec-diary.js — 施工日誌：每天一篇，點工種、拍照、補一句、有沒有狀況。寫過的可以改字（不能刪，日誌是紀錄）。 */
'use strict';
import * as U from './ui.js';
import * as C from './calc.js';
import { TODAY, TODAY_TEXT } from './consts.js';

export default {
  id: 'diary', name: '施工日誌', short: '日誌',
  can: (v) => v.diary,
  today() { return []; },
  badge() { return 0; },
  page(p, v) {
    const x = p.c.diary;
    if (!x.n) return U.empty('還沒有日誌', '進場施工後，每天寫一篇：點工種、拍照就好', v.edit && p.live ? U.btn('寫今天的日誌', 'diary-new', { kind: 'primary' }) : '');
    return U.lead(x.wroteToday ? '今天寫過了' : `今天 ${TODAY_TEXT}還沒寫`)
      + U.card(p.diary.map((e, i) => U.band(C.d(e.date), U.esc(e.by))
        + `<div class="eng-pad"><b>${U.esc(e.trades.join('、'))}</b>${e.text ? `<p>${U.esc(e.text)}</p>` : ''}${e.issue ? `<p>${U.bad('狀況：' + U.esc(e.issue))}</p>` : ''}${U.thumbs(e.photos)}${v.edit ? `<div class="eng-pad-a">${U.link('改這篇的字', 'diary-edit', { 'data-i': i })}</div>` : ''}</div>`).join(''));
  },
  footer(p, v) {
    if (!v.edit || !p.live) return null;
    const x = p.c.diary;
    return x.wroteToday ? null : { note: `今天 ${C.d(TODAY)} 還沒寫日誌`, html: U.btn('寫今天的日誌', 'diary-new', { kind: 'primary' }) };
  },
  async on(act, el, env) {
    if (act === 'diary-new') { env.nav({ id: env.p.id, tab: 'diary', form: 'diary-new' }); return true; }
    if (act === 'diary-edit') { env.nav({ id: env.p.id, tab: 'diary', form: 'diary-edit', i: el.getAttribute('data-i') }); return true; }
    return false;
  },
  css: `.eng-pad{display:flex;flex-direction:column;gap:6px;padding:12px 16px}.eng-pad-a{display:flex;justify-content:flex-end}.eng-pad-a .eng-link{margin:-8px 0 -12px}`
};
