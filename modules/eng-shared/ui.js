/**
 * modules/eng-shared/ui.js — 工程部門共用零件（樣式在 style.js，用法與例子看 redesign/KIT.md）。
 *
 * 兩種東西：
 * 1. 回傳 HTML 字串的小函式（esc、row、card、pills…）：不碰畫面，組好字串交給外殼 innerHTML。
 * 2. 會碰畫面的：fitFooter（固定底部列）、wireForm／read／fill（表單裡用點的選項）、onInput／keepFocus（搜尋框）。
 *    資料輸入一律是「整頁表單」（forms.js），沒有彈出框、沒有點外面就關的東西。
 *
 * 約定：
 * - 顯示用的文字參數一律「當 HTML 原樣放進去」，所以可以塞 bad('晚 8 天')、muted()、tag()、icon。
 *   外面來的資料（店名、人名、使用者打的字）請自己先 esc() 再傳。
 * - attrs 可以是物件（{ 'data-id': 'P1' }，值會自動跳脫）或一段屬性字串。
 * - 可以按的東西都帶 data-act；有選項值的（膠囊、切換鈕、分頁、兩段按鈕）另外帶 data-v。
 */
'use strict';

/* ───────────────────────── 小工具 ───────────────────────── */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
const fmt = (n) => Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-US');
/** 2886000 → 2,886,000（負數前面是「−」） */
export const money = (n) => (Number(n) < 0 ? '−' : '') + fmt(n);
/** 86000 → +86,000；-14000 → −14,000；0 → 0 */
export const signed = (n) => (Number(n) > 0 ? '+' : Number(n) < 0 ? '−' : '') + fmt(n);

const has = (v) => v != null && v !== '' && v !== false;
const plain = (html) => String(html == null ? '' : html).replace(/<[^>]*>/g, '').trim();

function at(attrs) {
  if (!attrs) return '';
  if (typeof attrs === 'string') return ' ' + attrs.trim();
  let out = '';
  for (const k of Object.keys(attrs)) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    out += v === true ? ` ${k}` : ` ${k}="${esc(v)}"`;
  }
  return out;
}
const actAt = (act, v) => (act ? ` data-act="${esc(act)}"` : '') + (v == null ? '' : ` data-v="${esc(v)}"`);
const pressed = (on) => ` aria-pressed="${on ? 'true' : 'false'}"`;

/* ───────────────────────── 圖示 ───────────────────────── */

