/**
 * modules/eng-shared/shell.js — 外殼：新店專案清單、專案頁的三種排法、某一段的頁的外框。
 * 每一段的內容在 sec-*.js；這裡只負責把它們排起來。排法由 st.lay 決定（a 分頁版／b 總覽版／c 一頁到底版）。
 */
'use strict';

import * as U from './ui.js';
import { PROJECTS } from './data.js';
import * as C from './calc.js';
import { visible, byId } from './sections.js';

export const css = ``;

const sentence = (o) => (o.tail ? `${U.esc(o.main)}，${o.bad ? U.bad(o.tail) : U.esc(o.tail)}` : U.esc(o.main));

// ---------- 新店專案（清單） ----------
export function listView(role, st) {
  const filter = st.list.filter || 'live';
  const live = PROJECTS.filter(C.isLive);
  const opened = PROJECTS.filter((p) => !C.isLive(p));
  const shown = filter === 'live' ? live : opened;
  let head;
  if (role === 'fin') {
    const over = live.filter((p) => C.changeStats(p).over > 0);
    head = U.headline(`${live.length} 家進行中${over.length ? `，${over.length} 家超出原預算` : ''}`, over.length ? U.esc(over.map((p) => p.store).join('、')) : '都在原預算內');
  } else {
    const late = live.filter((p) => p.late > 0);
    head = U.headline(`${live.length} 家進行中${late.length ? `，${late.length} 家會晚開幕` : ''}`,
      late.length ? late.map((p) => `${U.esc(p.store)}比原訂${U.bad(`晚 ${p.late} 天`)}`).join('、') : '都照原訂日期');
  }
  const rows = shown.map((p) => {
    const s = C.stationInfo(p);
    if (role === 'fin') {
      const b = C.budgetLine(p, U.money);
      return U.row({ title: p.store, right: U.money(C.changeStats(p).est), sub: `原預算 ${U.money(p.budget)} · 已請款 ${U.money(p.billed)}`, rightSub: b.kind === 'bad' ? U.tag(b.text.replace('原預算 ', ''), 'bad') : '', chevron: true, act: 'go', attrs: C.goAttr({ id: p.id }) });
    }
    return U.row({ title: p.store, right: `${C.d(p.open)} 開幕`, sub: s.next ? `${p.brand} · 下一站 ${s.next.name} ${C.d(s.next.plan)}` : `${p.brand} · ${C.d(p.open)} 已開幕`, rightSub: p.late > 0 && s.next ? U.tag(`晚 ${p.late} 天`, 'bad') : '', chevron: true, act: 'go', attrs: C.goAttr({ id: p.id }) });
  }).join('');
  return [
    head,
    U.seg([{ v: 'live', text: '進行中', n: live.length }, { v: 'opened', text: '已開幕', n: opened.length }], filter, 'list-filter'),
    shown.length ? U.card(rows) : U.empty('這裡沒有專案', filter === 'live' ? '按下面的「新增專案」開始' : ''),
    role === 'eng' ? U.btn('新增專案', 'new-project', { kind: 'secondary', block: true }) : ''
  ].join('');
}

// ---------- 專案頁 ----------
function projectHead(p, role) {
  const sub2 = [p.brand, p.kind, role === 'fin' ? '' : `負責 ${p.pm}`].filter(Boolean).join(' · ');
  return U.headline(p.store, sentence(C.openLine(p)), U.esc(sub2));
}
function todayBlock(p, role, secs) {
  const items = [];
  secs.forEach((s) => (s.today(p, role) || []).forEach((t) => items.push(t)));
  if (!items.length) return '';
  items.sort((a, b) => Number(!!b.bad) - Number(!!a.bad));
  return U.label('今天要處理') + U.card(items.map((t) => U.row({ title: t.title, sub: t.sub, bad: t.bad, chevron: true, act: 'go', attrs: C.goAttr(t.go) })).join(''));
}
function ownerBlock(p, role) {
  if (role !== 'eng' || !p.owner) return '';
  return U.label('加盟主') + U.card(U.row({ title: p.owner.name, sub: p.owner.phone, right: U.link('撥電話', 'tel', { href: `tel:${p.owner.phone.replace(/-/g, '')}` }) }));
}
function footerOf(sec, p, role, params) {
  const f = sec && sec.footer ? sec.footer(p, role, params) : null;
  return f ? U.footerBar(f.note, f.html) : '';
}
const readonly = (role) => (role === 'eng' ? '' : U.readonlyLine('只能查看，要改請找工程部'));

