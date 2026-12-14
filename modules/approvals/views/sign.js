/**
 * 待我簽（spec §7）：卡片＝單號、送件人、金額、照片縮圖；核准／退回；離職單本人簽名關。
 * 2026-12-14：標題下多一區「月底代墊彙整」（apvTodo.data.monthly；開關關且沒有待辦時後端不回這欄，當成空）。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { mountMonthly } from '../monthly.js';

export function mountSign(el, ctx) {
  let mon = null;
  return mountCardList(el, ctx, {
    scope: 'sign',
    title: '待我簽',
    hint: '輪到你簽的單。展開明細可以看內容與照片；退回要寫原因。',
    empty: '目前沒有等你簽的單',
    extra: (slot, reload) => {
      mon = mountMonthly(slot, ctx, { scope: 'sign', title: '月底代墊彙整', hint: '同仁當月送出的個人代墊彙整成一張清單，請你這一關再簽一次。核准或退回前可以先展開明細。', onChanged: reload });
      return mon;
    },
    load: async () => {
      const r = await ctx.api.call('approvals', 'apvTodo', {});
      if (!r || !r.ok) return r || { ok: false };
      const lists = (Array.isArray(r.data && r.data.monthly) ? r.data.monthly : []).filter((m) => m && m.act !== 'resend');
      if (mon) mon.set(lists, false);
      return { ok: true, empty: lists.length ? '沒有其他等你簽的單' : undefined, sections: [{ forms: Array.isArray(r.data && r.data.sign) ? r.data.sign : [] }] };
    }
  });
}