const svg = (d) => `<svg class="eng-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
/** inline SVG：24×24、線粗 1.75、顏色跟著文字。只有真的用得到的這幾個。 */
export const icon = {
  back: svg('<path d="M15 5l-7 7l7 7"/>'),
  chevron: svg('<path d="M9 5l7 7l-7 7"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  edit: svg('<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M14 8l3 3"/>'),
  phone: svg('<path d="M6.5 3.5h3l1.5 4l-2 1.5a12 12 0 0 0 6 6l1.5-2l4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 5 5.1a1.5 1.5 0 0 1 1.5-1.6z"/>'),
  camera: svg('<path d="M4 9a1.5 1.5 0 0 1 1.5-1.5h2.25L9.25 5h5.5l1.5 2.5h2.25A1.5 1.5 0 0 1 20 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.25"/>'),
  file: svg('<path d="M7.5 3.5h6L18 8v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V5a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M13.5 3.5V8H18"/>'),
  photo: svg('<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="8.75" cy="10" r="1.5"/><path d="M4 17l5-4l3.5 2.5L16 12l4.5 4"/>'),
  video: svg('<rect x="3.5" y="6.5" width="12" height="11" rx="2"/><path d="M15.5 10.5L20.5 7.75v8.5L15.5 13.5"/>'),
  search: svg('<circle cx="11" cy="11" r="6.25"/><path d="M15.75 15.75L20 20"/>')
};

/* ───────────────────────── 文字 ───────────────────────── */

/** 紅字：只給壞消息（晚幾天、逾期、超出原預算、有問題） */
export const bad = (text) => `<span class="eng-bad">${text}</span>`;
/** 灰字 */
export const muted = (text) => `<span class="eng-muted">${text}</span>`;

/** 最上面輕量的「回上一層」。attrs 沒給 data-act 就是 back */
export function backRow(text, attrs) {
  const a = at(attrs);
  return `<button type="button" class="eng-back"${/\bdata-act=/.test(a) ? '' : ' data-act="back"'}${a}>${icon.back}<span>${text}</span></button>`;
}

/** 一句現況（大字）＋一到兩行灰字。name＝上面那一行店名（這一頁在講誰），可省略 */
export function headline(title, sub, sub2, name) {
  const subs = [].concat(sub, sub2).filter(has);       // 灰字行：可以給字串、也可以給字串陣列，每個一行
  return `<div class="eng-hl">${has(name) ? `<p class="eng-hl-n">${name}</p>` : ''}<h2 class="eng-hl-t">${title}</h2>` +
    `${subs.map((x) => `<p class="eng-hl-s">${x}</p>`).join('')}</div>`;
}

/** 分段頁的標題（比 headline 小一級）；右邊可以放連結或按鈕 */
export function pageTitle(text, rightHtml) {
  return `<div class="eng-pt"><h2 class="eng-pt-t">${text}</h2>${has(rightHtml) ? `<div class="eng-pt-r">${rightHtml}</div>` : ''}</div>`;
}

/** 分段頁標題下面那一句現況（main 一般字色、sub 灰字，sub 可省略）。每一段的 page() 第一個東西通常就是它 */
export function lead(main, sub) {
  return `<div class="eng-lead"><p class="eng-lead-m">${main}</p>${has(sub) ? `<p class="eng-lead-s">${sub}</p>` : ''}</div>`;
}

/** 卡片上方的小灰標；右邊可放文字連結 */
export function label(text, rightHtml) {
  return `<div class="eng-lab"><span>${text}</span>${has(rightHtml) ? `<span class="eng-lab-r">${rightHtml}</span>` : ''}</div>`;
}

/* ───────────────────────── 卡片與列 ───────────────────────── */

/** 一張白卡。cls：'eng-pad'＝自己放內容時的留白；'eng-form'＝放表單欄位 */
export function card(inner, cls) {
  return `<div class="eng-card${cls ? ' ' + cls : ''}">${inner}</div>`;
}

/** 卡片最下面一行灰字，右邊可放一個文字連結（例：已請款 … · 還沒請款 …｜登記請款） */
export function footLine(text, rightHtml) {
  return `<div class="eng-foot-line"><span>${text}</span>${has(rightHtml) ? rightHtml : ''}</div>`;
}

/**
 * 清單的一列：最多兩行、右邊一樣東西。
 * title 主文字｜sub 第二行灰字｜right 右邊那一樣（數字、日期、一句話、或 link()）｜rightSub 右邊第二行灰字
 * tag 右邊第二行的例外標籤（傳 tag() 的結果；跟 rightSub 二選一）｜lead 最左邊（傳 check() 的結果）
 * chevron 右箭頭｜act 有給就整列可點｜attrs｜bad 標題整句紅字｜sel 選中（淡藍底）｜below 兩行下面再放一塊（twoSeg、note、thumbs）
 */
export function row(o) {
  const r = o || {};
  const side2 = has(r.tag) ? r.tag : r.rightSub;
  const inner =
    (has(r.lead) ? `<span class="eng-row-lead">${r.lead}</span>` : '') +
    `<span class="eng-row-t${r.bad ? ' is-bad' : ''}">${has(r.title) ? r.title : ''}</span>` +
    (has(r.right) ? `<span class="eng-row-r">${r.right}</span>` : '') +
    (has(r.sub) ? `<span class="eng-row-s">${r.sub}</span>` : '') +
    (has(side2) ? `<span class="eng-row-r2">${side2}</span>` : '') +
    (r.chevron ? `<span class="eng-row-chev">${icon.chevron}</span>` : '') +
    (has(r.below) ? `<div class="eng-row-below">${r.below}</div>` : '');
  const cls = `eng-row${r.act ? ' is-act' : ''}${r.sel ? ' is-sel' : ''}`;
  const rest = `${actAt(r.act)}${r.sel ? ' aria-current="true"' : ''}${at(r.attrs)}`;
  if (!r.act) return `<div class="${cls}"${rest}>${inner}</div>`;
  // 裡面還有別的可以按的東西（打勾、兩段按鈕、連結）時不能用 button 包，改用 div＋role
  if (/<(button|a|input|select|textarea|div)\b/.test(inner)) { needKeys(); return `<div class="${cls}" role="button" tabindex="0"${rest}>${inner}</div>`; }
  return `<button type="button" class="${cls}"${rest}>${inner}</button>`;
}

/** 卡內灰色分段帶（日期、類別、急迫度）；right 是右邊的灰字 */
export function band(text, right) {
  return `<div class="eng-band"><span>${text}</span>${has(right) ? `<span class="eng-band-r">${right}</span>` : ''}</div>`;
}

/** 例外標籤。kind：bad 淡紅｜warn 淡黃｜info 淡藍（進行中）｜ok 淡綠｜mute 淡灰。正常狀態不要貼，用 okMark() */
export function tag(text, kind) {
  const k = /^(bad|warn|ok|info)$/.test(kind || '') ? kind : 'mute';
  return `<span class="eng-tag is-${k}">${text}</span>`;
}

/* ───────────────────────── 篩選、切換、分頁、搜尋 ───────────────────────── */

const numOf = (n) => (n == null || n === '' ? '' : `<b>${esc(n)}</b>`);

/** 篩選膠囊（選中是深色底）。items=[{v,text,n}]，n 是後面的數字 */
export function pills(items, current, act) {
  return `<div class="eng-pills" role="group">${(items || []).map((it) => {
    const on = String(it.v) === String(current);
    return `<button type="button" class="eng-pill${on ? ' is-on' : ''}"${actAt(act, it.v)}${pressed(on)}><span>${it.text}</span>${numOf(it.n)}</button>`;
  }).join('')}</div>`;
}

/** 切換鈕（淡灰條＋白色滑塊）：兩三種互斥的看法。items=[{v,text,n}]。放在表單裡時 act 就是欄位名 */
export function seg(items, current, act) {
  return `<div class="eng-seg" role="group">${(items || []).map((it) => {
    const on = String(it.v) === String(current);
    return `<button type="button" class="eng-seg-b${on ? ' is-on' : ''}"${actAt(act, it.v)}${pressed(on)}><span>${it.text}</span>${numOf(it.n)}</button>`;
  }).join('')}</div>`;
}

/** 一排底線文字分頁。items=[{v,text,n}]，n 是小紅數字（0 不顯示） */
export function tabs(items, current, act) {
  return `<div class="eng-tabs" role="tablist">${(items || []).map((it) => {
    const on = String(it.v) === String(current);
    return `<button type="button" class="eng-tab${on ? ' is-on' : ''}" role="tab" aria-selected="${on ? 'true' : 'false'}"${actAt(act, it.v)}><span>${it.text}</span>${Number(it.n) > 0 ? `<i class="eng-tab-n">${esc(it.n)}</i>` : ''}</button>`;
  }).join('')}</div>`;
}

/** 搜尋框。打字時外殼會收到 act（用 onInput 接），value 是目前的字 */
export function searchBox(placeholder, act, value) {
  return `<label class="eng-search">${icon.search}<input class="eng-search-i" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false"` +
    ` placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" value="${esc(value)}"${actAt(act)}></label>`;
}

