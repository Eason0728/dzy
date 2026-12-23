/**
 * 單位結果（店長以上）：選單位＋季度 → 總覽、誰還沒填、給公司的話 → 點人看明細、打 KPI、加減分、寫回饋。
 * 人資總監（platform.eval-admin）另有定稿／解除定稿。列印 PDF 用瀏覽器列印，檔名「<店名>＿績效評核＿<年>年第<季>季」。
 * 能看哪些單位、能替誰打分，全部由後端 evUnitResults／evPersonDetail 回的 canManage 決定。
 */
'use strict';

import { qLabel, r1, btnWaiting, errText } from '../lib.js';
import { evKpiTotal, evKpiItemScore } from '../../eval-shared/calc.js';

const BRAND_NAME = { mzt: '墨竹亭燃麵本家', mala: '麻的小辛辣', yiwu: '一悟燒肉', ck: '中央工廠' };

function quarterList(cur, n) {
  const m = /^(\d{4})-Q([1-4])$/.exec(cur);
  if (!m) return [cur];
  let y = Number(m[1]); let q = Number(m[2]);
  const out = [];
  for (let i = 0; i < n; i++) { out.push(`${y}-Q${q}`); q--; if (q === 0) { q = 4; y--; } }
  return out;
}


/** 這一季的填寫期（每季第一個月 1～5 號）與「還有幾天」；用台北時間算，季度字串不合格就回 null（那一格不畫） */
function fillWindow(quarter) {
  const m = /^(\d{4})-Q([1-4])$/.exec(String(quarter || ''));
  if (!m) return null;
  const y = Number(m[1]); const sm = (Number(m[2]) - 1) * 3 + 1;
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const start = Date.UTC(y, sm - 1, 1); const end = Date.UTC(y, sm - 1, 5);
  const day = 86400000;
  let left = '已結束';
  if (today < start) left = `還有 ${Math.round((start - today) / day)} 天開放`;
  else if (today <= end) left = today === end ? '今天截止' : `還有 ${Math.round((end - today) / day)} 天截止`;
  return { range: `${sm}/1～${sm}/5`, left };
}

