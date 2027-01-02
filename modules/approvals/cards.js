/**
 * modules/approvals/cards.js — 單據卡片與明細的 HTML（純字串函式，不碰 DOM，方便測試）
 * 樣式一律沿用 components.css 既有 class（card／tag／btn／table）；少量版面用 inline style 且只引用 tokens 變數。
 */
'use strict';

import { TYPE_LABEL, KIND_LABEL, CATEGORY, catLabel, STATUS, DEPT_LABEL, REMIT_TYPES, whereText, stepWho, visibleActions, money, isMatrixRoute, advStepLine, stepLabel, unitpayNote, costText, unitLabel } from './lib.js';
import { travelBodyHtml, travelFlagCount } from './travel-cards.js';

export const ACTION_LABEL = {
  submit: '送出', resubmit: '改完再送', approve: '核准', reject: '退回', skip: '跳過（沒人可簽）', reassign: '改派',
  withdraw: '撤回', handle: '承辦處理', sign: '本人簽名', void: '作廢', unpaid: '取消已匯款'
};

const THUMB = 'width:72px;height:72px;object-fit:cover;border-radius:var(--radius);border:1px solid var(--line);background:var(--bg);cursor:pointer';

export function statusTag(status, esc) {
  const s = STATUS[status] || [status || '', ''];
  return `<span class="tag ${s[1]}">${esc(s[0])}</span>`;
}

/** 照片縮圖列：<img data-file> 由 hydrateImages 之後補 src。kind=sign 的簽名檔不放縮圖（只在明細看） */
export function thumbsHtml(files, esc, max = 5) {
  const list = (files || []).filter((f) => f && f.kind !== 'sign').slice(0, max);
  if (!list.length) return '';
  return `<div class="btn-row" data-role="thumbs">${list.map((f) => `<img data-file="${esc(f.id)}" alt="照片" style="${THUMB}">`).join('')}</div>`;
}

/**
 * 一張單的卡片。scope: sign／handle／mine／all（決定哪些按鈕可能出現，實際看 form.can）。
 */
export function cardHtml(form, scope, esc, fmt) {
  const f = form || {};
  const who = f.sender ? `${f.sender.unit_name || ''} ${f.sender.name || ''}`.trim() : '';
  const subj = f.subject && f.subject.name ? `｜對象：${f.subject.name}` : '';
  const where = whereText(f);
  const acts = visibleActions(f, scope);
  const notes = f.type === 'travel' ? travelFlagCount(f) : 0;   // 差旅單：有旗標時卡片上加黃色提示（列表資料沒帶明細時為 0，展開明細後最上方另有黃色提示）
  const rejected = f.status === 'rejected' && f.reject_note ? `<p class="field-hint">退回原因：${esc(f.reject_note)}</p>` : '';
  return `
  <div class="card stack" data-role="apv-card" data-id="${esc(f.id)}" data-status="${esc(f.status)}"${f.stuck ? ' data-stuck="1"' : ''}>
    <div class="card-row row-wrap">
      <div class="card-title">${esc(f.id)}　${esc(TYPE_LABEL[f.type] || f.type)}</div>
      <div class="btn-row">${f.stuck ? '<span class="tag tag-danger">卡關</span>' : ''}${notes ? `<span class="tag tag-warn" data-role="travel-notes-tag">有 ${notes} 項要注意</span>` : ''}${statusTag(f.status, esc)}</div>
    </div>
    <p class="text-muted">${esc(who)}${esc(subj)}${typeof f.amount === 'number' ? `｜NT$ ${esc(money(f.amount))}` : ''}${f.created_at ? `｜${esc(fmt.datetime(f.created_at))}` : ''}</p>${f.cost_unit ? `<p data-role="cost-unit">${esc(costText(f.cost_unit, f.type))}</p>` : ''}
    ${where ? `<p>${esc(where)}</p>` : ''}
    ${rejected}
    ${thumbsHtml(f.files, esc)}
    <div data-role="detail"></div>
    <div class="btn-row">
      <button type="button" class="btn btn-secondary" data-act="view">展開明細</button>
      ${acts.map((a) => `<button type="button" class="btn ${a.variant}" data-act="${a.act}">${esc(a.label)}</button>`).join('')}
    </div>
  </div>`;
}