/* ───────────────────────── 數字與流程 ───────────────────────── */

/** 摘要格，最多三格。cells=[{k,v,unit,bad}] */
export function summary(cells) {
  return `<div class="eng-card eng-sum">${(cells || []).slice(0, 3).map((c) =>
    `<div class="eng-sum-c"><div class="eng-sum-k">${c.k}</div><div class="eng-sum-v${c.bad ? ' is-bad' : ''}">${c.v}${has(c.unit) ? `<span class="eng-sum-u">${c.unit}</span>` : ''}</div></div>`
  ).join('')}</div>`;
}

/**
 * 直排算式（放在 card() 裡）。lines=[{k,v,op,strong,bad,ok,sub}]
 * 有 v 的是一行「名稱｜金額」：op 是名稱前面的加減號、sub 是名稱下面的小灰字、strong 是合計（上面一條線、金額大字）、bad 金額紅字。
 * 沒有 v 的是一行結論（靠右）：bad 紅字、ok 綠字、都沒有是灰字。v 給數字會自動加千分位。
 */
export function sums(lines) {
  const list = lines || [];
  const hasOp = list.some((l) => has(l.op));
  return `<div class="eng-sums">${list.map((l) => {
    if (!has(l.v) && l.v !== 0) return `<p class="eng-sums-end${l.bad ? ' is-bad' : l.ok ? ' is-ok' : ''}">${l.k}</p>`;
    return `<div class="eng-sums-l${hasOp ? ' has-op' : ''}${l.strong ? ' is-strong' : ''}${l.bad ? ' is-bad' : ''}">` +
      (hasOp ? `<span class="eng-sums-op">${has(l.op) ? esc(l.op) : ''}</span>` : '') +
      `<span class="eng-sums-k">${l.k}${has(l.sub) ? `<span class="eng-sums-sub">${l.sub}</span>` : ''}</span>` +
      `<span class="eng-sums-v">${typeof l.v === 'number' ? money(l.v) : l.v}</span></div>`;
  }).join('')}</div>`;
}

const STEP_SAY = { done: '走完了', now: '現在這一站', todo: '還沒到' };

/**
 * 直排步驟（放在 card() 裡）。list=[{text,state,date,sub,bad,act,attrs}]
 * state：done 走完（綠底白勾）｜now 現在（主色環、粗體）｜todo 還沒到（空心灰圈、灰字）
 * date 右邊的日期或一句話｜sub 第二行｜bad 第二行整行紅字｜act 有給就整列可點
 */
export function steps(list) {
  return `<ol class="eng-steps">${(list || []).map((s) => {
    const st = s.state === 'done' || s.state === 'now' ? s.state : 'todo';
    const el = s.act ? 'button' : 'div';
    return `<li class="eng-step is-${st}"${st === 'now' ? ' aria-current="step"' : ''}>` +
      `<${el}${s.act ? ' type="button"' : ''} class="eng-step-b"${actAt(s.act)}${at(s.attrs)}>` +
      `<span class="eng-step-dot">${st === 'done' ? icon.check : ''}<span class="visually-hidden">${STEP_SAY[st]}</span></span>` +
      `<span class="eng-step-t">${has(s.text) ? s.text : ''}</span>` +
      (has(s.date) ? `<span class="eng-step-d">${s.date}</span>` : '') +
      (has(s.sub) ? `<span class="eng-step-s${s.bad ? ' is-bad' : ''}">${s.sub}</span>` : '') +
      `</${el}></li>`;
  }).join('')}</ol>`;
}

/** 一條細進度條（全模組只有點交用） */
export function progress(done, total) {
  const t = Math.max(0, Number(total) || 0);
  const d = Math.min(t, Math.max(0, Number(done) || 0));
  const pct = t ? Math.round(d / t * 1000) / 10 : 0;
  return `<div class="eng-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${t}" aria-valuenow="${d}"><i style="width:${pct}%"></i></div>`;
}

/* ───────────────────────── 打勾、兩段按鈕、照片、空狀態 ───────────────────────── */

/** 打勾的圓圈（看起來 26、點擊範圍 44）。label 是給讀屏的一句話。通常放在 row 的 lead */
export function check(o) {
  const c = o || {};
  return `<button type="button" class="eng-check${c.on ? ' is-on' : ''}" role="checkbox" aria-checked="${c.on ? 'true' : 'false'}"` +
    `${has(c.label) ? ` aria-label="${esc(c.label)}"` : ''}${actAt(c.act)}${at(c.attrs)}><span class="eng-check-c">${icon.check}</span></button>`;
}