export function mountResults(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  el.classList.add('ev-wide');   // 總覽表欄位多，不受 860px 寬度限制
  const state = { unit: ctx.params.unit || '', quarter: ctx.params.q || '', emp: '' };
  el.innerHTML = '<p class="ev-note">載入中…</p>';

  async function load() {
    const r = await ctx.api.call('eval', 'evUnitResults', { unit: state.unit, quarter: state.quarter });
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card"><p>${esc(errText(r))}</p></div>`; return; }
    const d = r.data;
    state.unit = d.unit; state.quarter = d.quarter;
    const quarters = quarterList(d.quarter > (state.maxQ || '') ? d.quarter : state.maxQ, 8);
    state.maxQ = quarters[0];
    const notPeer = d.rows.filter((x) => !x.peerDone).map((x) => x.name);
    const notSelf = d.rows.filter((x) => !x.selfDone).map((x) => x.name);
    const isFt = (x) => x.kind === 'ft';
    const wageIdxOf = (res) => (typeof res.wageIdx === 'number' ? res.wageIdx : -1);
    const dash = '<span class="evr-dash">—</span>';
    const num = (v) => (v === null || v === undefined || v === '' ? dash : esc(r1(v)));

    // ── 摘要四格：全部由這次回來的資料算（算不出來的那格不畫）──
    const scorable = d.rows.filter((x) => !x.isMe && x.canView);
    const scored = scorable.filter((x) => x.result).length;
    // 填寫期間（每季第一個月 1～5 號）後端不給店長、督導任何分數（第 4 輪 #6）；「已有人評」那格也不畫
    const winHidden = !!d.windowHidden;
    const selfN = d.rows.filter((x) => x.selfDone).length;
    const win = fillWindow(d.quarter);
    const cells = [
      `<div class="evr-cell"><div class="evr-k">這一季要評</div><div class="evr-v">${d.rows.length} <small>人</small></div></div>`,
      scorable.length && !winHidden ? `<div class="evr-cell"><div class="evr-k">已有人評</div><div class="evr-v">${scored} <small>人</small></div><div class="evr-bar" role="img" aria-label="已有人評 ${scored} / ${scorable.length}"><i style="width:${Math.round((scored / scorable.length) * 100)}%"></i></div></div>` : '',
      `<div class="evr-cell"><div class="evr-k">已自評</div><div class="evr-v">${selfN} <small>人</small></div></div>`,
      win ? `<div class="evr-cell evr-c4"><div class="evr-k">填寫期</div><div class="evr-v evr-vt">${esc(win.range)}</div><div class="evr-s">${esc(win.left)}</div></div>` : ''
    ].join('');

    const actLink = (x, res) => {
      if (x.isMe || !x.canView) return '';
      const label = res ? '看明細 ›' : (x.canManage ? '打 KPI ›' : '看明細 ›');
      return `<a href="#" class="evr-act" data-role="open-act" data-emp="${esc(x.emp)}">${label}</a>`;
    };
    const rowHtml = (x) => {
      const res = x.result;
      const nameTd = `<td class="evr-name"><a href="#" data-role="open" data-emp="${esc(x.emp)}">${esc(x.name)}</a></td>`;
      if (x.isMe) return `<tr class="evr-note-row"><td class="evr-name">${esc(x.name)}（你）</td><td class="evr-title">${esc(x.titleName)}</td><td colspan="8" class="ev-note">自己的分數請看「我的成績」</td></tr>`;
      // 看不到分數的同店同仁（例如店長看區經理）只列填寫進度；看得到但還沒人評的，照樣可以點進去先打 KPI、寫回饋（審查 #5、#6）
      if (!x.canView) return `<tr class="evr-note-row"><td class="evr-name">${esc(x.name)}</td><td class="evr-title">${esc(x.titleName)}</td><td colspan="8" class="ev-note">（不在你的查看範圍，只列填寫進度）</td></tr>`;
      const selfTd = `<td class="num evr-hide-m">${x.selfDone ? '<span class="evr-ok">已填</span>' : dash}</td>`;
      if (!res) {
        return `<tr data-role="ev-row" data-emp="${esc(x.emp)}" data-tier="" data-locked="${x.locked ? 1 : 0}">${nameTd}<td class="evr-title">${esc(x.titleName)}</td>
          <td class="num evr-hide-m">${dash}</td><td class="num evr-hide-m">${dash}</td>${selfTd}<td class="num evr-hide-m">${dash}</td><td class="num evr-hide-m">${dash}</td>
          <td class="num evr-total"><span class="tag evr-none">還沒人評</span></td><td class="num evr-hide-m">${dash}</td>
          <td class="evr-actc">${actLink(x, res)}</td><td class="evr-mline">${x.canManage ? '點進去打 KPI、寫回饋' : '還沒有人評這位同仁'}</td></tr>`;
      }
      if (res.windowHidden) {
        return `<tr data-role="ev-row" data-emp="${esc(x.emp)}" data-tier="" data-locked="${x.locked ? 1 : 0}" data-hidden="1" data-window-hidden="1">${nameTd}<td class="evr-title">${esc(x.titleName)}</td>
          <td class="num evr-hide-m">${dash}</td><td class="num evr-hide-m">${dash}</td>${selfTd}<td class="num evr-hide-m">${dash}</td><td class="num evr-hide-m">${dash}</td>
          <td class="num evr-total"><span class="tag evr-none" data-role="window-hidden">填寫期間不顯示</span></td><td class="num evr-hide-m">${dash}</td>
          <td class="evr-actc">${actLink(x, null)}</td><td class="evr-mline">填寫期間不顯示分數，6 號起可查看</td></tr>`;
      }
      const adj = (Number(res.adjAtt) || 0) + (Number(res.adjPerf) || 0);
      if (res.scoresHidden) {
        // 扣掉看的人之後評分的同事少於 2 位 → 後端不給由星等算出的分數（fx1223 #1）；正職 KPI 是主管打的照顯示
        // 修正前的舊定稿可能只遮其中一個題組（第 4 輪 B3）：後端有給的那一組照顯示
        const perfH = isFt(x) ? (res.performance === null ? '<span class="evr-dash">未計</span>' : esc(r1(res.performance))) : num(res.performance);
        return `<tr data-role="ev-row" data-emp="${esc(x.emp)}" data-tier="" data-locked="${x.locked ? 1 : 0}" data-hidden="1">${nameTd}<td class="evr-title">${esc(x.titleName)}</td>
          <td class="num evr-hide-m">${num(res.attitude)}</td><td class="num evr-hide-m">${perfH}</td>${selfTd}<td class="num evr-hide-m">${dash}</td><td class="num evr-hide-m">${adj ? esc((adj > 0 ? '+' : '') + r1(adj)) : dash}</td>
          <td class="num evr-total"><span class="tag evr-none" data-role="scores-hidden" title="評分的同事（不算你）少於 2 位，顯示分數就能推算出是誰給了幾分">不顯示</span></td>
          <td class="num evr-hide-m">${esc(res.attCount)} 人${x.locked ? ' <span class="tag tag-ok">定稿</span>' : ''}</td>
          <td class="evr-actc">${actLink(x, res)}</td><td class="evr-mline" data-role="hidden-mline">評分同事少於 2 位，為保護匿名不顯示</td></tr>`;
      }
      const tier = isFt(x) ? (res.performance === null ? 'KPI 未評' : (res.grade || '—')) : (d.wageTiers[wageIdxOf(res)] ? d.wageTiers[wageIdxOf(res)][1] : '—');
      const low = res.total !== null && res.total !== undefined && Number(res.total) < 70;
      const cnt = res.source === 'hist' ? '舊系統' : `${res.attCount} 人`;
      const perf = res.performance === null ? '未計' : r1(res.performance);
      return `<tr data-role="ev-row" data-emp="${esc(x.emp)}" data-tier="${esc(String(tier))}" data-locked="${x.locked ? 1 : 0}">${nameTd}<td class="evr-title">${esc(x.titleName)}</td>
        <td class="num evr-hide-m">${num(res.attitude)}</td><td class="num evr-hide-m">${res.performance === null ? '<span class="evr-dash">未計</span>' : esc(perf)}</td>${selfTd}
        <td class="num evr-hide-m">${num(res.subtotal)}</td><td class="num evr-hide-m">${adj ? esc((adj > 0 ? '+' : '') + r1(adj)) : dash}</td>
        <td class="num evr-total${low ? ' ev-down' : ''}"><strong>${esc(r1(res.total))}</strong><small class="evr-tier">${esc(String(tier))}</small></td>
        <td class="num evr-hide-m">${esc(cnt)}${x.locked ? ' <span class="tag tag-ok">定稿</span>' : ''}</td>
        <td class="evr-actc">${actLink(x, res)}</td>
        <td class="evr-mline">態度 ${esc(r1(res.attitude))}・表現 ${esc(perf)}・${esc(cnt)}${x.locked ? '・定稿' : ''}</td></tr>`;
    };

    // 解除公布後還沒重新定稿（fx1223 驗收 #4）：只給有定稿權限的人看，醒目提示，不做任何自動動作
    const pend = d.canFinalize ? (d.reopenPending || []) : [];
    const pendHere = pend.some((x) => x.unit === d.unit && x.quarter === d.quarter);
    const pendElse = pend.filter((x) => !(x.unit === d.unit && x.quarter === d.quarter));
    const reopenBanner = pend.length ? `<div class="card ev-noprint ev-warn-card" data-role="reopen-pending" role="alert">
        ${pendHere ? `<p><strong>這一季已解除公布、尚未重新定稿。</strong>還沒定稿的同仁現在看不到這一季的成績；主管改完後請按「定稿」重新公布。</p>` : ''}
        ${pendElse.length ? `<p>${pendHere ? '另外' : ''}以下已解除公布、尚未重新定稿：${pendElse.map((x) => `${esc(x.unitName)} ${esc(qLabel(x.quarter))}（${esc(x.at)} 解除）`).join('、')}</p>` : ''}
      </div>` : '';
    el.innerHTML = `
      <div class="ev-print-head">${esc(BRAND_NAME[d.brand] || '')}　${esc(d.unitName)}　績效評核　${esc(qLabel(d.quarter))}</div>
      <div class="evr-bar2 ev-noprint">
        <label class="evr-selw"><span class="evr-sr">單位</span><select class="evr-sel" id="ev-unit">${d.units.map((u) => `<option value="${esc(u.unit)}" ${u.unit === d.unit ? 'selected' : ''}>${esc(BRAND_NAME[u.brand] || u.brand)}　${esc(u.name)}</option>`).join('')}</select></label>
        <label class="evr-selw"><span class="evr-sr">季度</span><select class="evr-sel" id="ev-quarter">${quarters.map((q) => `<option value="${q}" ${q === d.quarter ? 'selected' : ''}>${esc(qLabel(q))}</option>`).join('')}</select></label>
        <span class="evr-sp"></span>
        ${d.finalized ? '<span class="tag tag-ok">已定稿</span>' : '<span class="tag">未定稿</span>'}
        ${d.reopened ? '<span class="tag tag-warn" data-role="reopened-tag">解除公布中（主管可改、同仁暫時看不到）</span>' : (d.published ? '<span class="tag" data-role="published-tag">已公布</span>' : '')}
        <button type="button" class="btn btn-secondary evr-print" data-role="print">列印 PDF</button>
        ${d.canFinalize ? `<button type="button" class="btn ${d.finalized ? 'btn-secondary' : 'btn-primary'}" data-role="finalize"${d.finalizeBlocked ? ' disabled' : ''}>${d.finalized ? '重新定稿' : '定稿本季'}</button>${d.finalized ? '<button type="button" class="btn btn-secondary" data-role="unfinalize">解除定稿</button>' : ''}${d.published && !d.reopened ? '<button type="button" class="btn btn-secondary" data-role="reopen">解除公布</button>' : ''}` : ''}
      </div>
      ${d.canFinalize && d.finalizeBlocked ? `<p class="field-hint ev-noprint" data-role="finalize-blocked">${esc(d.finalizeBlocked)}</p>` : ''}
      ${reopenBanner}
      <div class="evr-sum">${cells}</div>
      <div class="evr-info ev-noprint"><span class="evr-i" aria-hidden="true">i</span><span class="evr-long">填寫期還沒到也可以先幫同仁打 KPI、寫回饋；10 號公布成績，公布後已有分數的人就不能再改分（要改請人資「解除公布」），KPI 還沒評完的人仍可補打，回饋仍可補寫。</span><span class="evr-short">${win ? esc(win.range) + ' 開放填寫，' : ''}可先打 KPI、寫回饋</span></div>
      ${winHidden ? '<p class="ev-note" data-role="window-hidden-note">填寫期間不顯示分數，6 號起可查看（這段期間只列誰送了、誰還沒送）。</p>' : ''}
      ${d.windowOpen ? `<div class="card ev-noprint"><div class="card-title">本季填寫進度</div>
        <p>互評還沒送：${notPeer.length ? esc(notPeer.join('、')) : '全部送出 ✓'}</p><p>自評還沒送：${notSelf.length ? esc(notSelf.join('、')) : '全部送出 ✓'}</p></div>` : ''}
      <div class="evr-card"><div class="evr-title-row">${esc(d.unitName)}　${esc(qLabel(d.quarter))}　總覽</div>
        <div class="table-wrap evr-wrap"><table class="table ev-table evr-table"><thead><tr><th>姓名</th><th>職稱</th><th class="num">態度</th><th class="num">表現</th><th class="num">自評</th><th class="num">管理分數</th><th class="num">獎懲</th><th class="num">總分</th><th class="num">評分人數</th><th><span class="evr-sr">操作</span></th></tr></thead><tbody>
        ${d.rows.map(rowHtml).join('')}
        </tbody></table></div></div>
      ${d.company.length ? `<div class="card"><div class="card-title">給公司的話（匿名）</div>${d.company.map((t) => `<div class="ev-msg">${esc(t)}</div>`).join('')}</div>` : ''}
      <div data-role="person"></div>`;

    el.querySelector('#ev-unit').addEventListener('change', (e) => { state.unit = e.target.value; state.emp = ''; load(); });
    el.querySelector('#ev-quarter').addEventListener('change', (e) => { state.quarter = e.target.value; state.emp = ''; load(); });
    el.querySelector('[data-role="print"]').addEventListener('click', () => {
      const t = document.title;
      const m = /^(\d{4})-Q([1-4])$/.exec(d.quarter);
      document.title = `${d.unitName}＿績效評核＿${m ? `${m[1]}年第${m[2]}季` : d.quarter}`;
      window.print();
      setTimeout(() => { document.title = t; }, 500);
    });
    const fin = el.querySelector('[data-role="finalize"]');
    if (fin) fin.addEventListener('click', async () => {
      if (d.finalizeBlocked) { ctx.ui.toast(d.finalizeBlocked, 'danger'); return; }
      if (!(await ctx.ui.confirm(`把 ${d.unitName} ${qLabel(d.quarter)} 的分數定稿？${d.reopened ? '定稿後會重新公布給同仁看。' : ''}`))) return;
      const stop = btnWaiting(fin, '定稿中');
      const res = await ctx.api.call('eval', 'evFinalize', { unit: d.unit, quarter: d.quarter });
      stop(true);
      if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); return; }
      const els = (res.data.elsewhere || []).map((x) => `${x.name}（${x.unitName}）`);
      // 第 4 輪 B4：沒有任何互評與自評、算不出實際分數的人略過（不寫空成績、原有定稿照留）
      const noScore = (res.data.noScore || []).map((x) => `${x.name}${x.kept ? '（沿用原定稿）' : ''}`);
      ctx.ui.toast(`已定稿 ${res.data.count} 人${res.data.kept ? `；${res.data.kept} 人沿用原定稿（已離職、調店或這次沒算到）` : ''}${res.data.skipped.length ? `；KPI 還沒評完、沒鎖：${res.data.skipped.join('、')}` : ''}${noScore.length ? `；沒有互評與自評、算不出分數、略過：${noScore.join('、')}` : ''}${els.length ? `；已在原店定稿、這店略過：${els.join('、')}（要改用這店算，先到原店解除定稿）` : ''}`, 'ok');
      load();
    });
    const unf = el.querySelector('[data-role="unfinalize"]');
    if (unf) unf.addEventListener('click', async () => {
      if (!(await ctx.ui.confirm('解除定稿後，分數會回到即時計算（改題目、改範本會影響這一季）。確定解除？'))) return;
      const stop = btnWaiting(unf, '解除中');
      const res = await ctx.api.call('eval', 'evUnfinalize', { unit: d.unit, quarter: d.quarter });
      stop(true);
      if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); return; }
      load();
    });
    const reo = el.querySelector('[data-role="reopen"]');
    if (reo) reo.addEventListener('click', async () => {
      if (!(await ctx.ui.confirm(`解除 ${d.unitName} ${qLabel(d.quarter)} 的公布？解除後主管可以改分、還沒定稿的同仁暫時看不到這一季；改完請按「定稿」重新公布。已定稿的人仍鎖住（要改他先解除定稿）。`))) return;
      const stop = btnWaiting(reo, '解除中');
      const res = await ctx.api.call('eval', 'evUnfinalize', { unit: d.unit, quarter: d.quarter, reopen: true });
      stop(true);
      if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); return; }
      load();
    });
    el.querySelectorAll('[data-role="open"],[data-role="open-act"]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); state.emp = a.dataset.emp; person(); }));
    if (state.emp) await person();
  }

  async function person() {
    const box = el.querySelector('[data-role="person"]');
    box.innerHTML = '<p class="ev-note">載入中…</p>';
    const r = await ctx.api.call('eval', 'evPersonDetail', { emp: state.emp, quarter: state.quarter });
    if (!alive) return;
    if (!r || !r.ok) { box.innerHTML = `<div class="card"><p>${esc(errText(r))}</p></div>`; return; }
    const p = r.data;
    const res = p.result;
    // supLock（fx1223 #2）：final 已定稿｜published 已公布（分數不能改、回饋可補寫）｜no_ratings 舊季沒評分（都不能存）
    const sl = p.supLock || (p.finalized ? 'final' : '');
    const editable = p.canManage && !sl;                                   // 分數（KPI、範本、加減分）
    const fbEditable = p.canManage && (sl === '' || sl === 'published');   // 回饋與加減分原因
    const lockTxt = { final: '這一季已定稿，要修改請人資先解除定稿。', published: '這一季成績已公布，分數不能再改（要改請人資在單位結果按「解除公布」）；回饋仍可補寫。', no_ratings: '這一季這位同仁沒有任何評分，不能打分或寫回饋。' }[sl];
    const lock = p.canManage ? (lockTxt ? `<p class="field-hint" data-role="sup-lock">${lockTxt}</p>` : '') : '<p class="field-hint">你可以查看，但不能替這位同仁打分。</p>';
    // 只有一位同事評時後端不回逐題（避免反推是誰給的分，審查 #4）
    const itemRows = (labels, vals) => (vals ? (labels || []).map((lb, i) => `<tr><td>${esc(lb)}</td><td class="num">${r1(vals[i])}</td></tr>`).join('')
      : (res && (res.itemsHidden || (res.peerCount !== undefined && res.peerCount < 2)) && labels && labels.length ? '<tr><td colspan="2" class="ev-note">評分人數不足（同事少於兩位；你自己也評的話不算在內），為了保護匿名不顯示逐題分數與自評星等</td></tr>' : ''));
    let html = `<div class="card" data-role="ev-detail"><div class="card-title">${esc(p.name)}　${esc(qLabel(p.quarter))}　明細</div>${lock}`;
    if (res && res.windowHidden) html += '<p class="ev-note" data-role="window-hidden-note">填寫期間不顯示分數，6 號起可查看。你仍可以先打 KPI、加減分、寫回饋。</p>';
    else if (res && res.kindOther) html += `<p class="field-hint" data-role="kind-other">有 ${esc(res.kindOther)} 份評分是用另一種身分（計時／正職）的題目評的，題目不同無法合併，這一季以多數那種身分計分、那幾份不計入。</p>`;
    if (res && res.windowHidden) {
      // 說明已在上面
    } else if (res && res.scoresHidden) {
      html += '<p class="ev-note" data-role="scores-hidden-note">評這位同仁的同事（不算你自己）少於 2 位；顯示分數就能推算出是誰給了幾分，所以這一季由互評算出的分數不顯示給你，要看請找人資。你仍可以打 KPI、加減分、寫回饋。</p>';
    } else if (res) {
      html += `<div class="table-wrap"><table class="table ev-table"><tbody>
        <tr class="sub"><td>職能態度（${res.attCount || 0} 人評，含自評）</td><td class="num">${r1(res.attitude)}</td></tr>${itemRows(res.attLabels, res.attItems)}
        ${p.kind === 'pt' ? `<tr class="sub"><td>職能表現</td><td class="num">${r1(res.performance)}</td></tr>${itemRows(res.perfLabels, res.perfItems)}` : `<tr class="sub"><td>職能表現（主管 KPI）</td><td class="num">${res.performance === null ? '未計' : r1(res.performance)}</td></tr>`}
        <tr class="grand"><td>實際分數${res.grade && p.kind === 'ft' ? `（${esc(res.grade)} 等）` : ''}</td><td class="num">${r1(res.total)}</td></tr></tbody></table></div>`;
    } else {
      html += '<p class="ev-note">這一季還沒有人評這位同仁。</p>';
    }
    if (p.newbie) html += `<p class="ev-note">入職考核（${esc(p.newbie.at)}）：${r1(p.newbie.total)} 分，不列入季分數。</p>`;
    html += '</div>';

    // KPI（正職）
    if (p.kind === 'ft') {
      html += `<div class="card"><div class="card-title">正職職能表現（KPI）</div>
        <div class="field"><label class="field-label" for="ev-tpl">範本</label><select class="input" id="ev-tpl" ${editable ? '' : 'disabled'}>${(p.tplTitles || []).map((t) => `<option value="${esc(t)}" ${t === p.tpl.title ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
        ${p.tpl.items.length ? `<div class="table-wrap"><table class="table ev-table"><thead><tr><th>項目</th><th>評等</th><th>實際值</th><th class="num">得分</th></tr></thead><tbody>
          ${p.tpl.items.map((it) => {
            const v = p.sup.kpi[it.key] || {};
            const opts = it.type === '執行力' ? ['', '完成', '未完成'] : ['', 'A', 'B', 'C', 'D'];
            const std = it.type === '技能' ? [it.a, it.b, it.c, it.d].map((s, i) => s ? `${'ABCD'[i]}：${esc(s)}` : '').filter(Boolean).join('　') : '';
            return `<tr data-role="kpi-row" data-key="${esc(it.key)}"><td>${esc(it.label)}（${it.weight} 分）${it.target ? `<div class="ev-note">🎯 ${esc(it.target)}</div>` : ''}${std ? `<div class="ev-note">${std}</div>` : ''}</td>
              <td><select class="input" data-f="sel" aria-label="${esc(it.label)} 評等" ${editable ? '' : 'disabled'}>${opts.map((o) => `<option value="${o}" ${o === (v.sel || '') ? 'selected' : ''}>${o || '未評'}</option>`).join('')}</select></td>
              <td><input class="input" data-f="actual" aria-label="${esc(it.label)} 實際值" value="${esc(v.actual || '')}" maxlength="200" ${editable ? '' : 'disabled'}></td>
              <td class="num" data-f="score">—</td></tr>`;
          }).join('')}
          <tr class="grand"><td colspan="3">合計（滿分 70）</td><td class="num" data-role="kpi-total">—</td></tr></tbody></table></div>` : '<p class="ev-note">這個範本還沒有項目，請人資到「題目設定」建立。</p>'}
        ${editable ? '<div class="btn-row"><button type="button" class="btn btn-primary" data-role="save-kpi">儲存 KPI 評分</button></div><p class="field-hint" data-role="kpi-msg"></p>' : ''}</div>`;
    }
    html += `<div class="card"><div class="card-title">主管加減分與回饋</div>
      <div class="ev-grid2">
        <div class="field"><label class="field-label" for="ev-adj-att">態度加減分</label><input class="input" id="ev-adj-att" type="number" step="0.5" value="${p.sup.adjAtt}" ${editable ? '' : 'disabled'}></div>
        <div class="field"><label class="field-label" for="ev-adj-perf">表現加減分</label><input class="input" id="ev-adj-perf" type="number" step="0.5" value="${p.sup.adjPerf}" ${editable ? '' : 'disabled'}></div>
      </div>
      <p class="field-hint">加減分後的實際分數封在 0～100 分。</p>
      <div class="field"><label class="field-label" for="ev-adj-reason">加減分原因（同仁看不到）</label><input class="input" id="ev-adj-reason" maxlength="500" value="${esc(p.sup.adjReason)}" ${fbEditable ? '' : 'disabled'}></div>
      <div class="field"><label class="field-label" for="ev-feedback">給同仁的回饋（會出現在他的「我的成績」）</label><textarea class="input" id="ev-feedback" rows="3" maxlength="2000" ${fbEditable ? '' : 'disabled'}>${esc(p.sup.feedback)}</textarea></div>
      ${fbEditable ? `<div class="btn-row"><button type="button" class="btn btn-primary" data-role="save-sup">${editable ? '儲存加減分與回饋' : '儲存回饋'}</button></div><p class="field-hint" data-role="sup-msg"></p>` : ''}</div>`;
    box.innerHTML = html;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });

    const kpiRows = Array.from(box.querySelectorAll('[data-role="kpi-row"]'));
    const collectKpi = () => {
      const o = {};
      kpiRows.forEach((tr) => { o[tr.dataset.key] = { sel: tr.querySelector('[data-f="sel"]').value, actual: tr.querySelector('[data-f="actual"]').value }; });
      return o;
    };
    const paintKpi = () => {
      if (!p.tpl || !p.tpl.items.length) return;
      const sel = collectKpi();
      kpiRows.forEach((tr) => {
        const it = p.tpl.items.find((x) => x.key === tr.dataset.key);
        const s = evKpiItemScore(it, sel[it.key].sel);
        tr.querySelector('[data-f="score"]').textContent = s === null ? '—' : r1(s);
      });
      const t = evKpiTotal(p.tpl.items, sel);
      const tot = box.querySelector('[data-role="kpi-total"]');
      if (tot) tot.textContent = t === null ? '未評完' : r1(t);
    };
    kpiRows.forEach((tr) => tr.querySelector('[data-f="sel"]').addEventListener('change', paintKpi));
    paintKpi();

    const tplSel = box.querySelector('#ev-tpl');
    if (tplSel && editable) tplSel.addEventListener('change', async () => {
      const res2 = await ctx.api.call('eval', 'evSupSave', { emp: p.emp, quarter: p.quarter, tpl_title: tplSel.value });
      if (!res2 || !res2.ok) { ctx.ui.toast(errText(res2), 'danger'); return; }
      person();
    });
    async function save(btn, msgEl, payload) {
      const stop = btnWaiting(btn, '儲存中');
      const res2 = await ctx.api.call('eval', 'evSupSave', Object.assign({ emp: p.emp, quarter: p.quarter }, payload));
      stop(true);
      if (!alive) return;
      if (!res2 || !res2.ok) { msgEl.textContent = '儲存失敗：' + errText(res2); return; }
      try { await load(); } catch (e) { /* 畫面更新失敗不影響已存 */ }
      const m = el.querySelector(`[data-role="${msgEl.dataset.role}"]`);
      if (m) m.textContent = '✅ 已儲存';
    }
    const sk = box.querySelector('[data-role="save-kpi"]');
    if (sk) sk.addEventListener('click', () => save(sk, box.querySelector('[data-role="kpi-msg"]'), { kpi: collectKpi() }));
    const ss = box.querySelector('[data-role="save-sup"]');
    // 公布後只送回饋與原因（分數欄位不送，後端也會擋改分）
    if (ss) ss.addEventListener('click', () => save(ss, box.querySelector('[data-role="sup-msg"]'), Object.assign(editable ? {
      adj_att: Number(box.querySelector('#ev-adj-att').value || 0), adj_perf: Number(box.querySelector('#ev-adj-perf').value || 0) } : {}, {
      adj_reason: box.querySelector('#ev-adj-reason').value, feedback: box.querySelector('#ev-feedback').value
    })));
  }

  load();
  return () => { alive = false; };
}
