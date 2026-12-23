/**
 * 用量：本月題數、答得出來比例、👎 比例（aihUsage，由問答紀錄統計）＋本月花費／上限（svc op usage，正本是 Mac mini 的費用帳本）。
 * 金額讀不到（Mac mini 還沒更新、帳本不可用）不影響其他數字，只顯示「—」。
 * 每日題數下面是「問答紀錄」（aihLogList，2026-11-05）：所選月份每一題，新的在前，一次 50 筆、按「再顯示更多」往下接。
 * 問題與回答一律當純文字（h() 建文字節點）；問題在寫進紀錄前已遮掉手機、身分證、email、DZY 編號與在職同仁姓名。
 * 2026-12-23 改外觀（只改畫面）：四格一排（題數、答得出來、👎、花費）＋每日題數長條＋問答紀錄一題一列，點一列展開看完整的問與答。
 * 四格與長條只用 aihUsage／svc usage 已回的資料：「沒答出來幾題」「👎 幾題」由 題數×比例 四捨五入算出（比例本來就是題數的商，算得準）；
 * 沒有問題的日子（by_day 不回）補成 0 的細條；原型的「比上月」「NT$」沒有資料可算，不顯示。
 */
'use strict';

import { h, clear, errText, pct, loadPages, pageLabel, taipeiDay } from '../lib.js';
import { getClient } from '../../../platform/helper/client.js';

const usd = (n) => (typeof n === 'number' && isFinite(n) ? 'US$ ' + n.toFixed(2) : '—');
const KIND_ZH = { answered: '答得出來', unknown: '沒答出來' };
const LOG_PAGE = 50;
const ANSWER_SHORT = 80;

/** ISO → 台北「MM-DD HH:mm」；解析不了就原樣 */
function taipeiTime(ts) {
  const ms = Date.parse(ts);
  if (isNaN(ms)) return String(ts || '');
  const d = new Date(ms + 8 * 3600 * 1000);
  const p = (n) => (n < 10 ? '0' : '') + n;
  return p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}