/** 兩段大按鈕（確認｜有問題）。value：'yes'｜'no'｜''；按了外殼會收到 act，data-v 是 yes 或 no；attrs 兩顆都會帶 */
export function twoSeg(o) {
  const t = o || {};
  const one = (v, text) => {
    const on = t.value === v;
    return `<button type="button" class="eng-two-b is-${v}${on ? ' is-on' : ''}"${actAt(t.act, v)}${pressed(on)}${at(t.attrs)}>${text}</button>`;
  };
  return `<div class="eng-two" role="group">${one('yes', has(t.yes) ? t.yes : '確認')}${one('no', has(t.no) ? t.no : '有問題')}</div>`;
}

/** 照片縮圖一排：ids 是檔號，畫好之後由 files.hydrate() 換成讀回來的縮圖（Blob 網址） */
export function thumbs(ids) {
  const list = (Array.isArray(ids) ? ids : []).slice(0, 12);
  return list.length ? `<div class="eng-thumbs" role="group" aria-label="照片 ${list.length} 張">${list.map((id, i) => `<img data-fid="${esc(id)}" alt="第 ${i + 1} 張照片" width="56" height="56">`).join('')}</div>` : '';
}

/** 空狀態（自己就是一張白卡）：一句話講什麼沒有、一句灰字講接下來、可以放一顆按鈕 */
export function empty(title, sub, btnHtml) {
  return `<div class="eng-card eng-empty"><h3 class="eng-empty-t">${title}</h3>${has(sub) ? `<p class="eng-empty-s">${sub}</p>` : ''}${has(btnHtml) ? btnHtml : ''}</div>`;
}

/** 卡片裡一行置中的灰字（篩選後沒有符合的） */
export const none = (text) => `<p class="eng-none">${text}</p>`;

/* ───────────────────────── 按鈕、連結、說明 ───────────────────────── */

const BTN = { primary: 'btn btn-primary eng-btn', secondary: 'btn btn-secondary eng-btn is-line', tonal: 'btn eng-btn is-tonal', outline: 'btn eng-btn is-outline', danger: 'btn btn-danger eng-btn', text: 'btn eng-btn is-text' };

/** 按鈕（平台的 .btn）。kind：primary｜secondary（預設）｜danger｜text；block 整排；disabled 不能按 */
export function btn(text, act, o) {
  const b = o || {};
  return `<button type="button" class="${BTN[b.kind] || BTN.secondary}${b.block ? ' btn-block' : ''}"${actAt(act)}${b.disabled ? ' disabled' : ''}${at(b.attrs)}>${text}</button>`;
}

/** 文字連結（點擊範圍 44）。attrs 有 href 就是 a（例：{ href: 'tel:0900000001' }） */
export function link(text, act, attrs) {
  const a = at(attrs);
  return /\bhref=/.test(a)
    ? `<a class="eng-link"${actAt(act)}${a}>${text}</a>`
    : `<button type="button" class="eng-link"${actAt(act)}${a}>${text}</button>`;
}

/** 幾顆按鈕與連結排成一排（放不下會換行，按鈕平分寬度） */
export const acts = (...parts) => `<div class="eng-acts">${parts.filter(has).join('')}</div>`;

/** 一行說明（淡藍底）。kind：'bad' 淡紅底（狀況）｜'warn' 淡黃底 */
export function note(text, kind) {
  return `<p class="eng-note${kind === 'bad' || kind === 'warn' ? ' is-' + kind : ''}">${text}</p>`;
}

/** 一行小字白話說明（灰字、13px 以上）：第一次出現的生字旁邊用，不是按鈕也不是卡片 */
export const hint = (text) => `<p class="eng-hint">${text}</p>`;

/** 頁面最下面一行灰字：只能查看的身分 */
export const readonlyLine = (text) => `<p class="eng-ro">${has(text) ? text : '只能查看，要改請找工程部'}</p>`;

/* ───────────────────────── 表單 ───────────────────────── */

let uid = 0;
const idOf = (name) => `eng-f-${String(name || 'x').replace(/[^\w-]/g, '')}-${++uid}`;

/** 文字輸入框（平台的 .input）。o：type、value、placeholder、inputmode、attrs */
export function input(name, o) {
  const i = o || {};
  return `<input class="input eng-in" id="${idOf(name)}" name="${esc(name)}" type="${esc(i.type || 'text')}" autocomplete="off"` +
    `${has(i.value) ? ` value="${esc(i.value)}"` : ''}${has(i.placeholder) ? ` placeholder="${esc(i.placeholder)}"` : ''}${has(i.inputmode) ? ` inputmode="${esc(i.inputmode)}"` : ''}${at(i.attrs)}>`;
}

/** 多行文字框。o：value、placeholder、rows */
export function textarea(name, o) {
  const i = o || {};
  return `<textarea class="input eng-in" id="${idOf(name)}" name="${esc(name)}" rows="${Number(i.rows) || 3}"${has(i.placeholder) ? ` placeholder="${esc(i.placeholder)}"` : ''}${at(i.attrs)}>${esc(i.value)}</textarea>`;
}

