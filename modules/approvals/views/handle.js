/**
 * 待我辦（spec §7）：財務／採購／人資部的人，簽完的單按「已處理」或退回送件人；
 * 人資／admin 另外會看到「找不到簽核人」的單（exception），可以改派。
 * 2026-12-22 改外觀：同待我簽的一列一張＋右邊面板版面（共用 list-view.js）；請求與動作不變。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { money } from '../lib.js';

const sumOf = (fs) => fs.reduce((a, f) => a + (typeof f.amount === 'number' ? f.amount : 0), 0);

export function mountHandle(el, ctx) {
  return mountCardList(el, ctx, {
    scope: 'handle',
    empty: '目前沒有等你辦的單',
    emptyGo: true,
    summary: (fs) => (fs.length ? `${fs.length} 張等你辦・共 ${money(sumOf(fs))} 元` : ''),
    load: async () => {
      const r = await ctx.api.call('approvals', 'apvTodo', {});
      if (!r || !r.ok) return r || { ok: false };
      const d = r.data || {};
      return { ok: true, sections: [
        { title: '待承辦', forms: Array.isArray(d.handle) ? d.handle : [] },
        { title: '找不到合格簽核人（請指派）', forms: Array.isArray(d.exception) ? d.exception : [] }
      ] };
    }
  });
}