function row(th, td, esc) { return `<tr><th>${esc(th)}</th><td>${td}</td></tr>`; }

export function bodyHtml(form, esc) {
  const b = (form && form.body) || {};
  if (form.type === 'purchase') {
    const items = Array.isArray(b.items) ? b.items : [];
    return `<div class="table-wrap"><table class="table"><thead><tr><th>品名</th><th>數量</th><th>單位</th><th>單價</th></tr></thead><tbody>
      ${items.map((it) => `<tr><td>${esc(it.name)}</td><td>${esc(it.qty)}</td><td>${esc(it.unit)}</td><td>${esc(money(it.price))}</td></tr>`).join('')}
      </tbody></table></div>
      <table class="table"><tbody>${row('廠商', esc(b.vendor || '—'), esc)}${row('用途', esc(b.purpose), esc)}${row('需求日', esc(b.need_date), esc)}${row('合計', `NT$ ${esc(money(form.amount))}`, esc)}</tbody></table>`;
  }
  if (form.type === 'expense') {
    return `<table class="table"><tbody>${row('支出日', esc(b.spend_date), esc)}${row('類別', esc(CATEGORY[b.category] || b.category), esc)}${row('金額', `NT$ ${esc(money(b.amount))}`, esc)}${row('說明', esc(b.desc), esc)}
      ${row('付款對象', b.payee === 'vendor' ? `廠商：${esc(b.vendor_name || '')}` : '還代墊的同仁（自己）', esc)}${b.purchase_id ? row('對應請購單', esc(b.purchase_id), esc) : ''}</tbody></table>`;
  }
  if (form.type === 'advance') {
    const t = `<table class="table"><tbody>${row('支出日', esc(b.spend_date), esc)}${row('類別', esc(catLabel('advance', b)), esc)}${row('金額', `NT$ ${esc(money(b.amount))}`, esc)}${row('說明', esc(b.desc), esc)}
      ${row('付款對象', '還代墊的同仁（送件人）', esc)}</tbody></table>`;
    // .table 最小寬 480px，沒有 .table-wrap 包著手機 375 會撐出橫向捲軸；新規則的單（route.matrix）先包起來，舊單維持原樣（HTML 逐字相同）
    return isMatrixRoute(form.route) ? `<div class="table-wrap">${t}</div>` : t;
  }
  if (form.type === 'unitpay') {
    return `<table class="table"><tbody>${b.spend_date ? row('費用日期', esc(b.spend_date), esc) : ''}${row('希望付款日', esc(b.pay_date), esc)}${row('類別', esc(catLabel('unitpay', b)), esc)}${row('金額', `NT$ ${esc(money(b.amount))}`, esc)}${row('廠商', esc(b.vendor_name || ''), esc)}${row('說明', esc(b.desc), esc)}</tbody></table>`;
  }
  if (form.type === 'travel') return travelBodyHtml(form, esc);
  if (form.type === 'personnel') {
    const side = (o) => o ? [o.unit, o.title, o.pay !== undefined && o.pay !== null && o.pay !== '' ? `薪資 ${money(Number(o.pay))}` : ''].filter(Boolean).join('／') : '';
    return `<table class="table"><tbody>${row('種類', esc(KIND_LABEL[b.kind] || b.kind), esc)}${row(b.kind === 'leave' ? '最後上班日' : '生效日', esc(b.effective), esc)}${row('原本', esc(side(b.from) || '—'), esc)}${row('改成', esc(side(b.to) || '—'), esc)}${row('原因', esc(b.reason), esc)}</tbody></table>`;
  }
  return '';
}

export function eventsHtml(events, esc, fmt) {
  const list = Array.isArray(events) ? events : [];
  if (!list.length) return '';
  return `<div class="field-hint">處理紀錄</div><ul>${list.map((e) => `<li>${esc(fmt.datetime(e.at))}　${esc((e.actor && e.actor.name) || '')}　${esc(ACTION_LABEL[e.action] || e.action)}${e.note ? `：${esc(e.note)}` : ''}</li>`).join('')}</ul>`;
}

