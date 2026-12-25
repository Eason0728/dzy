/**
 * modules/eng-shared/ext-pick.js — 第二～四批共用的「挑一個」：選店（搜尋＋依品牌分組）、選廠商（可依類別篩、看得到派工次數與平均完工天數）、類別膠囊。
 * 全部是回傳 HTML 字串的函式（外面來的字一律在這裡跳脫），畫完之後呼叫 wirePick(box) 接上搜尋與篩選。
 * 挑選的結果就是表單裡一個 .eng-chips[data-name]（單選），讀值、還原草稿都跟第一批的膠囊一樣（ui.js 的 read／fill）。
 * 停用的廠商不會出現在可選名單（舊單照樣顯示名稱是畫面的事，不在這裡）。
 */
'use strict';

import * as U from './ui.js';

const E = U.esc;

/** 「派工 4 次・平均 4.0 天」；後端給的 stats：{ dispatchN, doneN, avgDays, openN }；avgDays 沒有（null）寫「—」 */
export function statsText(stats) {
  const s = stats || {};
  if (!Number(s.dispatchN)) return '還沒派過工';
  const avg = s.avgDays == null ? '—' : Number(s.avgDays).toFixed(1);
  return `派工 ${Number(s.dispatchN)} 次・平均 ${avg} 天`;
}

/**
 * 類別膠囊（單選或多選）。skills：[{code,name,off}]（停用的不出現，除非在 picked 裡——舊資料照樣顯示）。
 * o：name 欄位名；multi；first：最前面多一顆（例 { v:'', text:'全部' }）；picked
 */
export function skillChips(skills, o) {
  const x = o || {};
  const picked = [].concat(x.picked == null ? [] : x.picked).map(String);
  const list = (skills || []).filter((s) => !s.off || picked.includes(String(s.code))).map((s) => ({ v: s.code, text: E(s.name) + (s.off ? '（已停用）' : '') }));
  return U.chips((x.first ? [x.first] : []).concat(list), { name: x.name || 'skill', multi: !!x.multi, picked });
}

/**
 * 選店：搜尋框＋依品牌分組的格子（手機一列一個、電腦一列三個）。
 * sites：engExtMe.sites［{site,name,brand,kind:'store'|'project'}］；picked：目前選的 site；name：欄位名（預設 site）
 * 目前選的店不在名單裡（專案之後作廢了）：多放一格「（已不在名單）」讓舊資料還能顯示
 */
export function sitePick(sites, picked, name) {
  const list = (sites || []).slice();
  if (picked && !list.some((s) => s.site === picked)) list.push({ site: picked, name: '（已不在名單的店）', brand: '', kind: 'store' });
  if (!list.length) return `<p class="eng-pick-none">還沒有可以選的門市</p>`;
  const groups = [];
  list.forEach((s) => {
    const b = s.brand || '其他';
    let g = groups.find((x) => x.brand === b);
    if (!g) { g = { brand: b, items: [] }; groups.push(g); }
    g.items.push(s);
  });
  const body = groups.map((g) => `<p class="eng-pick-b" data-brand="${E(g.brand)}">${E(g.brand)}</p>` + g.items.map((s) => {
    const on = s.site === picked;
    return `<button type="button" class="eng-chip${on ? ' is-on' : ''}" data-v="${E(s.site)}" data-text="${E((s.name + ' ' + g.brand).toLowerCase())}" data-brand="${E(g.brand)}" aria-pressed="${on ? 'true' : 'false'}">`
      + `<span>${E(s.name)}${s.kind === 'project' ? '<span class="eng-pick-new">新店</span>' : ''}</span></button>`;
  }).join('')).join('');
  return `<div class="eng-pick">${U.searchBox('打字找店名', 'pick-q', '')}<div class="eng-chips eng-pickg" role="group" data-name="${E(name || 'site')}" data-pick="site">${body}</div></div>`;
}