/** 下拉。options：字串或 {v,text} */
export function select(name, options, value) {
  return `<select class="input eng-in" id="${idOf(name)}" name="${esc(name)}">${(options || []).map((op) => {
    const v = typeof op === 'object' ? op.v : op;
    const t = typeof op === 'object' ? op.text : op;
    return `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(t)}</option>`;
  }).join('')}</select>`;
}

/**
 * 表單欄位：欄位名在上、控制項在下、最下面一行灰字說明。
 * o.when：'欄位名=值'（或 '欄位名!=值'），符合才出現（例：有沒有狀況選「有」才出現文字框）
 */
export function field(labelText, controlHtml, hint, o) {
  const m = /\sid="([^"]+)"/.exec(controlHtml || '');
  const lab = has(labelText) ? (m ? `<label class="eng-field-l" for="${m[1]}">${labelText}</label>` : `<div class="eng-field-l">${labelText}</div>`) : '';
  const when = o && o.when ? ` data-when="${esc(o.when)}" hidden` : '';
  return `<div class="eng-field"${when}>${lab}${controlHtml || ''}${has(hint) ? `<p class="eng-field-h">${hint}</p>` : ''}</div>`;
}

/** 表單裡用點的選項。items：字串或 {v,text}；o：name 欄位名、multi 可多選、picked 已選（值或陣列） */
export function chips(items, o) {
  const c = o || {};
  const picked = [].concat(c.picked == null ? [] : c.picked).map(String);
  return `<div class="eng-chips" role="group" data-name="${esc(c.name)}"${c.multi ? ' data-multi' : ''}>${(items || []).map((it) => {
    const v = typeof it === 'object' ? it.v : it;
    const t = typeof it === 'object' ? it.text : it;
    const on = picked.includes(String(v));
    return `<button type="button" class="eng-chip${on ? ' is-on' : ''}" data-v="${esc(v)}"${pressed(on)}>${t}</button>`;
  }).join('')}</div>`;
}

/**
 * 拍照／選檔：點了開相機或檔案（手機可以直接拍），選好就立刻上傳，一個檔一列，哪一個沒上去、可以只重傳那一個。
 * 這裡只畫空的框；列與上傳由 uploader.js 接手（forms.js 畫完表單後呼叫）。name＝欄位名；accept 預設照片與 PDF。
 * kind：photo｜doc（預設）｜media（照片或影片，第二批只有報修建單用；要自己傳 accept）。media 可再傳 maxVideo（最多幾支影片，uploader 先擋）。
 */
export function uploadBox(text, hint, name, o) {
  const x = o || {};
  const kind = x.kind === 'photo' ? 'photo' : x.kind === 'media' ? 'media' : 'doc';
  return `<div class="eng-up" data-name="${esc(has(name) ? name : 'photos')}" data-kind="${kind}" data-n="0"${x.multi === false ? ' data-single' : ''}${kind === 'media' && Number(x.maxVideo) > 0 ? ` data-max-video="${Math.floor(Number(x.maxVideo))}"` : ''}>` +
    `<div class="eng-up-list"></div>` +
    `<input class="eng-up-file" type="file" accept="${esc(x.accept || 'image/*,application/pdf')}"${x.multi === false ? '' : ' multiple'}${x.camera ? ' capture="environment"' : ''} tabindex="-1" aria-hidden="true">` +
    `<button type="button" class="eng-photo" data-up-add><span class="eng-photo-in">${icon.camera}<span class="eng-photo-t">${has(text) ? text : '拍照或選照片'}</span></span>` +
    `${has(hint) ? `<span class="eng-photo-h">${hint}</span>` : ''}</button></div>`;
}

/* ───────────────────────── 表格、版面 ───────────────────────── */

/**
 * 電腦是表格、手機自動變成兩行的列（同一份 DOM，自己就是一張白卡）。
 * cols=[{k,label,align,w}]：align 'right' 靠右；w 欄寬（例 '120px'、'28%'）
 * rows=[{cells:{k:html}, title, sub, right, rightSub, tag, act, attrs, sel}]：電腦用 cells，手機用 title／sub／right／rightSub（跟 row 一樣）
 * empty：沒有列的時候卡片裡那一句話
 */