/** 展開後的明細（apvGet 回來的 {form, events}） */
export function detailHtml(data, esc, fmt) {
  const form = (data && data.form) || {};
  const files = Array.isArray(form.files) ? form.files : [];
  const imgs = files.map((f) => `<img data-file="${esc(f.id)}" data-big="1" alt="${f.kind === 'sign' ? '簽名' : '照片'}" style="${THUMB}">`).join('');
  const matrix = isMatrixRoute(form.route);   // 個人代墊新規則（2026-12-14）：每關顯示中文職稱與白話狀態；舊單與其他單種維持原樣
  const steps = ((form.route && form.route.steps) || []).map((s, i) => {
    if (matrix) {
      const x = advStepLine(s, i === form.step && form.status === 'signing', false, { status: form.status, events: data.events });
      return `<li data-role="apv-step">${esc(x.mark)} ${esc(x.text)}${x.warn ? `<span class="field-hint">　${esc(x.warn)}</span>` : ''}</li>`;
    }
    const mark = s.status === 'done' ? '✓' : s.status === 'skipped' ? '跳過' : (i === form.step && form.status === 'signing' ? '▶' : '○');
    const names = (s.candidates || []).map((c) => c.name).join('、');
    return `<li>${esc(mark)} ${esc(stepLabel(s))}${s.self ? '（送件人本人核准）' : names ? `（${esc(names)}）` : ''}</li>`;
  }).join('');
  const cost = form.cost_unit ? `<p data-role="cost-unit">送件人單位：${esc((form.sender && form.sender.unit_name) || '')}｜${esc(costText(form.cost_unit, form.type))}</p>` : '';   // 只有費用算別的單位才多這一行
  return `<div class="stack" data-role="detail-body">${cost}
    ${bodyHtml(form, esc)}
    ${imgs ? `<div class="btn-row">${imgs}</div>` : ''}
    ${steps ? `<div class="field-hint">簽核路線</div><ul>${steps}</ul>` : ''}
    ${eventsHtml(data && data.events, esc, fmt)}
  </div>`;
}

// ============================================================
// 2026-12-22 清單改版（一列一張＋右邊面板）：以下全是新增，上面的 cardHtml／detailHtml／bodyHtml 一個字都沒動
// （有測試拿它們跟舊版逐字比對）。純字串函式，不碰 DOM。樣式在 list-view.js 的 APL_CSS（class 一律 apl- 前綴）。
// ============================================================

const DAY = 24 * 3600 * 1000;
/** 種類標籤的顏色（個人代墊／單位請款／舊費用請款＝藍、請購＝黃、差旅與人事＝灰） */
export const TYPE_TONE = { advance: 'b', expense: 'b', unitpay: 'b', purchase: 'w', travel: 'g', personnel: 'g' };

export function typeTag(type, esc) {
  return `<span class="apl-ty apl-ty-${TYPE_TONE[type] || 'g'}">${esc(TYPE_LABEL[type] || type || '')}</span>`;
}

/** 事由：列表資料沒帶 body，所以要等 apvGet 的 body 回來才算得出（body 可省略，用 form.body）。算不出來回空字串 */
export function reasonText(form, body) {
  const f = form || {};
  const b = body || f.body || null;
  if (f.type === 'personnel') {
    const k = b && KIND_LABEL[b.kind] ? KIND_LABEL[b.kind] : '';
    return [k, f.subject && f.subject.name ? f.subject.name : ''].filter(Boolean).join('　');
  }
  if (!b) return '';
  if (f.type === 'purchase') {
    const first = Array.isArray(b.items) && b.items[0] && b.items[0].name ? String(b.items[0].name) : '';
    return String(b.purpose || '') || first;
  }
  return String(b.desc || '');
}

/** 個人代墊等匯款、還沒到期：後端給 remit_due 且沒卡關 →「預計 M/10 匯款」（取代等待天數）；其他回空字串。到期與否只看後端的 stuck */
export function remitDueText(form) {
  const f = form || {};
  if (f.status !== 'handling' || f.stuck) return '';
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(f.remit_due || '');
  return m ? `預計 ${Number(m[1])}/${Number(m[2])} 匯款` : '';
}