/**
 * 選廠商：只列「使用中」的廠商（vendors：engVendorList 的 rows）；每格＝名稱＋專長與派工統計。
 * data-skills 讓上面的類別膠囊（欄位名 vskill）能篩；篩到沒有時顯示「還沒有這個類別的廠商」（由 wirePick 控制）
 */
export function vendorPick(vendors, picked, name) {
  const act = (vendors || []).filter((v) => v.state === 'active' || v.state === undefined);
  if (!act.length) return `<p class="eng-pick-none" data-vnone>還沒有廠商，先新增一家常合作的</p>`;
  const cells = act.map((v) => {
    const on = v.id === picked;
    const sk = (v.skills || []).map((s) => s.name).join('、');
    const open = v.stats && Number(v.stats.openN) ? `・處理中 ${Number(v.stats.openN)} 件` : '';
    return `<button type="button" class="eng-chip${on ? ' is-on' : ''}" data-v="${E(v.id)}" data-skills="${E((v.skills || []).map((s) => s.code).join(' '))}" aria-pressed="${on ? 'true' : 'false'}">`
      + `<span>${E(v.name)}</span><small>${E(sk ? sk + '・' : '')}${E(statsText(v.stats))}${E(open)}</small></button>`;
  }).join('');
  // 類別篩不到任何廠商時，applyPick 改列全部，並把清單上方這一行灰字打開（不是只說「沒有」就沒下文了）
  return `<p class="eng-pick-fall" data-vfall hidden>${VFALL_TEXT}</p>`
    + `<div class="eng-chips eng-pickg" role="group" data-name="${E(name || 'vendor_id')}" data-pick="vendor">${cells}</div>`;
}
/** 這個類別一家廠商都沒有時，清單上方的說明 */
export const VFALL_TEXT = '這個類別還沒有廠商，先列出全部';

/** 把搜尋框與「vskill」類別膠囊接起來：打字或點類別就只留符合的格子。重複呼叫沒關係 */
export function applyPick(box) {
  if (!box || !box.querySelectorAll) return;
  const q = String((box.querySelector('input[data-act="pick-q"]') || {}).value || '').trim().toLowerCase();
  const vs = box.querySelector('.eng-chips[data-name="vskill"] .eng-chip.is-on');
  const code = vs ? vs.getAttribute('data-v') : '';
  const sg = box.querySelector('.eng-pickg[data-pick="site"]');
  if (sg) {
    const shown = {};
    sg.querySelectorAll('.eng-chip').forEach((c) => {
      const ok = !q || String(c.getAttribute('data-text') || '').includes(q);
      c.hidden = !ok;
      if (ok) shown[c.getAttribute('data-brand')] = true;
    });
    sg.querySelectorAll('.eng-pick-b').forEach((p) => { p.hidden = !shown[p.getAttribute('data-brand')]; });
  }
  const vg = box.querySelector('.eng-pickg[data-pick="vendor"]');
  if (vg) {
    const cells = Array.from(vg.querySelectorAll('.eng-chip'));
    const has = (c) => String(c.getAttribute('data-skills') || '').split(' ').includes(code);
    // 這個類別沒有任何廠商（例如報修類別是「瓦斯」但還沒登錄瓦斯廠商）→ 改列全部，上面一行灰字說明；有符合的照舊只留符合的
    const fallback = !!code && cells.length > 0 && !cells.some(has);
    cells.forEach((c) => { c.hidden = !!code && !fallback && !has(c); });
    const note = box.querySelector('p[data-vfall]');
    if (note) note.hidden = !fallback;
  }
}
/** 表單畫完後呼叫：接上搜尋與類別篩選（用事件委派，整個表單只接一次） */
export function wirePick(box) {
  if (!box || !box.addEventListener || box._pickWired) return;
  box._pickWired = true;
  const again = () => applyPick(box);
  box.addEventListener('input', (e) => { if (e.target && e.target.matches && e.target.matches('input[data-act="pick-q"]')) again(); });
  box.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('.eng-chips[data-name="vskill"] .eng-chip')) setTimeout(again, 0); });
  again();
}
