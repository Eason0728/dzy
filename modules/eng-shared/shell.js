/**
 * modules/eng-shared/shell.js — 外殼：新店專案清單、專案頁（專案卡＋六格分頁＋那一段）、下一層頁的外框。
 * 每一段的內容在 sec-*.js；這裡只負責把它們排起來。資料由 index.js 先向 store 拿好再傳進來。
 */
'use strict';

import * as U from './ui.js';
import * as C from './calc.js';
import { visible, byId } from './sections.js';

export const css = `.eng-end{display:flex;justify-content:flex-end}.eng-topbar{display:flex;align-items:center;justify-content:space-between;gap:12px}.eng-topbar .eng-link{margin:0}`;

const money = U.money;

/** 這個身分在這個專案要看哪一段：網址指定的、看得到才算；否則第一段 */
export function pickSection(v, params) {
  const secs = visible(v);
  const want = byId(params && params.tab);
  return want && want.can(v) ? want : (secs[0] || null);
}

// ---------- 新店專案（清單） ----------
export function listView(v, st, projects) {
  const filter = st.list.filter || 'live';
  const live = projects.filter((p) => p.live);
  const opened = projects.filter((p) => !p.live);
  const shown = filter === 'live' ? live : opened;
  const finOnly = !v.progress;                  // 只有財務部：看預算，不看進度
  let head;
  if (finOnly) {
    const over = live.filter((p) => p.c.changes.over > 0);
    head = U.headline(`${live.length} 家進行中${over.length ? `，${over.length} 家超出原預算` : ''}`, over.length ? U.esc(over.map((p) => p.store).join('、')) : '都在原預算內');
  } else {
    const late = live.filter((p) => p.late > 0);
    head = U.headline(`${live.length} 家進行中${late.length ? `，${late.length} 家會晚開幕` : ''}`,
      late.length ? late.map((p) => `${U.esc(p.store)}比原訂${U.bad(`晚 ${p.late} 天`)}`).join('、') : '都照原訂日期');
  }
  const cols = finOnly
    ? [{ k: 'store', label: '店名' }, { k: 'budget', label: '原預算', align: 'right', w: '130px' }, { k: 'est', label: '預估總額', align: 'right', w: '130px' }, { k: 'billed', label: '已請款', align: 'right', w: '130px' }, { k: 'note', label: '', w: '140px' }]
    : [{ k: 'store', label: '店名' }, { k: 'brand', label: '品牌', w: '110px' }, { k: 'next', label: '下一站' }, { k: 'open', label: '開幕日', align: 'right', w: '110px' }, { k: 'note', label: '', w: '100px' }];
  const rows = shown.map((p) => {
    const go = { act: 'go', attrs: C.goAttr({ id: p.id }) };
    if (finOnly) {
      const b = C.budgetLine(p, money);
      const c = p.c.changes;
      return Object.assign({
        cells: { store: U.esc(p.store), budget: money(p.budget), est: money(c.est), billed: money(p.billed), note: b.kind === 'bad' ? U.tag(b.text.replace('原預算 ', ''), 'bad') : '' },
        title: U.esc(p.store), right: money(c.est), sub: `原預算 ${money(p.budget)} · 已請款 ${money(p.billed)}`, tag: b.kind === 'bad' ? U.tag(b.text.replace('原預算 ', ''), 'bad') : ''
      }, go);
    }
    const s = p.c.stations;
    const nextText = s.next ? `${U.esc(s.next.name)} ${C.d(s.next.plan)}` : '已開幕';
    const late = p.late > 0 && s.next ? U.tag(`晚 ${p.late} 天`, 'bad') : '';
    return Object.assign({
      cells: { store: U.esc(p.store), brand: U.esc(p.brand), next: nextText, open: C.d(p.open), note: late },
      title: U.esc(p.store), right: `${C.d(p.open)} 開幕`, sub: s.next ? `${U.esc(p.brand)} · 下一站 ${nextText}` : `${U.esc(p.brand)} · ${C.d(p.open)} 已開幕`, tag: late
    }, go);
  });
  return [
    head,
    U.seg([{ v: 'live', text: '進行中', n: live.length }, { v: 'opened', text: '已開幕', n: opened.length }], filter, 'list-filter'),
    shown.length ? U.table({ cols, rows }) : U.empty('這裡沒有專案', filter === 'live' ? (v.edit ? '按下面的「新增專案」開始' : '') : ''),
    v.edit ? `<div class="eng-end">${U.btn(`${U.icon.plus}<span>新增專案</span>`, 'new-project', { kind: 'secondary' })}</div>` : ''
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
export function projectView(p, v, st, params, data) {
  const secs = visible(v);
  const sec = pickSection(v, params);
  if (!sec) return { html: U.empty('這個身分看不到專案內容', ''), sec: null };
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
  const finOnly = !v.progress;
  const meta = [p.brand, p.kind, v.progress ? `負責 ${p.pm}` : ''].filter(Boolean).map(U.esc).join('・');
  return {
    html: [
      topBar(v, p),
      U.projCard({
        name: U.esc(p.store), meta,
        date: finOnly ? '' : C.d(p.open), dateWord: opened ? '已開幕' : '開幕',
        tag: finOnly ? '' : opened ? '' : p.late > 0 ? U.tag(`晚 ${p.late} 天`, 'bad') : U.okMark('照原訂'),
        owner: v.owner && p.owner ? { name: U.esc(p.owner.name), phone: U.esc(p.owner.phone) } : null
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