/** 總覽版（b） */
function overview(p, role, st, params, secs) {
  const entries = secs.map((s) => {
    const x = s.status(p, role) || {};
    return U.row({ title: s.name, sub: x.text || '', right: x.right || '', chevron: true, act: 'go', attrs: C.goAttr({ id: p.id, tab: s.id }) });
  }).join('');
  return [
    U.backRow('全部專案', C.goAttr({})),
    projectHead(p, role),
    todayBlock(p, role, secs),
    U.label('這家店的資料') + U.card(entries),
    ownerBlock(p, role),
    readonly(role),
    footerOf(byId('diary').can(role) ? byId('diary') : null, p, role, params)
  ].join('');
}
/** 分頁版（a） */
function tabsShell(p, role, st, params, secs, sec) {
  const items = secs.map((s) => ({ v: s.id, text: s.short || s.name, n: s.badge ? s.badge(p, role) : 0 }));
  return [
    U.backRow('全部專案', C.goAttr({})),
    projectHead(p, role),
    U.tabs(items, sec.id, 'proj-tab'),
    `<div class="eng-stack" data-pane="${sec.id}">${sec.page(p, role, st.sec[sec.id], params)}</div>`,
    readonly(role),
    footerOf(sec, p, role, params)
  ].join('');
}
/** 照舊版的排法（d，預設）：專案卡＋六格分頁＋那一段的內容，全部在同一頁 */
function classic(p, role, st, params, secs, sec) {
  const items = secs.map((s) => ({ v: s.id, text: s.short || s.name, n: s.badge ? s.badge(p, role) : 0 }));
  const opened = C.stationInfo(p).opened;
  const meta = [p.brand, p.kind, role === 'fin' ? '' : `負責 ${p.pm}`].filter(Boolean).map(U.esc).join('・');
  return [
    U.backRow('全部專案', C.goAttr({})),
    U.projCard({
      name: U.esc(p.store), meta, date: C.d(p.open), dateWord: opened ? '已開幕' : '開幕',
      tag: opened ? '' : p.late > 0 ? U.tag(`晚 ${p.late} 天`, 'bad') : U.okMark('照原訂'),
      owner: role === 'eng' && p.owner ? { name: U.esc(p.owner.name), phone: U.esc(p.owner.phone) } : null
    }),
    secs.length > 1 ? U.tray(items, sec.id, 'proj-tab') : '',
    `<div class="eng-stack" data-pane="${sec.id}">${sec.page(p, role, st.sec[sec.id], params)}</div>`,
    readonly(role),
    footerOf(sec, p, role, params)
  ].join('');
}
/** 一頁到底版（c） */
function longPage(p, role, st, params, secs) {
  const blocks = secs.map((s) => U.label(s.name, U.link('看全部', 'go', C.goAttr({ id: p.id, tab: s.id }))) + U.card(s.digest(p, role) || '')).join('');
  return [
    U.backRow('全部專案', C.goAttr({})),
    projectHead(p, role),
    todayBlock(p, role, secs),
    blocks,
    ownerBlock(p, role),
    readonly(role),
    footerOf(byId('diary').can(role) ? byId('diary') : null, p, role, params)
  ].join('');
}
/** 某一段的頁 */
function sectionPage(p, role, st, params, sec, only) {
  const crumb = sec.crumb ? sec.crumb(p, role, params) : null;      // 這一段的下一層（例如一張變更單）
  if (crumb) {
    return [
      U.backRow(crumb.backText || sec.name, C.goAttr(crumb.backGo || { id: p.id, tab: sec.id })),
      U.pageTitle(crumb.title),
      `<div class="eng-stack" data-pane="${sec.id}">${sec.page(p, role, st.sec[sec.id], params)}</div>`,
      readonly(role),
      footerOf(sec, p, role, params)
    ].join('');
  }
  return [
    only ? U.backRow('全部專案', C.goAttr({})) : U.backRow(p.store, C.goAttr({ id: p.id })),
    only ? projectHead(p, role) : '',
    U.pageTitle(sec.name),
    `<div class="eng-stack" data-pane="${sec.id}">${sec.page(p, role, st.sec[sec.id], params)}</div>`,
    readonly(role),
    footerOf(sec, p, role, params)
  ].join('');
}

/** 回 { html, sec }：sec＝畫面上是哪一段（沒有就 null） */
export function projectView(p, role, st, params) {
  const secs = visible(role);
  const want = byId(params.tab);
  const sec = want && want.can(role) ? want : null;
  if (st.lay === 'd') {
    const cur = sec || secs[0];
    return { html: classic(p, role, st, params, secs, cur), sec: cur };
  }
  if (secs.length === 1) return { html: sectionPage(p, role, st, params, secs[0], true), sec: secs[0] };
  if (st.lay === 'a') {
    const cur = sec || secs.find((s) => s.badge && s.badge(p, role) > 0) || secs[0];
    return { html: tabsShell(p, role, st, params, secs, cur), sec: cur };
  }
  if (sec) return { html: sectionPage(p, role, st, params, sec, false), sec };
  return { html: st.lay === 'c' ? longPage(p, role, st, params, secs) : overview(p, role, st, params, secs), sec: null };
}

export function on(act, el, env) {
  if (act === 'list-filter') { env.st.list.filter = el.getAttribute('data-v'); env.rerender(); return true; }
  if (act === 'proj-tab') { env.nav({ id: env.p.id, tab: el.getAttribute('data-v') }); return true; }
  if (act === 'new-project') { env.demo(); return true; }
  return false;
}