export function table(o) {
  const t = o || {};
  const cols = t.cols || [];
  const rows = t.rows || [];
  if (!rows.length) return card(none(has(t.empty) ? t.empty : '沒有符合的資料'));
  const right = (c) => (c.align === 'right' ? ' class="is-right"' : '');
  const head = cols.map((c) => `<th scope="col"${right(c)}${has(c.w) ? ` style="width:${esc(c.w)}"` : ''}>${has(c.label) ? c.label : ''}</th>`).join('');
  const body = rows.map((r) => {
    const cells = r.cells || {};
    const tds = cols.map((c) => `<td${right(c)}>${has(cells[c.k]) ? cells[c.k] : ''}</td>`).join('');
    const m = row({ title: has(r.title) ? r.title : cells[(cols[0] || {}).k], sub: r.sub, right: r.right, rightSub: r.rightSub, tag: r.tag, below: r.below });
    if (r.act) needKeys();
    return `<tr class="eng-tr${r.act ? ' is-act' : ''}${r.sel ? ' is-sel' : ''}"${r.act ? ' tabindex="0"' : ''}${actAt(r.act)}${at(r.attrs)}>${tds}<td class="eng-td-m">${m}</td></tr>`;
  }).join('');
  return `<div class="eng-card"><table class="eng-tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** 電腦左右兩欄（左 340px、右邊自動）；手機就是上下接著排 */
export const cols = (left, right) => `<div class="eng-cols"><div class="eng-col">${left}</div><div class="eng-col">${right}</div></div>`;

/** 固定在底部的操作列：左邊一句現況、右邊按鈕。放在 .eng-root 裡面（放哪都可以），畫完記得呼叫 fitFooter */
export function footerBar(noteText, btnHtml) {
  return `<div class="eng-foot"><p class="eng-foot-n">${has(noteText) ? noteText : ''}</p>${has(btnHtml) ? btnHtml : ''}</div>`;
}

/* ═════════════════════════ 排法照舊版的幾塊：專案卡、六格分頁、四格數字、時間線、四步進度 ═════════════════════════ */

/**
 * 專案卡：店名｜開幕日（大字），第二行身分｜狀態標籤，最下面一行加盟主與電話。
 * o：name、meta、date、dateWord（預設「開幕」）、tag（傳 tag()）、owner:{name,phone}
 */
export function projCard(o) {
  const tel = o.owner ? String(o.owner.phone || '').replace(/[^\d+]/g, '') : '';
  return `<div class="eng-card eng-pj"><div class="eng-pj-a"><h2 class="eng-pj-n">${o.name}</h2>${has(o.date) ? `<p class="eng-pj-d"><b>${o.date}</b>${has(o.dateWord) ? o.dateWord : '開幕'}</p>` : '<span></span>'}` +
    `<p class="eng-pj-m">${o.meta}</p>${has(o.tag) ? `<p class="eng-pj-t">${o.tag}</p>` : ''}</div>` +
    (o.owner ? `<div class="eng-pj-b"><span class="eng-pj-o"><i>加盟主</i>${o.owner.name}</span><a class="eng-pj-p" data-act="tel" href="tel:${esc(tel)}" aria-label="打電話給加盟主 ${esc(o.owner.phone)}">${icon.phone}<span>${o.owner.phone}</span></a></div>` : '') + '</div>';
}

/** 六格分頁：手機三欄兩排、電腦一排，全部同一屏。items=[{v,text,n}]，n 是紅色件數（0 不顯示） */
export function tray(items, current, act) {
  return `<div class="eng-tray" role="tablist" style="--n:${(items || []).length};--m:${Math.min(3, (items || []).length)}">${(items || []).map((it) => {
    const on = String(it.v) === String(current);
    return `<button type="button" class="eng-tray-b${on ? ' is-on' : ''}" role="tab" aria-selected="${on ? 'true' : 'false'}"${actAt(act, it.v)}><span>${it.text}</span>${Number(it.n) > 0 ? `<i class="eng-tray-n">${esc(it.n)}</i>` : ''}</button>`;
  }).join('')}</div>`;
}

/**
 * 四格數字（手機 2×2、電腦一排）。cells=[{k,v,unit,s,bad,ok,warn,act,attrs,link}]
 * k 名稱｜v 大字｜unit 單位｜s 下面一句（bad 紅、ok 綠、warn 橘，其他灰）｜act 有給就整格可點｜link 名稱右邊的文字連結（跟 act 二選一）
 * foot：整張卡最下面一條（例如「另有 1 張等簽回」），可省略
 */
export function kpis(cells, foot) {
  return `<div class="eng-card eng-kp"><div class="eng-kp-g">${(cells || []).map((c) => {
    const el = c.act ? 'button' : 'div';
    const tone = c.bad ? ' is-bad' : c.ok ? ' is-ok' : c.warn ? ' is-warn' : '';
    return `<${el}${c.act ? ' type="button"' : ''} class="eng-kp-c${c.act ? ' is-act' : ''}"${actAt(c.act)}${at(c.attrs)}>` +
      `<span class="eng-kp-k"><span>${c.k}</span>${has(c.link) ? c.link : ''}</span><span class="eng-kp-v">${c.v}${has(c.unit) ? `<small>${c.unit}</small>` : ''}</span>` +
      `<span class="eng-kp-s${tone}">${has(c.s) ? c.s : ''}</span></${el}>`;
  }).join('')}</div>${has(foot) ? `<div class="eng-kp-f">${foot}</div>` : ''}</div>`;
}

/**
 * 時間線（放在 card() 裡）。list=[{n,text,state,word,date,orig,tag,why,actions}]：word 是「完成／預計」，orig 是原訂日期（沒改過就不給）
 * state：done 綠底白勾｜now 主色圓點、整塊淡藍底，按鈕放在這裡｜todo 灰圈數字
 */
export function timeline(list) {
  return `<ol class="eng-tl">${(list || []).map((x) => `<li class="eng-tl-i is-${x.state}"${x.state === 'now' ? ' aria-current="step"' : ''}>` +
    `<span class="eng-tl-o">${x.state === 'done' ? icon.check : esc(x.n)}<span class="visually-hidden">${STEP_SAY[x.state]}</span></span>` +
    `<span class="eng-tl-n">${x.text}${has(x.tag) ? x.tag : ''}</span>` +
    `<span class="eng-tl-d"><i>${x.word}</i><b>${x.date}</b>${has(x.orig) ? `<small>原訂</small><small>${x.orig}</small>` : ''}</span>` +
    `${has(x.why) ? `<span class="eng-tl-w">${x.why}</span>` : ''}${has(x.actions) ? `<span class="eng-tl-a">${x.actions}</span>` : ''}</li>`).join('')}</ol>`;
}

/** 橫排步驟（變更單四步）。list=[{text,sub,state}]，記號跟時間線同一套：綠勾做完、主色圓點現在、灰圈還沒 */
export function flow(list) {
  return `<ol class="eng-fl" style="--n:${(list || []).length}">${(list || []).map((x) => `<li class="is-${x.state}"${x.state === 'now' ? ' aria-current="step"' : ''}><span class="eng-fl-o">${x.state === 'done' ? icon.check : ''}</span><span>${x.text}${has(x.sub) ? `<small>${x.sub}</small>` : ''}</span></li>`).join('')}</ol>`;
}

/** 卡片裡的標題列：左邊標題、右邊灰字或連結 */
export const cardHead = (text, right) => `<div class="eng-ch"><h3>${text}</h3>${has(right) ? `<span class="eng-ch-r">${right}</span>` : ''}</div>`;
/** 綠勾＋字：做完了的狀態（不用標籤底色） */
export const okMark = (text) => `<span class="eng-okm">${icon.check}<span>${text}</span></span>`;

/* ═════════════════════════ 以下會碰畫面 ═════════════════════════ */

const hasDom = typeof document !== 'undefined';
const isMobile = () => hasDom && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches;
const noMotion = () => hasDom && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* 用 div／tr 做的可點列，補上 Enter 與空白鍵（button 本來就有） */
let keysOn = false;
function needKeys() {
  if (keysOn || !hasDom) return;
  keysOn = true;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target;
    if (!t || !t.matches || !t.matches('.eng-row[role="button"], .eng-tr[tabindex]')) return;
    e.preventDefault();
    t.click();
  });
}

const setOn = (el, on) => { el.classList.toggle('is-on', !!on); el.setAttribute('aria-pressed', on ? 'true' : 'false'); };

/** 讀出一塊表單現在的值：{ 欄位名: 值 }。chips 多選是陣列；切換鈕與兩段按鈕的欄位名是它的 act；上傳框是已經傳上去幾個 */
export function read(box) {
  const out = {};
  if (!box || !box.querySelectorAll) return out;
  box.querySelectorAll('input[name], select[name], textarea[name]').forEach((el) => {
    out[el.name] = el.type === 'checkbox' ? el.checked : String(el.value || '').trim();
  });
  box.querySelectorAll('.eng-chips[data-name]').forEach((g) => {
    const on = Array.from(g.querySelectorAll('.eng-chip.is-on')).map((c) => c.getAttribute('data-v'));
    out[g.getAttribute('data-name')] = g.hasAttribute('data-multi') ? on : (on[0] || '');
  });
  box.querySelectorAll('.eng-seg, .eng-two').forEach((g) => {
    const first = g.querySelector('[data-act]');
    const on = g.querySelector('.is-on');
    if (first) out[first.getAttribute('data-act')] = on ? on.getAttribute('data-v') : '';
  });
  box.querySelectorAll('.eng-up[data-name]').forEach((w) => { out[w.getAttribute('data-name')] = Number(w.getAttribute('data-n')) || 0; });
  return out;
}

/**
 * 把 read() 讀出來的值填回表單（草稿還原用）。找不到的欄位略過。上傳框不在這裡還原（uploader.js 管）。
 */
export function fill(box, values) {
  if (!box || !box.querySelectorAll || !values) return;
  box.querySelectorAll('input[name], select[name], textarea[name]').forEach((el) => {
    if (!Object.prototype.hasOwnProperty.call(values, el.name)) return;
    if (el.type === 'checkbox') el.checked = !!values[el.name];
    else el.value = values[el.name] == null ? '' : String(values[el.name]);
  });
  box.querySelectorAll('.eng-chips[data-name]').forEach((g) => {
    const n = g.getAttribute('data-name');
    if (!Object.prototype.hasOwnProperty.call(values, n)) return;
    const want = [].concat(values[n] == null ? [] : values[n]).map(String);
    g.querySelectorAll('.eng-chip').forEach((c) => setOn(c, want.includes(c.getAttribute('data-v'))));
  });
  box.querySelectorAll('.eng-seg, .eng-two').forEach((g) => {
    const first = g.querySelector('[data-act]');
    if (!first) return;
    const n = first.getAttribute('data-act');
    if (!Object.prototype.hasOwnProperty.call(values, n)) return;
    g.querySelectorAll('[data-act]').forEach((b) => setOn(b, b.getAttribute('data-v') === String(values[n])));
  });
  syncWhen(box);
}

function syncWhen(box) {
  const list = box.querySelectorAll('[data-when]');
  if (!list.length) return;
  const v = read(box);
  list.forEach((el) => {
    const m = /^([^!=]+)(!?=)(.*)$/.exec(el.getAttribute('data-when') || '');
    if (!m) return;
    const cur = v[m[1].trim()];
    const hit = Array.isArray(cur) ? cur.includes(m[3]) : String(cur == null ? '' : cur) === m[3];
    el.hidden = m[2] === '=' ? !hit : hit;
  });
}

export { syncWhen };
const wired = typeof WeakSet === 'function' ? new WeakSet() : null;

/**
 * 讓一塊表單裡「用點的」東西可以按：chips（單選／多選）、切換鈕、兩段按鈕、field 的 when。
 * 表單畫在頁面上之後要自己叫一次（forms.js 會叫）。
 */
export function wireForm(box) {
  if (!box || !box.addEventListener) return box;
  if (wired && wired.has(box)) { syncWhen(box); return box; }
  if (wired) wired.add(box);
  box.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const chip = t.closest('.eng-chip');
    if (chip) {
      const g = chip.closest('.eng-chips');
      if (g && g.hasAttribute('data-multi')) setOn(chip, !chip.classList.contains('is-on'));
      else if (g) g.querySelectorAll('.eng-chip').forEach((c) => setOn(c, c === chip));
    }
    const sb = t.closest('.eng-seg-b');
    if (sb) sb.parentElement.querySelectorAll('.eng-seg-b').forEach((b) => setOn(b, b === sb));
    const tb = t.closest('.eng-two-b');
    if (tb) { const was = tb.classList.contains('is-on'); tb.parentElement.querySelectorAll('.eng-two-b').forEach((b) => setOn(b, b === tb && !was)); }
    if (chip || sb || tb) syncWhen(box);
  });
  syncWhen(box);
  return box;
}

/**
 * 外殼每次畫完之後呼叫：量手機底部四格（.m-tabs）的實際高度，讓固定底部列貼在它上面、內容底部自動多留空間；
 * 順便把提示訊息往上讓、把選中的分頁捲到看得到的地方。回傳清除用的函式（重畫前、離開時呼叫）。
 */
export function fitFooter(root) {
  if (!hasDom || !root || !root.style) return () => {};
  const tabsEl = document.querySelector('.m-tabs');
  const html = document.documentElement;
  const px = (n) => Math.round(n * 100) / 100 + 'px';
  const viewNav = document.querySelector('[data-role="view-nav"]');
  function apply() {
    // 電腦版的分頁列黏在最上面：量它的高度，讓黏在頂端的提示條接在下面（手機用平台的 --m-bar-h／--m-nav-h，不用量）
    const top = viewNav && !isMobile() ? viewNav.getBoundingClientRect().height : 0;
    if (top) root.style.setProperty('--eng-top', px(top)); else root.style.removeProperty('--eng-top');
    const nav = tabsEl ? tabsEl.getBoundingClientRect().height : 0;       // 電腦沒有底部四格，量到 0
    if (nav) root.style.setProperty('--eng-nav', px(nav)); else root.style.removeProperty('--eng-nav');
    const foot = root.querySelector('.eng-foot');
    const fixed = foot && getComputedStyle(foot).position === 'fixed';
    const fh = fixed ? foot.getBoundingClientRect().height : 0;
    if (fh) {
      root.style.setProperty('--eng-foot-h', px(fh));
      html.style.setProperty('--eng-toast', px(nav + fh + 12));
    } else {
      root.style.removeProperty('--eng-foot-h');
      html.style.removeProperty('--eng-toast');
    }
  }
  apply();
  const on = root.querySelector('.eng-tab.is-on');
  if (on && on.parentElement && on.parentElement.scrollWidth > on.parentElement.clientWidth) {
    on.parentElement.scrollLeft = on.offsetLeft - (on.parentElement.clientWidth - on.offsetWidth) / 2;
  }
  window.addEventListener('resize', apply);
  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(apply);
    if (tabsEl) ro.observe(tabsEl);
    if (viewNav) ro.observe(viewNav);
    const foot = root.querySelector('.eng-foot');
    if (foot) ro.observe(foot);
  }
  return function stop() {
    window.removeEventListener('resize', apply);
    if (ro) ro.disconnect();
    html.style.removeProperty('--eng-toast');
  };
}

/**
 * 接搜尋框（或任何帶 data-act 的輸入框）打字：handler(act, el)。注音選字選到一半不會觸發，選完才觸發。
 * 回傳拆掉監聽的函式。
 */
export function onInput(host, handler) {
  if (!host || !host.addEventListener) return () => {};
  const fire = (e) => {
    const el = e.target;
    if (!el || !el.matches || !el.matches('input[data-act], textarea[data-act], select[data-act]')) return;
    if (e.type === 'input' && e.isComposing) return;
    handler(el.getAttribute('data-act'), el, e);
  };
  host.addEventListener('input', fire);
  host.addEventListener('compositionend', fire);
  return () => { host.removeEventListener('input', fire); host.removeEventListener('compositionend', fire); };
}

/** 重畫整頁時讓正在打字的輸入框不掉游標：keepFocus(root, () => 重畫) */
export function keepFocus(root, redraw) {
  const a = hasDom ? document.activeElement : null;
  const keep = a && root && root.contains(a) && a.matches && a.matches('input[data-act], textarea[data-act]')
    ? { act: a.getAttribute('data-act'), s: a.selectionStart, e: a.selectionEnd } : null;
  redraw();
  if (!keep) return;
  const b = Array.from(root.querySelectorAll('input[data-act], textarea[data-act]')).find((x) => x.getAttribute('data-act') === keep.act);
  if (!b) return;
  b.focus({ preventScroll: true });
  try { b.setSelectionRange(keep.s, keep.e); } catch (_) { /* 有些輸入框不能設游標 */ }
}

export { isMobile };
