/**
 * modules/attendance/index.js — 考勤管理：嵌入營運系統「出勤核定」單一功能（&only=duty）。
 * 握手在 embed.js（與 modules/storeops/embed.js 逐字相同）。
 */
'use strict';

import { createEmbed } from './embed.js';
import { unwrap, toAlerts, toBadge, toGapAlert, toHoursGapAlert } from './alerts.js';
import { mobileHooks } from './mobile.js';

const embed = createEmbed({
  title: '考勤管理',
  query: '&only=duty',
  use: 'duty',
  allowReturn: true,   // 獨立網址 ?only=duty 的「用管理系統帳號登入」改從這裡進（2026-12-24，原本借 #/storeops，央廚與一悟的人進不去）
  tabs: true,   // 出勤核定的子分頁畫在管理系統頁頂、跟「考勤管理」同一列，2026-10-20
  slim: true    // 不畫「只顯示出勤核定…」說明列；「在新分頁開啟」只在連不上或取不到入場券時才出現（2026-12-15）
});

// 首頁待辦與側邊欄數字（2026-10-24，營運系統 spec §17.5）：走代轉 ns attendance／action attAlerts，只有件數
async function fetchAlerts(ctx) {
  try { return unwrap(await ctx.api.call('attendance', 'attAlerts')); } catch (e) { return null; }
}

// 值班主管本人的申請找不到上層（2026-10-28，docs/req-upper）：平台後端 attUpperGaps，只有人資主管／管理員回得出內容；失敗當沒有
async function fetchGaps(ctx) {
  try {
    const r = await ctx.api.call('platform', 'attUpperGaps');
    return [toGapAlert(r), toHoursGapAlert(r)].filter(Boolean);   // 申請找不到上層＋工時沒人核（2026-10-30）
  } catch (e) { return []; }
}

export default {
  ...embed,
  async alerts(ctx) {
    const [data, gaps] = await Promise.all([fetchAlerts(ctx), fetchGaps(ctx)]);
    const out = toAlerts(data);
    if (out && gaps.length && !(data && data.pending === true)) gaps.forEach((g) => out.push(g));
    return out;
  },
  // 讀不到或還在統計時丟錯，不回 null（2026-11-10）：殼把「正常回 null」當成沒有待辦、會把上次的件數清掉；
  // 丟錯才會留著舊數字並標「未更新」（需求：讀不到不可當成 0）。讀得到、真的沒有待辦時回 0。
  async badge(ctx) {
    const n = toBadge(await fetchAlerts(ctx));
    if (n === null) throw new Error('考勤待辦這一輪沒讀到');
    return n;
  },
  // 手機「待處理」：我送出的、我核過的、可以直接核准（2026-11-06）
  ...mobileHooks
};
