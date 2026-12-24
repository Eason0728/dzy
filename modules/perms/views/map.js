/**
 * modules/perms/views/map.js — 對照表分頁（版本 B：先選身分、再開關功能；spec §7.1-1、§13.1、§13.2）
 * 2026-12-22 改外觀（只改畫面，請求與判斷都沒動）：工具列＝查同仁搜尋＋右上「這頁怎麼用？」；左：身分清單依階梯分段（含人數；手機換成下拉）；
 * 右：選中身分的功能開關依「人／店／錢／系統設定…」分組、一項一行＋一句白話；底：固定的「放棄／看名單再儲存」＋「改了 N 項：公告管理 關 → 開」
 * （先 preview 名單、確認才正式送出）。鎖碼功能（permMapGet.locked）對非 admin 顯示「只有系統管理員能改」並 disabled。
 */
'use strict';

import {
  featureRows, errorText, identityGroups, identityName, isOn, pendingChanges, buildPayload,
  alsoFrom, previewView, whoLines, scopeLabel, FEATURE_DESC,
  featureGroups, featureName, onCount, changeBarText, noPermText, PU_CSS, PU_SEARCH_ICON, puTrack,
  keyOf, ruleBrandOf, brandDept, BRAND_RULE_LADDERS
} from '../lib.js';

const SEARCH_DEBOUNCE_MS = 300;

