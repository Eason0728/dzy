/**
 * 題目設定：選品牌 → 四張表（服務／環境／菜色／經營評鑑）各自的分類與題目，可新增、改字、刪除、上下移、存檔。
 * Eason 2026-10-27：小辛辣用預設題目；墨竹亭（與一悟）先空白、開放自行新增。
 * 誰能改：platform.insp-bank（營運部全部品牌、品牌總監只有自己品牌；後端 inspBankSave 判）。
 * 存檔後新開的巡檢用新題目；已送出的巡檢存的是當時的題目，不受影響。
 *
 * 2026-12-22 改外觀（只改畫面；存檔送出的 action 與 payload、各項檢查、確認步驟都沒動）：
 *   左邊 300px：四張表各幾題＋目前這張表的分類權重（合計即時顯示，不是 100% 標紅並說明不能存）；
 *   右邊依分類分段、一題一行（順序、題目、給分方式、「⋯」），平常只是文字，點一題才變成可以改的格子；
 *   上移／下移／刪除（題目）與分類上移／下移／刪除收進「⋯」；「有改動還沒存／放棄改動／存檔」在上方工具列（手機固定在底部）。
 *   手機：四張表一排標籤切換，一題一行，點進去就地編輯。
 */
'use strict';

import { defaultForms } from '../questions.js';
import { BONUS_CAP } from '../scoring.js';
import { errText, menuHtml, trackMenus, trackBottomNav } from '../lib.js';

/** 一張表全部加分題可拿的總分（打勾加分 points、自由填寫 points×max） */
export function bonusPossible(f) {
  return f.categories.filter((c) => c.role === 'bonus').reduce((s, c) => s + c.items.reduce((t, it) => t + (it.type === 'bonus_free' ? (Number(it.points) || 0) * (Number(it.max) || 0) : (Number(it.points) || 0)), 0), 0);
}
const ROLE_NAME = { scored: '評分題', bonus: '加分項', penalty: '加重扣分' };
const TYPE_BY_ROLE = {
  scored: [['score', '0～5 分'], ['critical', '重大缺失（正常 5／發生 0）'], ['binary', '只有 0 或 5']],
  bonus: [['bonus', '打勾加分'], ['bonus_free', '自由填寫加分']],
  penalty: [['penalty', '勾選扣總分']]
};
const TYPE_NAME = { score: '0～5 分', critical: '重大缺失', binary: '只有 0 或 5', bonus: '打勾加分', bonus_free: '自由填寫加分', penalty: '勾選扣總分' };

/** 題數前那段字：存過寫版本；沒存過且有題目＝預設題目；沒存過又 0 題（墨竹亭、一悟預設空白）不可寫「顯示的是預設」 */
export function verText(ver, n) {
  if (ver) return `目前版本 ${ver}`;
  return n ? '尚未存過（顯示的是預設）' : '尚未存過，這個品牌還沒有題目';
}

/** 一題的「給分方式」一行字（平常只看這個；點開才是下拉） */
export function typeText(it) {
  const p = Number(it.points) || 0;
  if (it.type === 'bonus') return `打勾加分 ＋${p}`;
  if (it.type === 'bonus_free') return `自由填寫加分 ＋${p}／項，最多 ${Number(it.max) || 0} 項`;
  if (it.type === 'penalty') return `勾選扣 ${p} 分`;
  return TYPE_NAME[it.type] || String(it.type || '');
}
/** 這張表評分分類的權重合計（%）；沒有評分分類回 null */
export function weightSum(f) {
  const sc = f.categories.filter((c) => c.role === 'scored');
  return sc.length ? sc.reduce((s, c) => s + Math.round((c.weight || 0) * 100), 0) : null;
}

function uid() { return 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); }