/** 卡在這一關多久（整天）：用 updated_at（每次簽核／處理都會更新＝輪到現在這一關的時間；沒有就用 created_at）；只算還在等人的單；未滿兩天回 0；代墊還沒到匯款日回 0（改顯示 remitDueText） */
export function waitDays(form, now) {
  const f = form || {};
  if (f.status !== 'signing' && f.status !== 'handling' && f.status !== 'exception') return 0;
  if (remitDueText(f)) return 0;
  const t = typeof f.updated_at === 'number' && f.updated_at > 0 ? f.updated_at : (typeof f.created_at === 'number' ? f.created_at : 0);
  if (!t) return 0;
  const n = Math.floor(((typeof now === 'number' ? now : Date.now()) - t) / DAY);
  return n >= 2 ? n : 0;
}

/** 送出時間：今天只寫「今天 09:20」，同年寫「12/20 17:05」，跨年才帶年 */
export function whenText(ms, fmt, now) {
  if (typeof ms !== 'number' || !isFinite(ms)) return '';
  const nowMs = typeof now === 'number' ? now : Date.now();
  const d = fmt.date(ms);
  const hm = fmt.datetime(ms).slice(11, 16);
  if (d === fmt.date(nowMs)) return `今天 ${hm}`;
  if (d.slice(0, 4) === fmt.date(nowMs).slice(0, 4)) return `${d.slice(5, 7)}/${d.slice(8, 10)} ${hm}`;
  return `${d.replace(/-/g, '/')} ${hm}`;
}

function noteOf(f, notes) {
  const n = f && f.reject_note;
  if (n && typeof n === 'object' && n.note) return { note: String(n.note), by: n.by ? String(n.by) : '' };
  if (typeof n === 'string' && n) return { note: n, by: '' };
  const x = notes && f ? notes.get(f.id) : null;
  return x && x.note ? x : null;
}
export function rejectNoteHtml(f, esc, notes) {
  if (!f || f.status !== 'rejected') return '';
  const n = noteOf(f, notes);
  if (!n) return '';
  const txt = `退回原因：${n.note}${n.by ? `（${n.by}）` : ''}`;
  return `<span class="apl-note" data-role="reject-note" title="${esc(txt)}">${esc(txt)}</span>`;
}

/** 一列（我的單／待我簽／待我辦；scope 'peek'＝只能看的「所有人待簽的單」，多單號、現在在誰那裡，未滿兩天也寫等多久）。opts: { now, reason（事由，沒有就空）, notes（Map）, sel } */
export function rowHtml(form, scope, esc, fmt, opts) {
  const f = form || {};
  const o = opts || {};
  const who = f.sender ? [f.sender.name, f.sender.unit_name].filter(Boolean).join('・') : '';
  const subj = f.subject && f.subject.name ? `　對象：${f.subject.name}` : '';
  const notes = f.type === 'travel' ? travelFlagCount(f) : 0;
  const days = waitDays(f, o.now);
  const due = remitDueText(f);
  const where = scope === 'mine' || scope === 'peek' ? whereText(f) : '';
  const since = scope === 'peek' && !days ? (f.updated_at || f.created_at || 0) : 0;
  const short = since ? Math.floor(((typeof o.now === 'number' ? o.now : Date.now()) - since) / DAY) : 0;
  const tags = [f.stuck ? '<span class="tag tag-danger" data-role="stuck-tag">卡關</span>' : '',
    notes ? `<span class="tag tag-warn" data-role="travel-notes-tag">有 ${notes} 項要注意</span>` : '',
    scope === 'mine' ? statusTag(f.status, esc) : (f.status === 'exception' ? statusTag(f.status, esc) : '')].filter(Boolean).join('');
  return `<div class="apl-r${o.sel ? ' is-sel' : ''}" role="button" tabindex="0" data-role="apv-card" data-id="${esc(f.id)}" data-key="f:${esc(f.id)}" data-status="${esc(f.status)}"${f.stuck ? ' data-stuck="1"' : ''}>
    <span class="apl-c-ty">${typeTag(f.type, esc)}</span>
    <span class="apl-c-main"><b class="apl-reason${o.reason ? '' : ' is-wait'}" data-role="apv-reason">${esc(o.reason || '讀取事由中…')}</b>
      <span class="apl-sub">${scope === 'peek' ? `${esc(f.id)}・` : ''}${esc(who)}${esc(subj)}</span>${f.cost_unit ? `<span class="apl-sub" data-role="cost-unit">${esc(costText(f.cost_unit, f.type))}</span>` : ''}
      ${where ? `<span class="apl-sub" data-role="apv-where">${esc(where)}</span>` : ''}
      ${rejectNoteHtml(f, esc, o.notes)}${tags ? `<span class="apl-tags">${tags}</span>` : ''}</span>
    <span class="apl-c-amt">${typeof f.amount === 'number' ? `NT$ ${esc(money(f.amount))}` : ''}</span>
    <span class="apl-c-time">${esc(whenText(f.created_at, fmt, o.now))}${days ? `<em class="apl-wait" data-role="apv-wait">已等 ${days} 天</em>` : ''}${due ? `<em class="apl-due" data-role="apv-due">${esc(due)}</em>` : ''}${since ? `<em class="apl-due" data-role="apv-wait-short">${short >= 1 ? `已等 ${short} 天` : '未滿 1 天'}</em>` : ''}</span>
  </div>`;
}

