/**
 * modules/perms/views/audit.js — 權限異動分頁（admin；spec §13.1）
 * 清單：時間、誰改、原因類型、誰多了／少了什麼；對照表改動那列可展開受影響的人。
 * 「全部標為已看過」與逐列「已看過」。
 * 2026-12-22 改外觀（只改畫面）：一筆一列（時間、誰改的、改了什麼）；「看是哪些人」點開才展開；「已看過」放在該列右邊。
 */
'use strict';

import { errorText, auditRowView, featureName, noPermText, PU_CSS, puTrack } from '../lib.js';

export function mountAudit(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let data = null;
  const open = {};
  const stopTrack = puTrack(el);
  const styled = (inner) => `<style>${PU_CSS}</style>${inner}`;
  const msgCard = (text, title) => styled(`<div class="pu-root"><div class="pu-card pu-msg">${title ? `<b>${esc(title)}</b>` : ''}${esc(text)}</div></div>`);

  el.innerHTML = styled('<div class="pu-root"><div class="pu-card pu-msg"><span class="text-muted">讀取中…</span></div></div>');

  async function load() {
    const r = await ctx.api.call('perms', 'permAuditList', {});
    if (!alive) return;
    if (!r.ok) { const np = noPermText(r, 'audit'); el.innerHTML = msgCard(np || r.error || '讀不到權限異動', np ? '沒有權限' : ''); return; }
    data = r.data || {};
    draw();
  }

  const permsText = (arr) => arr.map(esc).join('、');

  function peopleHtml(detail) {
    const people = (detail && detail.people) || [];
    if (!people.length) return '<p class="text-muted">沒有明細。</p>';
    const rows = people.map((p) => {
      const add = (p.added || []).map(featureName);
      const rem = (p.removed || []).map(featureName);
      return `<li>${esc(p.name || '')} ${esc(p.emp_no)}：${add.length ? `多了 ${permsText(add)}` : ''}${add.length && rem.length ? '；' : ''}${rem.length ? `少了 ${permsText(rem)}` : ''}</li>`;
    }).join('');
    const more = detail.affected > people.length ? `<li class="text-muted">…還有 ${detail.affected - people.length} 位沒列出</li>` : '';
    return `<ul class="pu-au-p" data-role="people">${rows}${more}</ul>`;
  }

  function rowHtml(it) {
    const v = auditRowView(it);
    let body;
    let people = '';
    if (v.isMap) {
      body = `<div>${esc(v.summary || '對照表有改動')}</div>
        <div><button type="button" class="pu-link" data-act="toggle" data-row="${it.row}" aria-expanded="${open[it.row] ? 'true' : 'false'}">${open[it.row] ? '收起' : '看是哪些人'}</button></div>`;
      if (open[it.row]) people = peopleHtml(v.detail);
    } else {
      const parts = [];
      if (v.added.length) parts.push(`<span class="pu-tag is-ok">多了</span> ${permsText(v.added)}`);
      if (v.removed.length) parts.push(`<span class="pu-tag is-bad">少了</span> ${permsText(v.removed)}`);
      body = `<div>${esc(v.who)}　${parts.join('　')}</div>`;
    }
    return `<div class="pu-au-r${it.seen ? ' is-dim' : ''}" data-role="audit-item" data-row="${it.row}" data-seen="${it.seen ? '1' : '0'}">
      <div class="pu-au-t">${esc(String(it.at || ''))}</div>
      <div class="pu-au-b">${body}<div class="pu-au-w">誰改的：${esc(it.by_name || it.by)}　原因：${esc(v.causeText)}</div></div>
      <div class="pu-au-x">${it.seen ? '<span class="pu-tag">已看過</span>' : `<span class="pu-tag is-warn">未看</span><button type="button" class="btn btn-secondary" data-act="seen" data-row="${it.row}">已看過</button>`}</div>
      ${people}
    </div>`;
  }

  function draw() {
    if (data.inited === false) {
      el.innerHTML = msgCard('請先到「對照表」分頁按「初始化」。', '權限設定還沒初始化');
      return;
    }
    const items = data.items || [];
    el.innerHTML = styled(`<div class="pu-root" data-role="audit-root">
      <div class="pu-tb">
        <div><b data-role="audit-title">權限異動（未看 ${data.unseen || 0} 筆）</b>
          <p class="pu-note">同仁的權限因為換職稱、改對照表、個別例外而改變時，會記在這裡。</p></div>
        <span class="pu-sp"></span>
        <button type="button" class="btn btn-primary pu-btn" data-act="seen-all"${data.unseen ? '' : ' disabled'}>全部標為已看過</button>
      </div>
      <div class="pu-card">${items.length ? items.map(rowHtml).join('') : '<p class="pu-empty" data-role="audit-empty">目前沒有權限異動。</p>'}</div>
    </div>`);
  }

  async function mark(payload) {
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('perms', 'permAuditSeen', payload); } finally { ctx.ui.loading(false); }
    if (!alive || r.dryrun) return;
    if (!r.ok) { ctx.ui.toast(errorText(r), 'danger'); return; }
    ctx.ui.toast('已標為已看過', 'ok');
    await load();
  }

  const onClick = (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (!btn || !el.contains(btn) || btn.disabled) return;
    const act = btn.getAttribute('data-act');
    if (act === 'seen-all') mark({ all: true });
    else if (act === 'seen') mark({ rows: [Number(btn.getAttribute('data-row'))] });
    else if (act === 'toggle') { const n = btn.getAttribute('data-row'); open[n] = !open[n]; draw(); }
  };
  el.addEventListener('click', onClick);
  load();
  return () => { alive = false; stopTrack(); el.removeEventListener('click', onClick); };
}