export function mountBank(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let me = null;
  let brand = '';
  let ver = '';
  let forms = null;
  let tab = 'service';
  let dirty = false;
  let editing = null;          // {ci, ii}：正在改的那一題（其他題只顯示文字）
  let stopMenus = null;
  let stopNav = null;

  el.classList.add('ipx-wide');
  el.innerHTML = '<p class="ip-note">載入中…</p>';
  (async () => {
    const r = await ctx.api.call('inspection', 'inspMe', {});
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card"><p>${esc(errText(r))}</p></div>`; return; }
    me = r.data;
    if (!me.ready) { el.innerHTML = `<div class="card"><p>${esc(errText({ error: 'not_inited' }))}</p></div>`; return; }
    const brands = me.bank_brands || [];
    if (!brands.length) { el.innerHTML = '<div class="card"><p>你沒有設定題目的權限（權限設定 →「營運巡檢：題目設定」）。</p></div>'; return; }
    brand = (ctx.params && ctx.params.brand && brands.some((b) => b.brand === ctx.params.brand)) ? ctx.params.brand : brands[0].brand;
    stopMenus = trackMenus(el);
    stopNav = trackBottomNav(el);
    load();
  })();

  async function load() {
    el.innerHTML = '<p class="ip-note">載入中…</p>';
    const r = await ctx.api.call('inspection', 'inspBankGet', { brand });
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card"><p>${esc(errText(r))}</p></div>`; return; }
    ver = r.data.ver || '';
    forms = JSON.parse(JSON.stringify(r.data.forms || defaultForms(brand)));
    dirty = false;
    editing = null;
    render();
  }

  function form() { return forms.find((f) => f.id === tab) || forms[0]; }
  const countOf = (f) => f.categories.reduce((t, c) => t + c.items.length, 0);
  const pct = (c) => Math.round((c.weight || 0) * 100);
  const pctOk = (c) => pct(c) >= 1 && pct(c) <= 100;

  /** 重畫前記下各層捲動位置、重畫後還原（整頁重畫不要讓畫面跳回最上面） */
  function scrollState() {
    const out = [];
    if (typeof document === 'undefined') return out;
    if (document.scrollingElement) out.push([document.scrollingElement, document.scrollingElement.scrollTop]);
    for (let n = el.parentElement; n; n = n.parentElement) {
      if (n.scrollTop > 0) out.push([n, n.scrollTop]);
    }
    return out;
  }

  function weightHtml(f) {
    const sc = f.categories.map((c, ci) => ({ c, ci })).filter((x) => x.c.role === 'scored');
    const rows = sc.map(({ c, ci }) => `<div class="ipb-wr"><span data-role="wname" data-ci="${ci}">${esc(c.name)}</span>
        <label class="ipb-pct"><input type="number" min="1" max="100" step="1" data-act="weight" data-ci="${ci}" value="${pct(c)}" aria-label="${esc(c.name)}的權重"><span>%</span></label></div>`).join('');
    return `<div class="ipb-wt"><div class="ipb-wh">${esc(f.name)}的分類權重</div>
      ${rows || '<p class="ipb-bn">這張表沒有評分分類，不需要設定權重。</p>'}
      ${sc.length ? '<div class="ipb-sum"><span>合計</span><span class="ipb-chip" data-role="wsum"></span></div><p class="ipb-why" data-role="wwhy" hidden></p>' : ''}
      <p class="ipb-bn" data-role="bnote" hidden></p></div>`;
  }

  /** 權重合計、各表標籤上的紅字、右邊分類標題的「權重 N%」：改權重時就地更新（不重畫，輸入框不會掉焦點） */
  function refreshWeights() {
    const f = form();
    const sc = f.categories.filter((c) => c.role === 'scored');
    const sum = weightSum(f);
    const bad = sc.some((c) => !pctOk(c));
    const chip = el.querySelector('[data-role=wsum]');
    if (chip) {
      const okSum = sum === 100 && !bad;
      chip.textContent = okSum ? '100%，可以存' : (sum !== 100 ? `${sum}%，不是 100% 不能存` : `${sum}%，有分類不在 1%～100%`);
      chip.classList.toggle('is-bad', !okSum);
    }
    const why = el.querySelector('[data-role=wwhy]');
    if (why) {
      const m = [];
      if (sum !== null && sum !== 100) m.push(`評分分類的權重加起來要剛好 100%（現在 ${sum}%），所以現在按「存檔」會被擋下。`);
      if (bad) m.push('每個分類的權重要在 1%～100%。');
      why.textContent = m.join('');
      why.hidden = !m.length;
    }
    el.querySelectorAll('[data-role=catw]').forEach((n) => {
      const c = f.categories[Number(n.dataset.ci)];
      if (c) { n.textContent = `權重 ${pct(c)}%`; n.classList.toggle('is-bad', !pctOk(c)); }
    });
    el.querySelectorAll('[data-role=wname]').forEach((n) => { const c = f.categories[Number(n.dataset.ci)]; if (c) n.textContent = c.name; });
    forms.forEach((x) => {
      const w = el.querySelector(`[data-tab="${x.id}"] [data-role=tabw]`);
      if (w) { const sm = weightSum(x); w.textContent = sm !== null && sm !== 100 ? `權重 ${sm}%` : ''; }
    });
    const bn = el.querySelector('[data-role=bnote]');
    if (bn) {
      const possible = bonusPossible(f);
      const has = f.categories.some((c) => c.role === 'bonus');
      bn.hidden = !has;
      bn.classList.toggle('is-bad', possible > BONUS_CAP * 2);
      bn.textContent = has ? `加分題合計可拿 ${possible} 分；每張表加分總額上限 ＋${BONUS_CAP}（超過不計），合計超過 ${BONUS_CAP * 2} 不能存。` : '';
    }
  }

  function itemRow(c, ci, it, ii) {
    const isEdit = !!(editing && editing.ci === ci && editing.ii === ii);
    const at = `data-ci="${ci}" data-ii="${ii}"`;
    const menu = menuHtml(esc, `第 ${ii + 1} 題的更多動作`, [
      { text: '上移', attrs: `data-act="itemup" ${at}`, disabled: ii === 0 },
      { text: '下移', attrs: `data-act="itemdown" ${at}`, disabled: ii === c.items.length - 1 },
      { text: '刪除', attrs: `data-act="itemdel" ${at}`, danger: true }
    ]);
    let body;
    if (isEdit) {
      const types = TYPE_BY_ROLE[c.role];
      const pts = (it.type === 'bonus' || it.type === 'bonus_free' || it.type === 'penalty')
        ? `<label>分數 <input class="input" type="number" min="1" max="20" data-act="points" ${at} value="${Number(it.points) || 1}"></label>` : '';
      const max = it.type === 'bonus_free' ? `<label>最多 <input class="input" type="number" min="1" max="10" data-act="max" ${at} value="${Number(it.max) || 1}"> 項</label>` : '';
      body = `<div class="ipb-ed"><textarea class="input" rows="3" data-act="text" ${at} maxlength="300" placeholder="題目內容">${esc(it.text)}</textarea>
        <div class="ipb-fl"><label>給分方式 <select class="input" data-act="type" ${at}>${types.map(([v, n]) => `<option value="${v}"${it.type === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
          ${pts}${max}<button type="button" class="btn btn-sm" data-act="done">完成</button></div></div>`;
    } else {
      const txt = String(it.text || '');
      body = `<span class="ipb-txt" title="${esc(txt)}">${txt.trim() ? esc(txt.replace(/\s*\n\s*/g, ' ')) : '<em style="color:var(--muted)">（還沒寫題目）</em>'}</span>`;
    }
    return `<div class="ipb-row${isEdit ? ' is-edit' : ''}" data-role="item" data-act="edit" ${at}>
      <span class="ipb-no">${ii + 1}</span><div class="ipb-body">${body}</div><span class="ipb-type">${esc(typeText(it))}</span>${menu}</div>`;
  }

  function catHtml(c, ci, total) {
    const at = `data-ci="${ci}"`;
    const menu = menuHtml(esc, `${c.name}的更多動作`, [
      { text: '分類上移', attrs: `data-act="catup" ${at}`, disabled: ci === 0 },
      { text: '分類下移', attrs: `data-act="catdown" ${at}`, disabled: ci === total - 1 },
      { text: '刪除分類', attrs: `data-act="catdel" ${at}`, danger: true }
    ]);
    return `<section class="ipb-cat ip-item" data-role="cat" ${at}>
      <div class="ipb-cathd"><span class="ipb-role">${ROLE_NAME[c.role]}</span>
        <label class="ipb-cn"><input data-act="catname" ${at} value="${esc(c.name)}" maxlength="30" placeholder="分類名稱" aria-label="分類名稱"></label>
        ${c.role === 'scored' ? `<span class="ipb-cw" data-role="catw" ${at}>權重 ${pct(c)}%</span>` : ''}
        <button type="button" class="ipx-link" data-act="additem" ${at}>＋ 新增題目</button>${menu}</div>
      ${c.items.map((it, ii) => itemRow(c, ci, it, ii)).join('') || '<p class="ipb-empty">這個分類還沒有題目。</p>'}</section>`;
  }

  function render() {
    const keep = scrollState();
    const brands = me.bank_brands || [];
    const f = form();
    const n = forms.reduce((s, x) => s + countOf(x), 0);
    el.innerHTML = `<div class="ipx-root ipb-root" data-role="ipb-root">
      <div class="ipx-bar ipb-bar">
        <span class="ipx-selw"><select class="ipx-sel" data-role="brand" aria-label="品牌">${brands.map((b) => `<option value="${esc(b.brand)}"${b.brand === brand ? ' selected' : ''}>${esc(b.brand_name)}</option>`).join('')}</select></span>
        <span class="ipb-ver">${esc(verText(ver, n))}・共 ${n} 題</span>
        <div class="ipb-act"><span class="ipb-dirty${dirty ? ' is-on' : ''}" data-role="dirty">${dirty ? '有改動還沒存' : '沒有未存的改動'}</span>
          <button type="button" class="btn" data-act="reload">放棄改動</button><button type="button" class="btn btn-primary" data-act="save">存檔</button></div>
      </div>
      <p class="ipb-note">存檔後，新開的巡檢用新題目；已送出的巡檢不受影響。評分題的分類權重加起來要 100%。每張表的加分總額上限 +${BONUS_CAP}（超過不計；一張表可拿的加分加起來不能超過 ${BONUS_CAP * 2}）。</p>
      <div class="ipb-main">
        <div class="ipb-left">
          <div class="ipx-card ipb-tabs-card"><div class="ipb-ch">${forms.length} 張表・${n} 題</div>
            <div class="ipb-tabs">${forms.map((x) => `<button type="button" class="ipb-tab${x.id === tab ? ' is-on' : ''}" data-tab="${esc(x.id)}"><span>${esc(x.name)}</span><span class="n">${countOf(x)} 題</span><span class="w" data-role="tabw"></span></button>`).join('')}</div></div>
          <div class="ipx-card ipb-wt-card">${weightHtml(f)}</div>
        </div>
        <div class="ipx-card ipb-right">
          <div class="ipb-rh"><div class="ipb-rt">${esc(f.name)}<small>${countOf(f)} 題・${f.inOperational ? '算進營運巡檢總分' : '單獨計分'}</small></div>
            <label class="ipb-head">表頭說明 <input data-role="heading" value="${esc(f.heading || '')}" maxlength="60"></label></div>
          <div data-role="cats">${f.categories.map((c, ci) => catHtml(c, ci, f.categories.length)).join('') || '<p class="ipb-empty">這張表還沒有題目。</p>'}</div>
          <div class="ipb-adds">
            <button type="button" class="btn" data-act="addcat" data-role-v="scored">＋ 評分分類</button>
            <button type="button" class="btn" data-act="addcat" data-role-v="bonus">＋ 加分項分類</button>
            <button type="button" class="btn" data-act="addcat" data-role-v="penalty">＋ 加重扣分分類</button></div>
          <p class="ipb-hint">題目平常只是一行字，點一題才變成可以改的格子；每題右邊「⋯」裡有上移、下移、刪除。</p>
        </div>
      </div></div>`;
    keep.forEach(([node, top]) => { node.scrollTop = top; });
    bind();
    refreshWeights();
  }

  function touch() {
    dirty = true;
    const d = el.querySelector('[data-role=dirty]');
    if (d) { d.textContent = '有改動還沒存'; d.classList.add('is-on'); }
  }
  function swap(arr, i, j) { const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
  function focusEdit() {
    const ta = el.querySelector('[data-role=item].is-edit textarea');
    if (ta && ta.focus) ta.focus();
  }

  function bind() {
    el.querySelector('[data-role=brand]').onchange = async (e) => {
      if (dirty && !(await ctx.ui.confirm('有改動還沒存，切換品牌會放棄這些改動？'))) { e.target.value = brand; return; }
      brand = e.target.value; tab = 'service'; load();
    };
    el.querySelector('[data-role=heading]').oninput = (e) => { form().heading = e.target.value; touch(); };
    el.onclick = async (e) => {
      const inMenu = e.target.closest('.ipx-dw');
      const t = inMenu ? e.target.closest('.ipx-menu [data-act]') : e.target.closest('[data-act],[data-tab]');
      if (!t || !el.contains(t) || t.disabled) return;
      if (t.dataset.tab) { tab = t.dataset.tab; editing = null; render(); return; }
      const f = form();
      const ci = Number(t.dataset.ci), ii = Number(t.dataset.ii);
      const cats = f.categories;
      switch (t.dataset.act) {
        case 'edit':
          if (editing && editing.ci === ci && editing.ii === ii) return;
          editing = { ci, ii }; render(); focusEdit(); break;
        case 'done': editing = null; render(); break;
        case 'addcat': {
          const role = t.dataset.roleV;
          const left = 100 - cats.filter((c) => c.role === 'scored').reduce((s, c) => s + Math.round((c.weight || 0) * 100), 0);
          cats.push({ id: uid(), name: role === 'scored' ? '新分類' : (role === 'bonus' ? '加分項目' : '加重扣分項目'), role,
            weight: role === 'scored' ? Math.max(0, left) / 100 : undefined,
            items: [{ n: 1, type: TYPE_BY_ROLE[role][0][0], text: '', points: role === 'penalty' ? 10 : 2, max: 2 }] });
          editing = { ci: cats.length - 1, ii: 0 };
          touch(); render(); focusEdit(); break;
        }
        case 'catdel':
          if (!(await ctx.ui.confirm(`刪除「${cats[ci].name}」和底下 ${cats[ci].items.length} 題？`))) return;
          cats.splice(ci, 1); editing = null; touch(); render(); break;
        case 'catup': swap(cats, ci, ci - 1); editing = null; touch(); render(); break;
        case 'catdown': swap(cats, ci, ci + 1); editing = null; touch(); render(); break;
        case 'additem': {
          const c = cats[ci];
          c.items.push({ n: c.items.length + 1, type: TYPE_BY_ROLE[c.role][0][0], text: '', points: c.role === 'penalty' ? 10 : 2, max: 2 });
          editing = { ci, ii: c.items.length - 1 };
          touch(); render(); focusEdit();
          break;
        }
        case 'itemdel': cats[ci].items.splice(ii, 1); editing = null; touch(); render(); break;
        case 'itemup': swap(cats[ci].items, ii, ii - 1); editing = null; touch(); render(); break;
        case 'itemdown': swap(cats[ci].items, ii, ii + 1); editing = null; touch(); render(); break;
        case 'reload':
          if (dirty && !(await ctx.ui.confirm('放棄所有還沒存的改動？'))) return;
          load(); break;
        case 'save': save(); break;
        default: break;
      }
    };
    el.oninput = (e) => {
      const t = e.target;
      const act = t.dataset && t.dataset.act;
      if (!act) return;
      const c = form().categories[Number(t.dataset.ci)];
      if (!c) return;
      const it = c.items[Number(t.dataset.ii)];
      if (act === 'catname') c.name = t.value;
      else if (act === 'weight') c.weight = Number(t.value) / 100;
      else if (act === 'text' && it) it.text = t.value;
      else if (act === 'points' && it) it.points = Number(t.value);
      else if (act === 'max' && it) it.max = Number(t.value);
      else return;
      touch();
      if (act === 'weight' || act === 'catname' || act === 'points') refreshWeights();
    };
    el.onchange = (e) => {
      const t = e.target;
      if (!t.dataset || t.dataset.act !== 'type') return;
      const it = form().categories[Number(t.dataset.ci)].items[Number(t.dataset.ii)];
      it.type = t.value; touch(); render(); focusEdit();
    };
  }

  /** 送出前前端先檢查一次（後端還會再檢查） */
  function check() {
    for (const f of forms) {
      const sc = f.categories.filter((c) => c.role === 'scored');
      for (const c of f.categories) {
        if (!String(c.name || '').trim()) return `「${f.name}」有分類沒有名稱`;
        for (const it of c.items) if (!String(it.text || '').trim()) return `「${f.name}・${c.name}」有題目沒有內容`;
      }
      for (const c of sc) {
        const w = Math.round((c.weight || 0) * 100);
        if (!(w >= 1 && w <= 100)) return `「${f.name}・${c.name}」的權重要在 1%～100%（目前 ${w}%）`;
      }
      if (sc.length) {
        const sum = sc.reduce((s, c) => s + Math.round((c.weight || 0) * 100), 0);
        if (sum !== 100) return `「${f.name}」評分分類的權重加起來是 ${sum}%，要剛好 100%`;
      }
      // 2026-10-30：每張表可拿的加分合計不能明顯超過上限（後端 inspCleanForms_ 同一條：> BONUS_CAP×2 擋下）
      const possible = bonusPossible(f);
      if (possible > BONUS_CAP * 2) return `「${f.name}」加分題合計可拿 ${possible} 分，超過上限 ${BONUS_CAP} 太多（最多 ${BONUS_CAP * 2}），請調低分數或減少題目`;
    }
    return '';
  }

  async function save() {
    const msg = check();
    if (msg) { ctx.ui.toast(msg, 'error'); return; }
    forms.forEach((f) => f.categories.forEach((c) => c.items.forEach((it, i) => { it.n = i + 1; })));
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('inspection', 'inspBankSave', { brand, forms, expected_ver: ver }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (r && r.ok && r.dryrun) { ctx.ui.toast('試跑模式：題目沒有真的存檔', 'info'); return; }
    if (r && r.ok) { ctx.ui.toast('題目已存檔', 'success'); ver = r.data.ver; dirty = false; editing = null; render(); return; }
    ctx.ui.toast(errText(r), 'error');
  }

  return () => { alive = false; el.onclick = null; el.oninput = null; el.onchange = null; if (stopMenus) stopMenus(); if (stopNav) stopNav(); };
}