/** 全部單據「現在在誰那裡」：{html, tone}。簽核中＝卡在哪一關、承辦中＝哪個部門、結束的單用灰字或標籤 */
export function nowHtml(f, esc, days) {
  const st = f && f.status;
  const wait = days ? ` <span class="apl-wtag" data-role="apv-wait">等 ${days} 天</span>` : '';
  const dueText = remitDueText(f);
  const due = dueText ? ` <span class="apl-dtag" data-role="apv-due">${esc(dueText)}</span>` : '';
  if (st === 'signing') {
    const steps = (f.route && f.route.steps) || [];
    const s = steps[f.step];
    return `${esc(s ? stepWho(s) : '簽核中')}${wait}`;
  }
  if (st === 'handling') return `${esc(REMIT_TYPES.indexOf(f.type) !== -1 ? '財務部匯款' : `${DEPT_LABEL[f.handler_dept] || f.handler_dept || ''}承辦`)}${wait}${due}`;
  if (st === 'exception') return `<span class="tag tag-danger">找不到簽核人</span>${wait}`;
  if (st === 'rejected') return '<span class="tag tag-warn" data-role="apv-rej-tag">退回</span>';
  if (st === 'voided') return '<span class="apl-na">已作廢</span>';
  if (st === 'withdrawn') return '<span class="apl-na">已撤回</span>';
  return `<span class="apl-na">${esc((STATUS[st] || [st || ''])[0])}</span>`;
}

/** 全部單據表格的一列。opts: { now, reason, sel, menu（要不要 ⋯） } */
export function tableRowHtml(form, esc, fmt, opts) {
  const f = form || {};
  const o = opts || {};
  const who = f.sender ? f.sender.name || '' : '';
  const unit = f.sender && f.sender.unit_name ? f.sender.unit_name : '';
  const notes = f.type === 'travel' ? travelFlagCount(f) : 0;
  return `<tr class="apl-r apl-tr${o.sel ? ' is-sel' : ''}${f.status === 'voided' ? ' is-void' : ''}${f.status === 'done' ? ' is-done' : ''}" tabindex="0" data-role="apv-card" data-id="${esc(f.id)}" data-key="f:${esc(f.id)}" data-status="${esc(f.status)}"${f.stuck ? ' data-stuck="1"' : ''}>
    <td class="c-id">${esc(f.id)}</td>
    <td class="c-ty">${esc(TYPE_LABEL[f.type] || f.type || '')}</td>
    <td class="c-re"><b class="apl-reason${o.reason ? '' : ' is-wait'}" data-role="apv-reason">${esc(o.reason || '讀取事由中…')}</b>${notes ? ` <span class="tag tag-warn" data-role="travel-notes-tag">有 ${notes} 項要注意</span>` : ''}${rejectNoteHtml(f, esc, o.notes)}</td>
    <td class="c-se">${esc(who)}${unit ? `<span class="apl-sub apl-unit">${esc(unit)}</span>` : ''}${f.cost_unit ? `<span class="apl-sub apl-unit" data-role="cost-unit">${esc(costText(f.cost_unit, f.type))}</span>` : ''}</td>
    <td class="c-am">${typeof f.amount === 'number' ? `NT$ ${esc(money(f.amount))}` : ''}</td>
    <td class="c-no">${nowHtml(f, esc, waitDays(f, o.now))}${f.stuck ? ' <span class="tag tag-danger apl-stk" data-role="stuck-tag">卡關</span>' : ''}</td>
    <td class="c-mn">${o.menu ? '<button type="button" class="apl-dots" data-act="menu" aria-label="更多動作">⋯</button>' : ''}</td></tr>`;
}