export function mountMap(el, ctx) {
  const esc = ctx.fmt.esc;
  const isAdmin = !!(ctx.user && ctx.user.role === 'admin');
  let alive = true;
  let data = null;
  let sel = '';
  let pending = {};
  let openDialog = null;
  let searchTimer = null;
  let searchSeq = 0;
  let barOpen = false;   // 底列「完整清單」展開中

  const HELP_TEXT = '先選左邊的身分，再開關右邊的功能。改完先不生效，按底下的「儲存」確認名單後才生效；同仁下次登入或重新整理後看到。';
  const styled = (inner) => `<style>${PU_CSS}</style>${inner}`;
  const msgCard = (text, title) => styled(`<div class="pu-root"><div class="pu-card pu-msg">${title ? `<b>${esc(title)}</b>` : ''}${esc(text)}</div></div>`);

  el.innerHTML = styled('<div class="pu-root"><div class="pu-card pu-msg"><span class="text-muted">讀取中…</span></div></div>');
  const stopTrack = puTrack(el);

  async function load() {
    const r = await ctx.api.call('perms', 'permMapGet', {});
    if (!alive) return;
    if (!r.ok) { el.innerHTML = msgCard(noPermText(r, 'map') || r.error || '讀不到對照表', noPermText(r, 'map') ? '沒有權限' : ''); return; }
    data = r.data || {};
    pending = {};
    draw();
  }

  function drawNotInited() {
    el.innerHTML = styled(isAdmin
      ? `<div class="pu-root"><div class="pu-card pu-msg stack" data-role="not-inited">
          <b>權限設定還沒初始化</b>
          <p class="text-muted">第一次使用要先建立權限用的分頁並放入預設規則。</p>
          <div><button type="button" class="btn btn-primary" data-act="init">初始化</button></div>
        </div></div>`
      : `<div class="pu-root"><div class="pu-card pu-msg" data-role="not-inited"><b>權限設定還沒初始化</b><span class="text-muted">請系統管理員初始化。</span></div></div>`);
  }

  // 2026-12-25 限定品牌的身分：正在看的、有未儲存變更的也要列在左側（沒有規則時 identityGroups 不會自己列）
  const viewKeys = () => [sel].concat(pendingChanges(data, pending).map((c) => c.key)).filter(Boolean);

  // ---------- 畫面骨架 ----------
  function draw() {
    if (data.inited === false) { drawNotInited(); return; }
    const groups = identityGroups(data, viewKeys());
    if (!sel || !groups.some((g) => g.items.some((i) => i.key === sel))) {
      sel = groups.length && groups[0].items.length ? groups[0].items[0].key : '';
    }
    el.innerHTML = styled(`<div class="pu-root" data-role="perm-map">
      <div class="pu-tb">
        <label class="pu-searchw" for="pm-q">${PU_SEARCH_ICON}<input class="pu-search" id="pm-q" data-role="who-input" type="search" placeholder="查同仁能用什麼（姓名或編號）" autocomplete="off"></label>
        <span class="pu-sp"></span>
        <button type="button" class="pu-link" data-act="help" aria-expanded="false" data-role="help-btn">這頁怎麼用？</button>
      </div>
      <div class="pu-help" data-role="help-card" hidden><p class="pu-note">${esc(HELP_TEXT)}</p></div>
      <div class="pu-card pu-who" data-role="who-result" aria-live="polite" hidden></div>
      <div class="pu-rolesel"><label class="pu-sr" for="pm-role">身分</label><div class="pu-selw"><select class="pu-in" id="pm-role" data-role="role-select"></select></div></div>
      <div class="pu-grid">
        <div class="pu-card pu-roles" data-role="role-list" role="listbox" aria-label="身分"></div>
        <div class="pu-card pu-panel" data-role="role-panel"><div data-role="panel-body"></div><div class="pu-savebar" data-role="save-bar" data-pu-bar></div></div>
      </div>
    </div>`);
    drawList();
    drawPanel();
    drawBar();
  }

  function drawList() {
    const host = el.querySelector('[data-role="role-list"]');
    if (!host) return;
    const top = host.scrollTop;
    const counts = data.counts || {};
    const dirtyKeys = {};
    pendingChanges(data, pending).forEach((c) => { dirtyKeys[c.key] = true; });
    host.innerHTML = identityGroups(data, viewKeys()).map((g) => `<div class="pu-rg" data-group="${esc(g.id)}">
      <div class="pu-rg-t" data-role="group-name">${esc(g.title)}</div>
      ${g.items.map((it) => {
        const n = counts[it.key];
        return `<button type="button" class="pu-role${it.key === sel ? ' is-active' : ''}" role="option" aria-selected="${it.key === sel}" data-act="pick" data-key="${esc(it.key)}">
          <span>${esc(it.name)}${dirtyKeys[it.key] ? ' <span class="pu-dirty" aria-label="有未儲存變更">●</span>' : ''}</span>
          <small data-role="role-count">${typeof n === 'number' ? `${n} 人` : ''}</small></button>`;
      }).join('')}
    </div>`).join('');
    host.scrollTop = top;
    // 手機：同一份身分清單換成下拉（分段用 optgroup）
    const sl = el.querySelector('[data-role="role-select"]');
    if (sl) {
      sl.innerHTML = identityGroups(data, viewKeys()).map((g) => `<optgroup label="${esc(g.title)}">${g.items.map((it) => {
        const n = counts[it.key];
        return `<option value="${esc(it.key)}"${it.key === sel ? ' selected' : ''}>${dirtyKeys[it.key] ? '● ' : ''}${esc(it.name)}${typeof n === 'number' ? `（${n} 人）` : ''}</option>`;
      }).join('')}</optgroup>`).join('');
      sl.value = sel;
    }
  }

  function drawPanel() {
    const host = el.querySelector('[data-role="panel-body"]');
    if (!host) return;
    if (!sel) { host.innerHTML = '<p class="pu-empty">沒有可選的身分</p>'; return; }
    const counts = data.counts || {};
    const n = counts[sel];
    const rowHtml = (row) => {
      const editable = isAdmin || !row.locked;
      const on = isOn(data, pending, sel, row.perm);
      const changed = on !== isOn(data, null, sel, row.perm);
      const also = alsoFrom(data, pending, sel, row.perm);
      return `<div class="pu-row" data-role="feature-row" data-perm="${esc(row.perm)}"${row.locked ? ' data-locked="1"' : ''}>
        <div class="pu-rt">
          <b>${esc(row.name)}${row.locked ? ' <span class="pu-lock" data-role="lock-note">只有系統管理員能改</span>' : ''}</b>
          <div class="pu-rd">${esc(FEATURE_DESC[row.perm] || '')}</div>
          ${also.length ? `<div class="pu-also" data-role="also">也從『${esc(also.join('』『'))}』拿到</div>` : ''}
        </div>
        <button type="button" class="pu-sw${on ? ' is-on' : ''}${changed ? ' is-changed' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(row.name)}"
          data-act="toggle" data-perm="${esc(row.perm)}"${editable ? '' : ' disabled'}></button>
      </div>`;
    };
    const groups = featureGroups(featureRows(data)).map((g) => `<div class="pu-gt" data-role="group-title" data-group="${esc(g.id)}">${esc(g.title)}</div>${g.rows.map(rowHtml).join('')}`).join('');
    host.innerHTML = `<div class="pu-ph"><b data-role="role-name">${esc(identityName(data, sel))}</b>
      <span>${typeof n === 'number' ? `目前 ${n} 人・` : ''}開了 ${onCount(data, pending, sel)} 項・每個人都另外有「我的資料、公告專區」</span></div>${brandPicker()}${groups}`;
  }

  // 2026-12-25 門市、品牌辦公室的身分可以選「適用品牌」：不分品牌＝原本的規則；選某品牌＝只對主要單位屬於該品牌的人生效
  function brandPicker() {
    const [ladder, dept, title] = sel.split('|');
    const brands = data.brands || [];
    if (BRAND_RULE_LADDERS.indexOf(ladder) === -1 || title === '*' || !brands.length) return '';
    if (dept && !ruleBrandOf(dept)) return '';
    const cur = ruleBrandOf(dept);
    const opts = [{ code: '', name: '不分品牌' }].concat(brands);
    if (cur && !brands.some((b) => b.code === cur)) opts.push({ code: cur, name: `${cur}（已停用或不存在，規則不會生效）` });
    return `<div class="pu-ph" data-role="brand-row"><label class="pu-rd" for="pm-brand">適用品牌</label>
      <div class="pu-selw"><select class="pu-in" id="pm-brand" data-role="brand-select">${opts.map((b) => `<option value="${esc(b.code)}"${b.code === cur ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
      <span>${cur ? '只對主要單位屬於這個品牌的人生效（兼任身分不算）' : '不分品牌：每個品牌的這個職稱都適用'}</span></div>`;
  }

  function drawBar() {
    const host = el.querySelector('[data-role="save-bar"]');
    if (!host) return;
    const changes = pendingChanges(data, pending);
    const bar = changeBarText(data, changes, sel);
    if (!bar.count) barOpen = false;
    // 底列文字：第一行「改了 N 項：身分・功能 關 → 開」（手機只留「改了 N 項」＋涉及的身分，放不下換行）；有別的身分的改動時再加一句提示；點文字展開完整清單（展開區在按鈕上方，不蓋儲存鈕）
    host.innerHTML = `${bar.count && barOpen ? `<div class="pu-bfull" data-role="bar-full">${bar.groups.map((g) => `<div class="pu-bg"><b>${esc(g.name)}</b>${g.items.map((c) => `<span>${esc(featureName(c.perm))} ${c.on ? '關 → 開' : '開 → 關'}</span>`).join('')}</div>`).join('')}</div>` : ''}
      <div class="pu-bmsg${bar.count ? ' is-click' : ''}" data-role="bar-msg"${bar.count ? ` data-act="bar-open" role="button" tabindex="0" aria-expanded="${barOpen}" title="${esc(bar.full)}"` : ''}>${bar.count
        ? `<div class="pu-bl"><b>${esc(bar.head)}</b><span class="pu-bd">${esc(bar.detail)}</span><span class="pu-bw">・${esc(bar.whoText)}</span></div>${bar.others ? `<div class="pu-bn" data-role="bar-notice">${esc(bar.notice)}</div>` : ''}`
        : '沒有未儲存的變更'}</div>
      <div class="pu-bbtn">
        <button type="button" class="btn btn-secondary pu-btn" data-act="revert"${changes.length ? '' : ' disabled'}>放棄</button>
        <button type="button" class="btn btn-primary pu-btn" data-act="save"${changes.length ? '' : ' disabled'}>看名單再儲存</button>
      </div>`;
  }

  // ---------- 動作 ----------
  function onToggle(perm) {
    if (!sel) return;
    const row = featureRows(data).find((r) => r.perm === perm);
    if (!row || (!isAdmin && row.locked)) return;
    const next = !isOn(data, pending, sel, perm);
    const pk = `${sel}|${perm}`;
    if (next === isOn(data, null, sel, perm)) delete pending[pk]; else pending[pk] = next;
    drawList();
    drawPanel();
    drawBar();
  }

  function onRevert() {
    pending = {};
    drawList();
    drawPanel();
    drawBar();
  }

  function previewBody(view) {
    const body = document.createElement('div');
    body.className = 'stack';
    body.setAttribute('data-role', 'preview-body');
    body.innerHTML = view.total
      ? `<p>這次會讓 <b>${view.total}</b> 位同仁的權限改變：</p>
         <ul class="pm-preview-list">${view.lines.map((l) => `<li data-role="preview-person"><b>${esc(l.who)}</b>　${esc(l.text)}</li>`).join('')}</ul>
         ${view.rest ? `<p class="text-muted" data-role="preview-rest">其餘 ${view.rest} 人</p>` : ''}`
      : '<p>這次修改不會改到任何同仁的權限。</p>';
    return body;
  }

  async function onSave() {
    const changes = pendingChanges(data, pending);
    if (!changes.length) return;
    const payload = buildPayload(data, changes);
    ctx.ui.loading(true);
    let pv;
    try { pv = await ctx.api.call('perms', 'permMapSave', Object.assign({ preview: true }, payload)); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (pv.dryrun) { ctx.ui.toast('試跑模式不會寫入', 'warn'); return; }
    if (!pv.ok) { ctx.ui.toast(errorText(pv), 'danger'); return; }
    const view = previewView(pv.data && pv.data.people, 30);
    const p = ctx.ui.dialog({
      title: '確認儲存',
      body: previewBody(view),
      actions: [{ label: '取消', value: false, variant: 'secondary' }, { label: '確認儲存', value: true, variant: 'primary' }]
    });
    openDialog = p;
    const v = await p;
    openDialog = null;
    if (v !== true || !alive) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('perms', 'permMapSave', payload); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (r.dryrun) { ctx.ui.toast('試跑模式不會寫入', 'warn'); return; }
    if (!r.ok) { ctx.ui.toast(errorText(r), 'danger'); return; }
    const n = r.data && typeof r.data.affected === 'number' ? r.data.affected : 0;
    ctx.ui.toast(`已儲存${n ? `，影響 ${n} 位同仁` : ''}`, 'ok');
    await load();
  }

  async function onInit() {
    const yes = await ctx.ui.confirm('初始化會建立四張權限分頁（對照表、個別例外、店別對照、權限異動），並放入預設規則（依職稱給的起始設定，之後可改）。確定要初始化嗎？');
    if (!yes || !alive) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('perms', 'permInit', {}); } finally { ctx.ui.loading(false); }
    if (!alive || r.dryrun) return;
    if (!r.ok) { ctx.ui.toast(errorText(r), 'danger'); return; }
    ctx.ui.toast('已初始化', 'ok');
    await load();
  }

  // ---------- 搜尋同仁 ----------
  function drawWho(items, msg) {
    const host = el.querySelector('[data-role="who-result"]');
    if (!host) return;
    if (msg !== undefined) { host.innerHTML = msg ? `<p class="pu-empty" data-role="who-msg">${esc(msg)}</p>` : ''; host.hidden = !msg; return; }
    host.hidden = false;
    host.innerHTML = items.map((it) => {
      const lines = whoLines(it);
      const scope = scopeLabel(it.audit_scope, it.perms);
      return `<div class="pu-wi" data-role="who-item" data-emp="${esc(it.emp_no)}">
        <div><b>${esc(it.name)}</b>（${esc(it.emp_no)}）<span class="text-muted">${esc([it.unit_name, it.dept_name, it.title_name].filter(Boolean).join('・'))}</span></div>
        ${lines.length
          ? `<ul class="pu-wl">${lines.map((l) => `<li data-perm="${esc(l.perm)}"><b>${esc(l.name)}</b>　<span class="text-muted">${esc(l.texts.join('、'))}</span></li>`).join('')}</ul>`
          : '<div class="text-muted">目前沒有額外的功能（每個人都有「我的資料、公告專區」）</div>'}
        ${scope ? `<div class="text-muted">稽核範圍：${esc(scope)}</div>` : ''}
      </div>`;
    }).join('');
  }

  async function runSearch() {
    const input = el.querySelector('[data-role="who-input"]');
    if (!input) return;
    const q = input.value.trim();
    const seq = ++searchSeq;
    if (!q) { drawWho([], ''); return; }
    const r = await ctx.api.call('perms', 'permWho', { q });
    if (!alive || seq !== searchSeq) return;
    if (r.dryrun) { drawWho([], '試跑模式查不到同仁'); return; }
    if (!r.ok) { drawWho([], errorText(r)); return; }
    const items = (r.data && r.data.items) || [];
    if (!items.length) { drawWho([], '找不到這位同仁（只找在職的）'); return; }
    drawWho(items);
  }

  const onInput = (ev) => {
    if (!ev.target.matches || !ev.target.matches('[data-role="who-input"]')) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, SEARCH_DEBOUNCE_MS);
  };
  const onKeydown = (ev) => {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('[data-act="bar-open"]')) { ev.preventDefault(); barOpen = !barOpen; drawBar(); return; }
    if (ev.key !== 'Enter' || !ev.target.matches || !ev.target.matches('[data-role="who-input"]')) return;
    ev.preventDefault();
    clearTimeout(searchTimer);
    runSearch();
  };

  const onClick = (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (!btn || !el.contains(btn) || btn.disabled) return;
    const act = btn.getAttribute('data-act');
    if (act === 'pick') { sel = btn.getAttribute('data-key'); drawList(); drawPanel(); drawBar(); }
    else if (act === 'bar-open') { barOpen = !barOpen; drawBar(); }
    else if (act === 'help') {
      const card = el.querySelector('[data-role="help-card"]');
      if (card) { card.hidden = !card.hidden; btn.setAttribute('aria-expanded', card.hidden ? 'false' : 'true'); }
    }
    else if (act === 'toggle') onToggle(btn.getAttribute('data-perm'));
    else if (act === 'revert') onRevert();
    else if (act === 'save') onSave();
    else if (act === 'init') onInit();
  };
  const onChange = (ev) => {
    if (ev.target.matches && ev.target.matches('[data-role="brand-select"]')) {
      const [ladder, , title] = sel.split('|');
      sel = keyOf(ladder, brandDept(ev.target.value), title);
      drawList();
      drawPanel();
      drawBar();
      return;
    }
    if (!ev.target.matches || !ev.target.matches('[data-role="role-select"]')) return;
    sel = ev.target.value;
    drawList();
    drawPanel();
    drawBar();
  };
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('input', onInput);
  el.addEventListener('keydown', onKeydown);
  load();
  return () => {
    alive = false;
    clearTimeout(searchTimer);
    stopTrack();
    el.removeEventListener('click', onClick);
    el.removeEventListener('change', onChange);
    el.removeEventListener('input', onInput);
    el.removeEventListener('keydown', onKeydown);
    if (openDialog && typeof openDialog.close === 'function') openDialog.close(false);
  };
}
