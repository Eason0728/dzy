/**
 * modules/eng-shared/shell.js — 外殼：新店專案清單、專案頁（專案卡＋六格分頁＋那一段）、下一層頁的外框。
 * 每一段的內容在 sec-*.js；這裡只負責把它們排起來。資料由 index.js 先向 store 拿好再傳進來。
 */
'use strict';

import * as U from './ui.js';
import * as C from './calc.js';
import { visible, byId } from './sections.js';

export const css = `.eng-end{display:flex;justify-content:flex-end}.eng-topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px}.eng-topbar .eng-back,.eng-topbar .eng-link{align-self:center;margin-top:0;margin-bottom:0;min-height:44px;line-height:1.3}`;


/** 這個身分在這個專案要看哪一段：網址指定的、看得到才算；否則第一段 */
export function pickSection(v, params, p) {
  const secs = visible(v, p);
  const want = byId(params && params.tab);
  return want && want.can(v, p) ? want : (secs[0] || null);
}

// ---------- 新店專案（清單） ----------
/** 清單頁上方的金額灰字（L-05 等簽回、L-09 已請款合計）：只有後端這次的 kpis 真的回了那一欄才畫；沒回的身分（營運部）整行不出現 */
function moneyLines(v, k) {
  const out = [];
  if (k.waitN != null) out.push(k.waitN ? `等簽回的變更單 ${k.waitN} 張 ${U.signed(k.waitAmt)}（加盟主還沒簽好報價單，簽回後才算進預估總額）` : '沒有等簽回的變更單');
  if (!v.edit && k.billedTotal != null) out.push(`已請款合計 ${U.money(k.billedTotal)}（進行中的專案）`);
  return out;
}
/** 清單每列的待辦一句（L-14）：讀後端這一列的 todoSum；沒有這個鍵（財務部）就不畫 */
function todoLine(p) {
  const t = p.todoSum;
  if (!t || p.opened) return '';
  const tail = [t.overdueN ? U.bad(`逾期 ${t.overdueN}`) : '', t.soonN ? `7 天內 ${t.soonN}` : ''].filter(Boolean);
  return `待辦完成 ${t.doneN}/${t.total}${tail.length ? ' · ' + tail.join(' · ') : t.doneN === t.total ? ' · 都完成了' : ' · 沒有快到期的'}`;
}
/** lists＝store.listProjects() 的結果 { live, done, kpis }。欄位有什麼畫什麼（後端依身分給）；沒有專案就是空狀態 */
export function listView(v, st, lists) {
  const filter = st.list.filter || 'live';
  const live = lists.live;
  const opened = lists.done;
  const shown = filter === 'live' ? live : opened;
  const moneyOnly = !(v.edit || v.ops);          // 只有財務部：看預算，不看進度（後端也只給預算的鍵）
  const k = lists.kpis || {};
  let head;
  if (moneyOnly) {
    const over = live.filter((p) => p.sum && p.sum.over > 0);
    head = U.headline(`${live.length} 家進行中${k.overBudgetN ? `，${k.overBudgetN} 家超出原預算` : ''}`, [over.length ? U.esc(over.map((p) => p.store).join('、')) : '都在原預算內'].concat(moneyLines(v, k)));
  } else {
    const late = Array.isArray(k.late) ? k.late : live.filter((p) => p.late > 0).map((p) => ({ id: p.id, store: p.store, late: p.late }));
    head = U.headline(`${live.length} 家進行中${late.length ? `，${late.length} 家會晚開幕` : ''}`,
      [late.length ? late.map((p) => `${U.esc(p.store)}比原訂${U.bad(`晚 ${p.late} 天`)}`).join('、') : '都照原訂日期'].concat(moneyLines(v, k)));
  }
  const cols = moneyOnly
    ? [{ k: 'store', label: '店名' }, { k: 'budget', label: '原預算', align: 'right', w: '130px' }, { k: 'est', label: '預估總額', align: 'right', w: '130px' }, { k: 'billed', label: '已請款', align: 'right', w: '130px' }, { k: 'note', label: '', w: '140px' }]
    : [{ k: 'store', label: '店名' }, { k: 'brand', label: '品牌', w: '110px' }, { k: 'next', label: '下一站' }, { k: 'todo', label: '待辦', w: '240px' }, { k: 'open', label: '開幕日', align: 'right', w: '110px' }, { k: 'note', label: '', w: '100px' }];
  const rows = shown.map((p) => {
    const go = { act: 'go', attrs: C.goAttr({ id: p.id }) };
    if (moneyOnly) {
      const b = C.budgetLine(p);
      const tag = b.kind === 'bad' ? U.tag(b.text.replace('原預算 ', ''), 'bad') : '';
      return Object.assign({
        cells: { store: U.esc(p.store), budget: U.money(p.budget), est: U.money(p.sum.est), billed: U.money(p.billed), note: tag },
        title: U.esc(p.store), right: U.money(p.sum.est), sub: `原預算 ${U.money(p.budget)} · 已請款 ${U.money(p.billed)}`, tag
      }, go);
    }
    const pr = p.progress || {};
    const nextText = pr.nextName ? `${U.esc(pr.nextName)} ${C.d(pr.nextPlan)}` : '已開幕';
    const late = p.late > 0 && pr.nextName ? U.tag(`晚 ${p.late} 天`, 'bad') : '';
    return Object.assign({
      cells: { store: U.esc(p.store), brand: U.esc(p.brand), next: nextText, todo: todoLine(p), open: C.d(p.open), note: late },
      title: U.esc(p.store), right: `${C.d(p.open)} ${p.opened ? '已開幕' : '開幕'}`, sub: pr.nextName ? `${U.esc(p.brand)} · 下一站 ${nextText}` : `${U.esc(p.brand)} · ${C.d(p.open)} 已開幕`, tag: late, below: todoLine(p) ? `<span class="eng-row-todo">${todoLine(p)}</span>` : ''
    }, go);
  });
  const none = !live.length && !opened.length;
  return [
    none ? '' : head,
    none ? '' : U.seg([{ v: 'live', text: '進行中', n: live.length }, { v: 'opened', text: '已開幕', n: opened.length }], filter, 'list-filter'),
    none ? U.empty('還沒有新店專案', v.edit ? '按下面的「新增專案」開始，檢核表會自動帶進來' : '工程部建好專案之後，這裡就看得到')
      : shown.length ? U.table({ cols, rows }) : U.empty('這裡沒有專案', filter === 'live' ? (v.edit ? '按下面的「新增專案」開始' : '') : ''),
    v.edit ? `<div class="eng-end">${U.btn(`${U.icon.plus}<span>新增專案</span>`, 'new-project', { kind: 'secondary' })}</div>` : readonly(v)
  ].join('');
}