// ── 右邊面板 ──
const PANEL_ACT_ORDER = { reject: 0, return: 0, void: 0, withdraw: 1, reassign: 1, resubmit: 2, approve: 3, sign: 3, done: 3 };
/** 面板底部固定的動作：危險的靠左（紅框）、次要的居中、主要的（藍）最右佔滿 */
export function footHtml(form, scope, esc) {
  const acts = visibleActions(form, scope).slice().sort((a, b) => (PANEL_ACT_ORDER[a.act] || 0) - (PANEL_ACT_ORDER[b.act] || 0));
  if (!acts.length) return '';
  return `<div class="apl-foot${scope === 'all' ? ' apl-foot-all' : ''}" data-role="apv-foot">${acts.map((a) => {
    const cls = a.variant === 'btn-danger' ? 'btn btn-secondary apl-b-danger' : a.variant === 'btn-primary' ? 'btn btn-primary apl-b-main' : 'btn btn-secondary';
    return `<button type="button" class="${cls}" data-act="${a.act}">${esc(a.label)}</button>`;
  }).join('')}</div>`;
}

const kv = (k, v) => `<div class="apl-kv"><dt>${k}</dt><dd>${v}</dd></div>`;

/**
 * 面板上的欄位（逐種類，對照改版前 bodyHtml 的每一列）。回 {rows:[[標籤, 已轉義的內容]], block}。
 * 金額、說明（事由）改放在面板標題，所以不再另列一列，除非兩邊不一致（不一致就兩邊都列，不吞資料）。
 * 差旅單的內容太多，整段沿用 travelBodyHtml（block）。
 */
export function bodyFields(form, esc) {
  const f = form || {};
  const b = f.body || {};
  const rows = [];
  let block = '';
  const reason = reasonText(f, b);
  const amtDiffers = (v) => !(typeof f.amount === 'number' && Number(v) === f.amount);
  const descRow = (label, v) => { if (String(v === undefined || v === null ? '' : v) !== reason) rows.push([label, esc(v)]); };
  if (f.type === 'purchase') {
    const items = Array.isArray(b.items) ? b.items : [];
    block = `<div class="apl-grp" data-role="apv-items"><div class="apl-gt">品項 ${items.length} 項</div>${items.map((it) => `<div class="apl-item"><span>${esc(it.name)}　${esc(it.qty)} ${esc(it.unit)}</span><b>單價 ${esc(money(it.price))}</b></div>`).join('')}<div class="apl-item apl-item-total"><span>合計</span><b>NT$ ${esc(money(f.amount))}</b></div></div>`;
    rows.push(['廠商', esc(b.vendor || '—')]);
    descRow('用途', b.purpose);
    rows.push(['需求日', esc(b.need_date)]);
  } else if (f.type === 'expense') {
    rows.push(['支出日', esc(b.spend_date)], ['類別', esc(CATEGORY[b.category] || b.category)]);
    if (amtDiffers(b.amount)) rows.push(['金額', `NT$ ${esc(money(b.amount))}`]);
    descRow('說明', b.desc);
    rows.push(['付款對象', b.payee === 'vendor' ? `廠商：${esc(b.vendor_name || '')}` : '還代墊的同仁（自己）']);
    if (b.purchase_id) rows.push(['對應請購單', esc(b.purchase_id)]);
  } else if (f.type === 'advance') {
    rows.push(['支出日', esc(b.spend_date)], ['類別', esc(catLabel('advance', b))]);
    if (amtDiffers(b.amount)) rows.push(['金額', `NT$ ${esc(money(b.amount))}`]);
    descRow('說明', b.desc);
    rows.push(['付款對象', '還代墊的同仁（送件人）']);
  } else if (f.type === 'unitpay') {
    if (b.spend_date) rows.push(['費用日期', esc(b.spend_date)]);   // 舊單沒有這項就不列（同「對應請購單」）
    rows.push(['希望付款日', esc(b.pay_date)], ['類別', esc(catLabel('unitpay', b))]);
    if (amtDiffers(b.amount)) rows.push(['金額', `NT$ ${esc(money(b.amount))}`]);
    rows.push(['廠商', esc(b.vendor_name || '')]);
    descRow('說明', b.desc);
  } else if (f.type === 'travel') {
    block = travelBodyHtml(f, esc);
  } else if (f.type === 'personnel') {
    const side = (o) => o ? [o.unit, o.title, o.pay !== undefined && o.pay !== null && o.pay !== '' ? `薪資 ${money(Number(o.pay))}` : ''].filter(Boolean).join('／') : '';
    rows.push(['種類', esc(KIND_LABEL[b.kind] || b.kind)], [b.kind === 'leave' ? '最後上班日' : '生效日', esc(b.effective)],
      ['原本', esc(side(b.from) || '—')], ['改成', esc(side(b.to) || '—')], ['原因', esc(b.reason)]);
  }
  return { rows, block };
}