function months() {
  const out = [];
  const t = new Date(Date.now() + 8 * 3600 * 1000);
  let y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
  for (let i = 0; i < 6; i++) {
    out.push(y + '-' + (m < 10 ? '0' : '') + m);
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return out;
}

const monthLabel = (ym) => ym.slice(0, 4) + ' 年 ' + Number(ym.slice(5, 7)) + ' 月';
const md = (ymd) => Number(ymd.slice(5, 7)) + '/' + Number(ymd.slice(8, 10));
const countOf = (n, ratio) => (typeof n === 'number' && typeof ratio === 'number' && isFinite(ratio) ? Math.round(n * ratio) : null);

/** by_day（只列有問題的日子）→ 這個月每一天一格：沒人問的日子補 0；當月只補到今天 */
export function fillDays(days, month) {
  const ym = days.length ? String(days[0].day).slice(0, 7) : month;
  const byDay = {};
  days.forEach((x) => { byDay[String(x.day)] = x; });
  const [y, m] = ym.split('-').map(Number);
  const todayStr = taipeiDay();
  let last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (todayStr.slice(0, 7) === ym) last = Math.min(last, Number(todayStr.slice(8, 10)));
  days.forEach((x) => { if (String(x.day).slice(0, 7) === ym) last = Math.max(last, Number(String(x.day).slice(8, 10))); });
  const out = [];
  for (let d = 1; d <= last; d++) {
    const key = ym + '-' + (d < 10 ? '0' : '') + d;
    out.push({ day: key, count: byDay[key] ? (byDay[key].count || 0) : 0, real: !!byDay[key] });
  }
  return out;
}

export function mountUsage(el, ctx, shared) {
  let alive = true;
  const client = (shared && shared.client) || getClient();
  const ms = months();
  let month = ms[0];
  let gen = 0;   // 每次 load() 加一；只有最新那次的回應能畫（A→B→A 時第一個 A 晚回來也不畫）
  const sel = h('select', { class: 'aim-sel', 'data-role': 'usage-month', 'aria-label': '月份' }, ms.map((m) => h('option', { value: m }, monthLabel(m))));
  const body = h('div', { 'data-role': 'usage-body' });
  el.appendChild(h('div', { class: 'aim-bar' }, [sel]));
  el.appendChild(body);
  sel.addEventListener('change', () => { month = sel.value; load(); });

  function stat(label, value, sub) {
    return h('div', { class: 'aim-stat' }, [h('span', { class: 'aim-note' }, label), h('b', { 'data-role': 'stat-' + label }, value), sub === undefined || sub === null ? h('small') : (typeof sub === 'string' ? h('small', null, sub) : sub)]);
  }

  async function load() {
    const forMonth = month;
    const my = ++gen;
    clear(body);
    body.appendChild(h('p', { class: 'aim-load' }, '載入中…'));
    const [u, money] = await Promise.all([ctx.api.call('platform', 'aihUsage', { month }), client.usage()]);
    if (!alive || my !== gen) return;   // 換月份時舊請求晚回來：不畫
    clear(body);
    if (!u || !u.ok) {
      body.appendChild(u && u.error === 'not_inited' && shared && shared.notInited ? shared.notInited(true)
        : h('div', { class: 'card' }, [h('p', null, u && u.error === 'not_inited' ? '小幫手還沒初始化。請系統管理者按上方的「初始化小幫手」。' : errText(u))]));
      return;
    }
    const d = u.data || {};
    const cur = money.ok && money.data && money.data.month === month;
    const spent = cur ? money.data.usd : null;
    const cap = cur ? money.data.cap_usd : null;
    const ratio = (typeof spent === 'number' && typeof cap === 'number' && cap > 0) ? Math.min(1, spent / cap) : null;
    const noAns = typeof d.count === 'number' && countOf(d.count, d.answered_ratio) !== null ? d.count - countOf(d.count, d.answered_ratio) : null;
    const downN = countOf(d.count, d.down_ratio);
    body.appendChild(h('div', { class: 'aim-grid' }, [
      stat('題數', String(d.count === undefined ? '—' : d.count)),
      stat('答得出來', pct(d.answered_ratio), noAns === null ? null : noAns + ' 題沒答出來'),
      stat('👎 比例', pct(d.down_ratio), downN === null ? null : downN + ' 題'),
      stat('花費', usd(spent), h('div', null, [h('small', null, typeof cap === 'number' ? '上限 ' + usd(cap) : ''),
        ratio === null ? null : h('div', { class: 'aim-bar10', 'data-role': 'usage-bar' }, [h('i', { style: 'width:' + Math.round(ratio * 100) + '%' })])]))
    ]));
    if (!money.ok) body.appendChild(h('p', { class: 'aim-note', 'data-role': 'usage-money-err' }, '花費暫時讀不到：' + money.error));
    else if (!cur) body.appendChild(h('p', { class: 'aim-note' }, '花費只看得到本月。'));
    const days = Array.isArray(d.by_day) ? d.by_day : [];
    const max = days.reduce((a, x) => Math.max(a, x.count || 0), 0) || 1;
    const card = h('div', { class: 'aim-card aim-pad' }, [h('div', { class: 'card-title' }, '每日題數')]);
    if (!days.length) card.appendChild(h('p', { class: 'aim-note' }, '這個月還沒有人問。'));
    else {
      const filled = fillDays(days, forMonth);
      const bars = h('div', { class: 'aim-chart', 'data-role': 'usage-chart' });
      filled.forEach((x, i) => {
        const last = i === filled.length - 1;
        const label = x.day + '　' + x.count + ' 題';
        bars.appendChild(h('div', { class: 'aim-day' + (last ? ' is-last' : '') + (x.real ? '' : ' is-zero'), 'data-role': x.real ? 'usage-day' : 'usage-day0', title: label }, [
          h('span', { class: 'aim-sr' }, label), h('i', { style: 'height:' + (x.real ? Math.max(2, Math.round(x.count / max * 100)) : 0) + '%' })
        ]));
      });
      card.appendChild(bars);
      const lastDay = filled[filled.length - 1];
      card.appendChild(h('div', { class: 'aim-axis' }, [h('span', null, md(filled[0].day)),
        h('span', { 'data-role': 'usage-last' }, (lastDay.day === taipeiDay() ? '今天' : md(lastDay.day)) + ' ' + lastDay.count + ' 題')]));
    }
    body.appendChild(card);
    body.appendChild(logCard(forMonth, my));
  }

  /** 問答紀錄：先畫卡片，再讀第一頁；「再顯示更多」帶上一頁回的 next */
  function logCard(forMonth, my) {
    const box = h('div', { class: 'aim-card', 'data-role': 'log-card' }, [h('div', { class: 'card-title aim-pad' }, '問答紀錄')]);
    const note = h('p', { class: 'aim-note aim-pad', 'data-role': 'log-count' }, '載入中…');
    const list = h('div', { 'data-role': 'log-list' });
    const more = h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'log-more', hidden: true }, '再顯示更多');
    const err = h('p', { class: 'field-hint aim-pad', 'data-role': 'log-err' });
    box.appendChild(note); box.appendChild(list); box.appendChild(h('div', { class: 'aim-act' }, [more])); box.appendChild(err);
    let next = '';
    let shown = 0;

    async function page() {
      more.disabled = true;
      err.textContent = '';
      const payload = { month: forMonth, limit: LOG_PAGE };
      if (next) payload.before = next;
      const [r, pages] = await Promise.all([ctx.api.call('platform', 'aihLogList', payload), loadPages()]);
      if (!alive || my !== gen) return;
      more.disabled = false;
      if (!r || !r.ok) {
        if (!shown) note.textContent = '';
        err.textContent = '問答紀錄讀不到：' + errText(r);
        more.textContent = shown ? '再顯示更多' : '重新讀取';
        more.hidden = false;
        return;
      }
      const d = r.data || {};
      const items = Array.isArray(d.items) ? d.items : [];
      const hidden = d.names_ok === false;
      if (hidden) err.textContent = '同仁名單暫時讀不到，這頁的問題與回答先不顯示（避免露出姓名），請稍後重新整理。';
      items.forEach((it) => list.appendChild(row(it, pages, hidden)));
      shown += items.length;
      more.textContent = '再顯示更多';
      next = typeof d.next === 'string' ? d.next : '';
      note.textContent = d.total ? '共 ' + Math.max(d.total, shown) + ' 題，顯示 ' + shown + ' 題（新的在前）' : (shown ? '顯示 ' + shown + ' 題（新的在前）' : '這個月沒有問答紀錄。');
      more.hidden = !next;
    }
    more.addEventListener('click', page);
    page();
    return box;
  }

  /** 一題一列：時間、問題（附提問者與頁面）、結果；點一列展開看完整的問與答 */
  function row(it, pages, hidden) {
    const down = it.feedback === 'down';
    const ans = String(it.answer || '');
    const long = ans.length > ANSWER_SHORT;
    const shortText = long ? ans.slice(0, ANSWER_SHORT) + '…' : ans;
    const box = h('div', { class: 'aim-lrow' + (ans ? '' : ' no-open'), 'data-role': 'log-item', 'data-id': it.id });
    const head = h('div', { class: 'aim-lhead', role: ans ? 'button' : null, tabindex: ans ? '0' : null, title: ans ? '點一下看完整對話' : null }, [
      h('span', { class: 'aim-ltime', 'data-role': 'log-time' }, taipeiTime(it.ts)),
      h('div', { class: 'aim-lmain' }, [
        h('div', { class: 'aim-q aim-lq', 'data-role': 'log-q' }, it.q || (hidden ? '（暫時不顯示）' : '（沒有問題內容）')),
        h('div', { class: 'aim-meta' }, [
          it.asker ? h('span', { class: 'aim-mp', 'data-role': 'log-asker' }, it.asker) : null,
          h('span', { class: 'aim-mp', 'data-role': 'log-page' }, pageLabel(pages, it.m, it.v))
        ])
      ]),
      h('div', { class: 'aim-lres' }, [
        h('span', { class: 'aim-chip' + (it.kind === 'answered' ? '' : ' is-paused'), 'data-role': 'log-kind' }, KIND_ZH[it.kind] || it.kind || '—'),
        down ? h('span', { class: 'aim-chip is-paused', 'data-role': 'log-down', title: '同仁按了 👎' }, '👎') : null,
        it.feedback === 'up' ? h('span', { class: 'aim-chip', 'data-role': 'log-up', title: '同仁按了 👍' }, '👍') : null
      ])
    ]);
    box.appendChild(head);
    if (ans) {
      const a = h('div', { class: 'aim-a aim-note', 'data-role': 'log-a' }, shortText);
      const lans = h('div', { class: 'aim-lans' }, [a]);
      let open = false;
      let tg = null;
      const toggle = () => {
        open = !open;
        a.textContent = open ? ans : shortText;
        if (tg) tg.textContent = open ? '收起' : '看全文';
        if (box.classList) box.classList.toggle('is-open', open);
        head.setAttribute('aria-expanded', open ? 'true' : 'false');
      };
      if (long) {
        tg = h('button', { type: 'button', class: 'btn btn-secondary aim-more-btn', 'data-act': 'log-toggle' }, '看全文');
        tg.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); toggle(); });
        lans.appendChild(tg);
      }
      head.addEventListener('click', toggle);
      head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
      box.appendChild(lans);
    }
    return box;
  }

  load();
  return () => { alive = false; };
}
