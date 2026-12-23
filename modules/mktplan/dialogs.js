/**
 * modules/mktplan/dialogs.js — 年度計畫的對話框：衝突並列、修改紀錄、匯入預覽／失敗、新增計畫、未存提醒
 * 全部走系統共用的 ctx.ui.dialog（內容放 DOM 節點，使用者資料一律先經 esc）。
 */
'use strict';

import { DEFAULT_KIND_LABELS } from './lib.js';

/** html 裡的使用者文字（<pre>）不直接寫進字串：HTML 解析器會吃掉 <pre> 開頭的第一個換行（跟 <textarea> 一樣）。
 *  改成先放空的 <pre data-pre="i">，建好之後用 textContent 填，換行與空白原樣顯示（B2）。 */
function node(html, texts) {
  const d = document.createElement('div');
  d.className = 'mp-wide';
  d.innerHTML = html;
  if (texts) d.querySelectorAll('pre[data-pre]').forEach((p) => { p.textContent = texts[Number(p.getAttribute('data-pre'))]; });
  return d;
}

/** 在 texts 登記一段使用者文字，回傳要放進 html 的空 <pre>（沒有字顯示「（空白）」） */
function pre(texts, text, attrs) {
  texts.push(text || '（空白）');
  return `<pre data-pre="${texts.length - 1}"${attrs ? ' ' + attrs : ''}></pre>`;
}

/** 格子的人話名稱：「3 月 檔期／新品 W2」 */
export function cellName(kinds, c) {
  const label = (kinds && kinds[c.kind]) || DEFAULT_KIND_LABELS[c.kind] || c.kind;
  return `${c.month} 月 ${label}${c.kind === 'theme' ? '' : ' W' + c.week}`;
}

/** 這一格還沒儲存：結果 'drop'＝不儲存、離開；其他＝繼續編輯 */
export function askDiscard(ctx, name) {
  const esc = ctx.fmt.esc;
  return ctx.ui.dialog({
    title: '這一格還沒儲存',
    body: node(`<p>${esc(name)}：你改的字還沒有存。</p>`),
    actions: [
      { label: '繼續編輯', value: 'stay', variant: 'secondary' },
      { label: '不儲存', value: 'drop', variant: 'danger' }
    ]
  });
}

/** 衝突：兩份並列。回 'theirs'（保留目前內容）｜'mine'（用我寫的覆蓋）｜null（先回去編輯） */
export function askConflict(ctx, { name, mine, current }) {
  const esc = ctx.fmt.esc;
  const who = current.updated_by_name || current.updated_by || '同事';
  const when = current.updated_at ? ctx.fmt.datetime(current.updated_at) : '';
  const T = [];
  const body = node(`<p>${esc(name)}：兩份都在，選一份留下。</p>
      <div class="mp-two">
        <div><b>你寫的</b>${pre(T, mine, 'data-role="mp-mine"')}</div>
        <div><b>目前內容</b><br><small>${esc(who)}${when ? '，' + esc(when) : ''}</small>${pre(T, current.text, 'data-role="mp-theirs"')}</div>
      </div>`, T);
  const opened = ctx.ui.dialog({
    title: '這一格剛被別人改過',
    body,
    actions: [
      { label: '用我寫的覆蓋', value: 'mine', variant: 'secondary' },
      { label: '保留目前內容', value: 'theirs', variant: 'secondary' },
      { label: '先回去編輯', value: null, variant: 'primary' }
    ]
  });
  // 平台對話框一律把焦點放在第一顆（覆蓋）：改放到主按鈕，視窗一跳出來就按 Enter 不會蓋掉同事的字
  const box = body.closest ? body.closest('.dialog') : null;
  const safe = box ? box.querySelector('.dialog-actions .btn-primary') : null;
  if (safe) safe.focus();
  return opened;
}

/** 修改紀錄（單格，新到舊） */
export function showHistory(ctx, { name, data }) {
  const esc = ctx.fmt.esc;
  const items = (data && data.items) || [];
  const T = [];
  const rows = items.map((h) => `<div class="mp-hi" data-role="mp-hist-item">
      <div class="mp-who"><b>${esc(h.by_name || h.by || '')}</b>　${esc(ctx.fmt.datetime(h.at))}　${h.via === 'import' ? '匯入' : '編輯'}</div>
      <div class="mp-two"><div>改之前${pre(T, h.before)}</div><div>改之後${pre(T, h.after)}</div></div>
    </div>`).join('');
  return ctx.ui.dialog({
    title: '修改紀錄',
    body: node(`<p>${esc(name)}</p>${rows || '<p class="mp-note">這一格還沒有修改紀錄。</p>'}${data && data.more ? '<p class="mp-note">只顯示最近 50 筆。</p>' : ''}`, T),
    actions: [{ label: '關閉', value: null, variant: 'secondary' }]
  });
}

const OP = { add: ['新增', 'mp-op-add'], update: ['修改', 'mp-op-update'], clear: ['清空', 'mp-op-clear'] };