/** 簽核進度（路線）：新規則的單每關顯示中文職稱與白話狀態，其餘照舊寫法；欄位與 detailHtml 的路線完全一致 */
export function stepsHtml(data, esc, own) {
  const form = (data && data.form) || {};
  const matrix = isMatrixRoute(form.route);
  const lis = ((form.route && form.route.steps) || []).map((s, i) => {
    const cur = i === form.step && form.status === 'signing';
    if (matrix) {
      const x = advStepLine(s, cur, false, { status: form.status, events: data.events });
      return `<li data-role="apv-step"${cur ? ' class="is-cur"' : ''}><i>${esc(x.mark)}</i><span>${esc(x.text)}${x.warn ? `<span class="field-hint">　${esc(x.warn)}</span>` : ''}</span></li>`;
    }
    const mark = s.status === 'done' ? '✓' : s.status === 'skipped' ? '跳過' : (cur ? '▶' : '○');
    const names = (s.candidates || []).map((c) => c.name).join('、');
    const up = unitpayNote(s, form.route, own === true, form.status === 'signing' || form.status === 'exception');   // 單位請款固定三關；其他路線是空字串
    return `<li data-role="apv-step"${cur ? ' class="is-cur"' : ''}><i>${esc(mark)}</i><span>${esc(stepLabel(s))}${up ? `（${up}）` : s.self ? '（送件人本人核准）' : names ? `（${esc(names)}）` : ''}</span></li>`;
  }).join('');
  return lis ? `<div class="apl-grp"><div class="apl-gt">簽核進度</div><ol class="apl-steps">${lis}</ol></div>` : '';
}

/** 面板的明細區（apvGet 回來後才有）：品項／種類專屬欄位、附件、簽核進度、處理紀錄；外層保留 data-role="detail-body" */
export function detailPanelHtml(data, esc, fmt, own) {
  const form = (data && data.form) || {};
  const files = Array.isArray(form.files) ? form.files : [];
  const imgs = files.map((x) => `<img class="apl-th" data-file="${esc(x.id)}" data-big="1" alt="${x.kind === 'sign' ? '簽名' : '照片'}">`).join('');
  const bf = bodyFields(form, esc);
  const events = Array.isArray(data && data.events) ? data.events : [];
  return `<div class="stack" data-role="detail-body">
    ${bf.rows.length ? `<dl class="apl-dl" data-role="apv-fields">${bf.rows.map(([k, v]) => kv(esc(k), v)).join('')}</dl>` : ''}
    ${bf.block}
    ${imgs ? `<div class="apl-grp"><div class="apl-gt">附件 ${files.length} 張</div><div class="apl-thumbs" data-role="thumbs">${imgs}</div></div>` : ''}
    ${stepsHtml(data, esc, own)}
    ${events.length ? `<div class="apl-grp"><div class="apl-gt">處理紀錄</div><ul class="apl-ev">${events.map((e) => `<li>${esc(fmt.datetime(e.at))}　${esc((e.actor && e.actor.name) || '')}　${esc(ACTION_LABEL[e.action] || e.action)}${e.note ? `：${esc(e.note)}` : ''}</li>`).join('')}</ul></div>` : ''}
  </div>`;
}