// ---------- 專案頁 ----------
const readonly = (v) => (v.edit ? '' : U.readonlyLine('只能查看，要改請找工程部'));
const footerOf = (sec, p, v, params) => {
  const f = sec && sec.footer ? sec.footer(p, v, params) : null;
  return f ? U.footerBar(f.note, f.html) : '';
};
const topBar = (v, p) => `<div class="eng-topbar">${U.backRow('全部專案', C.goAttr({}))}${v.edit ? U.link('改基本資料', 'proj-edit', { 'data-id': p.id }) : ''}</div>`;

/** 專案卡＋六格分頁＋那一段的內容，全部在同一頁。data＝那一段的 load() 結果 */
export function projectView(p, v0, st, params, data) {
  // 這個專案能不能改，看後端這次回的 can.edit；畫面只依它放按鈕
  const v = Object.assign({}, v0, { edit: !!(p.can && p.can.edit) });
  const secs = visible(v, p);
  const sec = pickSection(v, params, p);
  if (!sec) return { html: U.backRow('全部專案', C.goAttr({})) + U.empty('這個專案沒有可以看的內容', ''), sec: null };
  const sub = sec.sub ? sec.sub(p, v, params, data) : null;
  if (sub) {
    const c = sub.crumb;
    return {
      html: [U.backRow(c.backText || sec.name, C.goAttr(c.backGo || { id: p.id, tab: sec.id })), U.pageTitle(c.title), `<div class="eng-stack" data-pane="${sec.id}">${sub.html}</div>`, readonly(v)].join(''),
      sec
    };
  }
  const items = secs.map((s) => ({ v: s.id, text: s.short || s.name, n: s.badge ? s.badge(p, v) : 0 }));
  const opened = p.live === false;
  const meta = [p.brand, p.kind, p.pm ? `負責 ${p.pm}` : ''].filter(Boolean).map(U.esc).join('・');
  return {
    html: [
      topBar(v, p),
      U.projCard({
        name: U.esc(p.store), meta,
        date: p.open ? C.d(p.open) : '', dateWord: opened ? '已開幕' : '開幕',
        tag: !p.open || opened ? '' : p.late > 0 ? U.tag(`晚 ${p.late} 天`, 'bad') : p.late < 0 ? U.tag(`早 ${-p.late} 天`, 'ok') : U.okMark('照原訂'),
        owner: p.owner ? { name: U.esc(p.owner.name), phone: U.esc(p.owner.phone) } : null
      }),
      secs.length > 1 ? U.tray(items, sec.id, 'proj-tab') : U.pageTitle(sec.name),
      `<div class="eng-stack" data-pane="${sec.id}">${sec.page(p, v, st.sec[sec.id], params, data)}</div>`,
      readonly(v),
      footerOf(sec, p, v, params)
    ].join(''),
    sec
  };
}

export async function on(act, el, env) {
  if (act === 'list-filter') { env.st.list.filter = el.getAttribute('data-v'); env.rerender(); return true; }
  if (act === 'proj-tab') { env.nav({ id: env.p.id, tab: el.getAttribute('data-v') }); return true; }
  if (act === 'new-project') { env.nav({ form: 'proj-new' }); return true; }
  if (act === 'proj-edit') { env.nav({ id: el.getAttribute('data-id'), form: 'proj-edit' }); return true; }
  return false;
}