/** 匯入預覽。回 'commit'（確認寫入）｜null。沒有任何差異時只給「關閉」 */
export function showImportPreview(ctx, { data, kinds, fileName }) {
  const esc = ctx.fmt.esc;
  const c = data.counts || {};
  const changes = data.changes || [];
  const total = changes.length;
  const clears = changes.filter((x) => x.op === 'clear');
  const T = [];
  const blocks = changes.map((x) => {
    const [label, cls] = OP[x.op] || [x.op, ''];
    const body = x.op === 'add'
      ? pre(T, x.after)
      : `<div class="mp-two"><div><small>改之前</small>${pre(T, x.before)}</div><div><small>改之後</small>${pre(T, x.after)}</div></div>`;
    return `<div class="mp-chg" data-role="mp-chg" data-op="${esc(x.op)}"><b class="${cls}">${esc(label)}</b>　<b>${esc(cellName(kinds, x))}</b>${body}</div>`;
  }).join('');
  const missing = (data.missing || []).map((m) => cellName(kinds, { month: m.month, kind: m.kind, week: 0 }).replace(/ W0$/, '')).join('、');
  const html = total === 0
    ? `<p data-role="mp-nodiff"><b>檔案和目前的計畫完全一樣，沒有要匯入的東西。</b></p>
       <p class="mp-note">檔案：${esc(fileName)}　共 ${esc(data.rows)} 列資料</p>`
    : `<p class="mp-sum" data-role="mp-counts"><span class="mp-op-add"><b>新增 ${esc(c.add || 0)}</b> 格</span><span class="mp-op-update"><b>修改 ${esc(c.update || 0)}</b> 格</span><span class="mp-op-clear"><b>清空 ${esc(c.clear || 0)}</b> 格</span><span>相同 ${esc(c.same || 0)} 格</span></p>
       ${clears.length ? `<p class="mp-warn" data-role="mp-clear-warn">這次會清空 ${clears.length} 格原本有字的內容（下面標「清空」的）。清掉的字可以到那一格的「修改紀錄」找回來。</p>` : ''}
       <div class="mp-chgs">${blocks}</div>
       <p class="mp-note" style="margin-top:12px">檔案：${esc(fileName)}　共 ${esc(data.rows)} 列資料。按下確認才會寫入。</p>`;
  const miss = missing ? `<p class="mp-note" data-role="mp-missing">這些列不在檔案裡，維持原樣：${esc(missing)}</p>` : '';
  const actions = total === 0
    ? [{ label: '關閉', value: null, variant: 'secondary' }]
    : [
      { label: '取消', value: null, variant: 'secondary' },
      { label: `確認匯入 ${total} 格`, value: 'commit', variant: 'primary' }
    ];
  return ctx.ui.dialog({ title: '匯入前先比對', body: node(html + miss, T), actions });
}

/** 匯入被拒或檔案不能用：整批都沒寫。回 'retry'（只有 retry 為真時有這個選項）｜null */
export function showImportRefused(ctx, { title, message, lines, retry }) {
  const esc = ctx.fmt.esc;
  const list = (lines || []).length ? `<div class="mp-chgs">${lines.map((l) => `<div class="mp-chg" data-role="mp-conflict-line">${esc(l)}</div>`).join('')}</div>` : '';
  const actions = [{ label: '關閉', value: null, variant: 'secondary' }];
  if (retry) actions.push({ label: '重新預覽', value: 'retry', variant: 'primary' });
  return ctx.ui.dialog({
    title,
    body: node(`<p data-role="mp-refused-msg">${esc(message)}</p><p><b>整份檔案都沒有匯入，計畫維持原樣。</b></p>${list}`),
    actions
  });
}

/** 新增計畫。回 {brand, year} 或 null；year 先驗過範圍 */
export async function askNewPlan(ctx, track, { brands, brand, year, limits }) {
  const esc = ctx.fmt.esc;
  const min = (limits && limits.year_min) || 2024;
  const max = (limits && limits.year_max) || 2100;
  let curBrand = brand;
  let curYear = year;
  let err = '';
  for (;;) {
    const opts = brands.map((b) => `<option value="${esc(b.brand)}"${b.brand === curBrand ? ' selected' : ''}>${esc(b.brand_name)}</option>`).join('');
    const root = node(`<label class="mp-fld"><span>品牌</span><select class="input" data-role="mp-np-brand">${opts}</select></label>
      <label class="mp-fld"><span>年度（${min}–${max}）</span><input class="input" data-role="mp-np-year" type="number" inputmode="numeric" min="${min}" max="${max}" step="1" value="${esc(curYear)}"></label>
      ${err ? `<p class="mp-err" role="alert" data-role="mp-np-err">${esc(err)}</p>` : ''}
      <p class="mp-note">建好之後是 12 個月的空白表：在全年總覽點月份進到細表，按「＋ 檔期／新品」等按鈕，再點要填的那一週；主軸點「未填主軸」就能填。</p>`);
    const v = await track(ctx.ui.dialog({
      title: '新增計畫',
      body: root,
      actions: [
        { label: '取消', value: null, variant: 'secondary' },
        { label: '建立', value: 'ok', variant: 'primary' }
      ]
    }));
    if (v !== 'ok') return null;
    curBrand = root.querySelector('[data-role="mp-np-brand"]').value;
    const raw = root.querySelector('[data-role="mp-np-year"]').value.trim();
    curYear = raw;
    const n = Number(raw);
    if (!/^\d{4}$/.test(raw) || !Number.isInteger(n) || n < min || n > max) {
      err = `年度請填 ${min}–${max} 之間的四位數字`;
      continue;
    }
    return { brand: curBrand, year: n };
  }
}