/** 面板外框：頁首（單號・種類、金額最大、事由）、送件資料、明細區（data＝null 時顯示讀取中）、底部動作。nav＝{i, n} 第幾張／共幾張 */
export function panelHtml(form, data, scope, esc, fmt, opts) {
  const f = form || (data && data.form) || {};   // 標題、動作都用列表上的那份（rev／step／can 與動作送出的一致）；明細欄位才用 apvGet 的 body
  const o = opts || {};
  const sender = f.sender ? [f.sender.name, f.sender.unit_name].filter(Boolean).join('・') : '';
  const reason = o.reason || reasonText(f, data && data.form && data.form.body) || '';
  const where = whereText(f);
  const cost = f.cost_unit || (data && data.form && data.form.cost_unit);
  const days = waitDays(f, o.now);
  const due = remitDueText(f);
  const evNote = (() => { const ev = ((data && data.events) || []).filter((e) => e && (e.action === 'reject' || e.action === 'handle') && e.note).pop(); return ev ? { note: ev.note, by: (ev.actor && ev.actor.name) || '' } : null; })();
  const rej = f.status === 'rejected' ? (noteOf(f, o.notes) || evNote) : null;
  const nav = o.nav && o.nav.n > 1 ? `<span class="apl-pnav" data-role="panel-nav">${o.nav.i} / ${o.nav.n}<button type="button" class="apl-nb" data-role="panel-prev" aria-label="上一張"${o.nav.i <= 1 ? ' disabled' : ''}>‹</button><button type="button" class="apl-nb" data-role="panel-next" aria-label="下一張"${o.nav.i >= o.nav.n ? ' disabled' : ''}>›</button></span>` : '';
  return `<div class="apl-ph"><button type="button" class="apl-back" data-role="panel-close" aria-label="關閉明細">‹ 返回</button>
      <button type="button" class="apl-x" data-role="panel-close" aria-label="關閉明細">✕</button>
      <div class="apl-pm"><span data-role="panel-id">${esc(f.id)}・${esc(TYPE_LABEL[f.type] || f.type || '')}</span>${nav}</div>
      ${typeof f.amount === 'number' ? `<div class="apl-big" data-role="panel-amount">${esc(money(f.amount))} 元</div>` : ''}
      <div class="apl-pn" data-role="panel-reason">${esc(reason || (f.type === 'personnel' ? '人事異動' : ''))}</div>
      <div class="apl-ptags">${statusTag(f.status, esc)}${f.stuck ? '<span class="tag tag-danger">卡關</span>' : ''}${days ? `<span class="apl-wait" data-role="apv-wait">已等 ${days} 天</span>` : ''}${due ? `<span class="apl-due" data-role="apv-due">${esc(due)}</span>` : ''}</div></div>
    <div class="apl-pscroll">
      ${rej ? `<p class="apl-note apl-note-box" data-role="reject-note">退回原因：${esc(rej.note)}${rej.by ? `（${esc(rej.by)}）` : ''}</p>` : ''}
      <dl class="apl-dl">${kv('送件人', esc(sender || '—'))}${cost ? `<div class="apl-kv" data-role="cost-unit"><dt>費用歸屬</dt><dd>${esc(f.type === 'unitpay' ? unitLabel(cost) : costText(cost))}</dd></div>` : ''}${f.subject && f.subject.name && f.type !== 'personnel' ? kv('對象', esc(f.subject.name)) : (f.type === 'personnel' && f.subject && f.subject.name ? kv('對象', esc(f.subject.name)) : '')}${f.created_at ? kv('送出', esc(fmt.datetime(f.created_at))) : ''}${where ? kv('現在', esc(where)) : ''}</dl>
      ${data ? detailPanelHtml(data, esc, fmt, scope === 'mine') : '<p class="text-muted apl-loading" data-role="detail-loading">讀取中…</p>'}
    </div>
    ${footHtml(f, scope, esc)}`;
}
