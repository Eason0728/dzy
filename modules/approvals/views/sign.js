/**
 * 待我簽（spec §7）：一張單一列，點一列開右邊面板（金額、欄位、照片縮圖、簽核進度），核准／退回固定在面板底部；離職單本人簽名關。
 * 2026-12-14：多一區「月底代墊彙整」（apvTodo.data.monthly；開關關且沒有待辦時後端不回這欄，當成空）。
 * 2026-12-22 改外觀：工具列（搜尋、種類、單位、「N 張等你簽・共 M 元」）、拿掉標題說明卡；請求與動作不變。
 */
'use strict';

import { mountCardList } from '../list-view.js';
import { mountMonthly } from '../monthly.js';
import { money } from '../lib.js';

const sumOf = (fs) => fs.reduce((a, f) => a + (typeof f.amount === 'number' ? f.amount : 0), 0);

export function mountSign(el, ctx) {
  let mon = null;
  return mountCardList(el, ctx, {
    scope: 'sign',
    empty: '目前沒有等你簽的單',
    emptyGo: true,
    summary: (fs) => (fs.length ? `${fs.length} 張等你簽・共 ${money(sumOf(fs))} 元` : ''),
    extra: (slot, reload, host) => {
      mon = mountMonthly(slot, ctx, { scope: 'sign', title: '月底代墊彙整', host, onChanged: reload });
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
