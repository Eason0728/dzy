/**
 * modules/eng-shared/ext-form.js — 第三、四批共用的「整頁表單外殼」（第二批的 eng-repair/forms.js 內有一份寫死 'rp' 與自己的表單表，那一檔不改，這裡是可帶參數的版本）。
 * 一頁表單＝返回列＋標題＋欄位（卡片）＋固定在底部的存檔列（左邊一句還缺什麼）。網址是 ?form=名稱&…，瀏覽器／手機的上一頁就是返回。
 * 做法跟第二批一樣：
 *  - 打過的字每次輸入都存進草稿（draft.js：sessionStorage），按返回、切到別頁、重新整理再回來都還在；存檔成功或按「放棄」才清掉。
 *    新增：內容跟「剛畫好時的樣子」一樣（而且沒有上傳檔案）就不存草稿（預填的日期不會變成舊草稿）。
 *  - 送出中按鈕停用、寫「存檔中…」，連點只送一次；新增類的編號跟著草稿存，斷線重按用同一個編號。
 *  - 後端回錯帶 field（或能從錯誤碼猜出是哪一格）→ 那一格紅框＋一行白話，游標放進去；後端明確說不行（不是斷線）→ req_id 換新的；
 *    conflict／reloadOn 裡的碼 → 把手上打的存起來、重畫成最新的、打的字不動。
 *  - 試跑模式（?dryrun=1）：平台攔下寫入，講「試跑模式：這次沒有真的存下去」，不清草稿。
 * 表單定義（def）的欄位：view、load(env)、title(env,data)、okLabel(env,data)、back(env,data)→{params,view?}、backText(env,data)、html(env,data)、
 *   initial(env,data)、missing(vals,data,up,box,env)→'還缺什麼'或''、submit(vals,env,data,up,h)→寫入結果、done(res,env,data,vals)→{toast,params?,view?}；
 *   選用：ask（二次確認的字；可以是字串，或 (env,data,vals)=>字串）、reloadOn[錯誤碼]、restore(box,values,data,env)（還原草稿前先把動態列補齊）、
 *   wire(box,{env,data,change,say})（接上動態行為；可回傳清理函式）、fieldName(field,res)→畫面上欄位名、
 *   missingAt(vals,data,up,box,env)→'要標紅框的欄位名'或''（前端必填檢查標在欄位上；用 rules() 一次產出 missing＋missingAt；沒給就只在底部講）。
 *   missingAll(同上)→全部缺的清單（用 rulesAll() 產出；缺兩項以上時一次列完、每一格都標）。
 */
'use strict';

import * as U from './ui.js';
import * as C from './calc.js';
import * as Draft from './draft.js';
import * as Up from './uploader.js';
import * as Pick from './ext-pick.js';
import * as Api from './ext-api.js';

const E = U.esc;

/** 把後端回的錯誤標在對應欄位：找得到回 true（欄位紅框＋一行白話＋游標），找不到回 false（只在底部那句講）。keep＝保留已經標好的（一次標多格用） */
export function markField(box, name, message, keep) {
  if (!keep) {
    box.querySelectorAll('.eng-field.is-err').forEach((f) => f.classList.remove('is-err'));
    box.querySelectorAll('.eng-field-e').forEach((p) => p.remove());
  }
  if (!name) return false;
  const sel = `[name="${name}"], .eng-chips[data-name="${name}"], .eng-up[data-name="${name}"], [data-field="${name}"]`;
  let el = null;
  try { el = box.querySelector(sel); } catch (_) { el = null; }       // 欄位名帶了怪字元＝找不到那一格，只講底部那一句
  const fld = el && el.closest ? el.closest('.eng-field') : null;
  if (!fld) return false;
  fld.classList.add('is-err');
  const p = document.createElement('p');
  p.className = 'eng-field-e';
  p.setAttribute('role', 'alert');
  p.textContent = message;
  fld.appendChild(p);
  try { if (el.focus && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) el.focus(); (fld.scrollIntoView || (() => {})).call(fld, { block: 'center' }); } catch (_) { /* 沒有畫面環境 */ }
  return true;
}

/**
 * 「還缺什麼」的規則寫成一支函式：缺的話回 [白話, 欄位名]（欄位名＝畫面上那一格的 name、chips／上傳框的 data-name，或 data-field；沒有對應欄位就只給白話），齊了回 null／空。
 * 同一份規則拿出兩個東西：missing（只要白話，底部那一句）與 missingAt（要標紅框的那一格）。用法：{ ...rules((v, d, up, box, env) => (!v.x ? ['還沒填 x', 'x'] : null)) }。
 */
export const rules = (fn) => ({
  missing: (...a) => { const r = fn(...a); return r ? r[0] : ''; },
  missingAt: (...a) => { const r = fn(...a); return r && r[1] ? r[1] : ''; }
});
/**
 * 跟 rules 一樣，但規則回「全部缺的」[[白話, 欄位名, 短名], …]（沒缺＝空陣列）。第一項就是 missing／missingAt 講的那一個；
 * 缺兩項以上時，外殼在底部一次列出短名，按存檔時每一格都標紅框。
 */
export const rulesAll = (fn) => Object.assign(rules((...a) => fn(...a)[0] || null), { missingAll: (...a) => fn(...a) });
/** 底部那一句：一次列出缺的全部（短名） */
export const gapText = (list) => `還有 ${list.length} 項沒填好：${list.map((x) => x[2] || x[0]).join('、')}`;

/** 一次只送一個：busy 期間再按不會再送。run(fn) 回 fn 的結果；送出中再呼叫回 { ok:false, busy:true }；fn 丟錯當成斷線 */
export function guard() {
  let busy = false;
  return {
    get busy() { return busy; },
    async run(fn) {
      if (busy) return { ok: false, busy: true };
      busy = true;
      try { return await fn(); } catch (_) { return { ok: false, network: true, error: Api.EXT_ERR.network }; } finally { busy = false; }
    }
  };
}

const goParams = (b) => Object.assign({}, b.params, b.view ? { _view: b.view } : {});
const upMessage = (up) => (up.busy ? '檔案上傳中，等一下…' : up.fail ? `第 ${up.failIdx.join('、')} 個沒傳上去：點「重傳這張」，或移除它` : '');

/**
 * 造一個 page(env)：FORMS 是這個模組的表單表，prefix 是草稿鍵的字首（例 'fe'）。
 * page(env) 回 { html, after(host, env) }；找不到的表單／資料回一頁說明。
 */
export function makeFormPage(FORMS, prefix) {
  const flash = new Map();        // 重畫之後要補講的一句話（key → 文字）
  const keyOf = (env) => {
    const u = (env.ctx && env.ctx.user && (env.ctx.user.id || env.ctx.user.name)) || '';
    const p = env.params;
    return [prefix, p.form, u, p.id || '', p.to || '', p.q || '', p.v || ''].join(':');
  };

  return async function page(env) {
    const def = FORMS[env.params.form];
    const back0 = (b) => U.backRow(b.text, C.goAttr(goParams(b)));   // backText 回來的字已經跳脫過
    if (!def) return { html: back0({ text: '回上一頁', params: {} }) + U.empty('找不到這張表單', ''), after: () => () => {} };
    const data = await def.load(env);
    if (data == null) {
      return { html: back0({ text: '回上一頁', params: {} }) + U.empty('找不到要改的東西', '可能已經被改掉、作廢了，回上一頁看看'), after: () => () => {} };
    }
    const b = def.back(env, data);
    const html = back0({ text: def.backText(env, data), params: b.params, view: b.view })
      + U.pageTitle(E(def.title(env, data)))
      + `<div class="eng-stack eng-fbody" data-form="${E(env.params.form)}">`
      + `<p class="eng-note eng-draft" hidden>上次沒填完的字幫你留著，接著填就好。</p>`
      + def.html(env, data)
      + `<div class="eng-end">${U.link('放棄，不存了', 'form-discard')}</div>`
      + `</div>`
      + U.footerBar('', U.btn(E(def.okLabel(env, data)), 'form-ok', { kind: 'primary' }));

    const after = (host) => {
      const box = host.querySelector('.eng-fbody');
      const note = host.querySelector('.eng-foot-n');
      const okBtn = host.querySelector('[data-act="form-ok"]');
      const key = keyOf(env);
      const meta = Draft.meta(key);
      const h = {
        id: (pfx) => { meta.ids = meta.ids || {}; if (!meta.ids[pfx]) { meta.ids[pfx] = Api.newId(pfx); Draft.saveMeta(key, meta); } return meta.ids[pfx]; },
        get reqId() { if (!meta.reqId) { meta.reqId = Api.newReq(); Draft.saveMeta(key, meta); } return meta.reqId; }
      };
      const sendG = guard();
      let closed = false;
      let baseline = '';
      const label = okBtn.textContent;
      const vals = () => U.read(box);
      const miss = () => { const up = Up.status(box); return upMessage(up) || def.missing(vals(), data, up, box, env) || ''; };
      /** 缺兩項以上才回清單（上傳中／上傳失敗時只講上傳的事，跟以前一樣） */
      const gaps = () => {
        const up = Up.status(box);
        if (upMessage(up) || !def.missingAll) return [];
        const list = def.missingAll(vals(), data, up, box, env);
        return list.length > 1 ? list : [];
      };
      const say = (text, bad) => { note.textContent = text; note.classList.toggle('is-bad', bad !== false); };
      const wds = () => box.querySelectorAll('[data-wd]').forEach((p) => { const i = box.querySelector(`[name="${p.getAttribute('data-wd')}"]`); p.textContent = i && i.value ? C.dw(i.value) : ''; });
      const refresh = () => {
        if (closed) return;
        const m = miss();
        const list = m ? gaps() : [];
        note.classList.remove('is-bad');
        note.textContent = list.length ? gapText(list) : (m || '');
        okBtn.classList.toggle('btn-primary', !m);
        okBtn.classList.toggle('btn-secondary', !!m);
        wds();
      };
      const onChange = () => {
        if (closed) return;
        box.querySelectorAll('.eng-field.is-err').forEach((f) => f.classList.remove('is-err'));
        box.querySelectorAll('.eng-field-e').forEach((p) => p.remove());
        const ups = Up.snapshot(box);
        const same = JSON.stringify(vals()) === baseline && !Draft.hasContent({ values: {}, uploads: ups });
        if (same) { const m = Draft.meta(key); Draft.clear(key); Draft.saveMeta(key, m); }      // 跟剛畫好時一樣：不留草稿
        else Draft.save(key, { values: vals(), uploads: ups });
        refresh();
      };

      U.wireForm(box);
      Pick.wirePick(box);
      box.querySelectorAll('.eng-up[data-name]').forEach((w) => Up.mount(w, onChange, (name, why) => { refresh(); say(`「${name}」${why}`); }));
      U.fill(box, def.initial(env, data));
      Pick.applyPick(box);
      baseline = JSON.stringify(vals());          // 剛畫好時的樣子（還沒還原草稿）
      const saved = Draft.load(key);
      if (saved && Draft.hasContent(saved)) {
        if (def.restore) def.restore(box, saved.values || {}, data, env);
        U.fill(box, saved.values);
        Up.restore(box, saved.uploads);
        Pick.applyPick(box);
        box.querySelector('.eng-draft').hidden = false;
      }
      let stopWire = null;
      if (def.wire) stopWire = def.wire(box, { env, data, change: onChange, say, refresh });
      refresh();
      if (flash.has(key)) { say(flash.get(key)); flash.delete(key); }
      box.addEventListener('input', onChange);
      box.addEventListener('change', onChange);
      box.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.eng-chip, .eng-seg-b')) onChange(); });

      const leave = (to) => env.nav(to.params || {}, to.view);
      const attempt = async () => {
        if (sendG.busy) return;                       // 送出中：再按沒有用（也不動按鈕的樣子）
        const m = miss();
        if (m) {   // 前端自己的必填檢查：跟後端回錯同一條路——def.missingAt 給得出欄位就紅框＋欄位下一行白話＋捲到那一格；沒有 missingAt（舊的表單）或對不到才只講底部那一句
          const list = gaps();
          if (list.length) {   // 缺好幾項：每一格都標，倒著標讓畫面最後停在第一個缺的那一格
            say(gapText(list));
            for (let i = list.length - 1; i >= 0; i -= 1) markField(box, list[i][1], list[i][0], i !== list.length - 1);
            return;
          }
          say(m);
          const at = !upMessage(Up.status(box)) && def.missingAt ? def.missingAt(vals(), data, Up.status(box), box, env) : '';
          if (at) markField(box, at, m);
          return;
        }
        const sent = vals();
        const askText = typeof def.ask === 'function' ? def.ask(env, data, sent) : def.ask;
        if (askText && !(await env.confirm(askText))) return;
        okBtn.disabled = true; okBtn.textContent = '存檔中…';
        const res = await sendG.run(() => def.submit(sent, env, data, Up.status(box), h));
        okBtn.disabled = false; okBtn.textContent = label;
        if (res && res.ok) {
          closed = true;
          Draft.clear(key);
          const to = def.done(res, env, data, sent);
          env.toast(to.toast || '存好了', 'ok');
          leave(to.params || to.view ? to : b);
          return;
        }
        const r = res || { error: Api.EXT_ERR.network, network: true };
        if (r.dryrun) { env.toast('試跑模式：這次沒有真的存下去', 'info'); say('試跑模式：這次沒有真的存下去', false); return; }
        if (r.network) { say(r.error || Api.EXT_ERR.network); return; }   // 斷線：打的字都在，重按用同一個 req_id
        delete meta.reqId; Draft.saveMeta(key, meta);                       // 後端明確說不行：下一次是新的一次嘗試
        if (r.conflict || (def.reloadOn || []).includes(r.code)) {
          Draft.save(key, { values: vals(), uploads: Up.snapshot(box) });   // 手上打的字存起來，重畫成最新的
          flash.set(key, r.conflict ? `${r.error}（你打的字都還在，看一下再按一次）` : r.error);
          closed = true;
          env.rerender();
          return;
        }
        const raw = r.field || r.guess || '';
        const field = def.fieldName ? def.fieldName(raw, r) : raw;
        const shown = markField(box, field, r.error);
        say(shown ? `${r.error}（看上面紅框的那一格）` : r.error);
      };
      const onClick = async (e) => {
        const a = e.target.closest ? e.target.closest('[data-act]') : null;
        if (!a || !host.contains(a)) return;
        const act = a.getAttribute('data-act');
        if (act === 'form-ok') { e.preventDefault(); await attempt(); }
        else if (act === 'form-nav') {   // 去別的頁：先把現在填的存進草稿（有改過才存），回來還在
          e.preventDefault();
          if (sendG.busy) return;
          if (JSON.stringify(vals()) !== baseline || Draft.hasContent({ values: {}, uploads: Up.snapshot(box) })) Draft.save(key, { values: vals(), uploads: Up.snapshot(box) });
          let prm = {};
          try { prm = JSON.parse(a.getAttribute('data-go') || '{}'); } catch (_) { prm = {}; }
          const view = prm._view; delete prm._view;
          env.nav(prm, view);
        } else if (act === 'form-discard') {
          e.preventDefault();
          if (sendG.busy) return;
          // 什麼都沒改、也沒附檔：直接返回，不問
          const touched = JSON.stringify(vals()) !== baseline || Draft.hasContent({ values: {}, uploads: Up.snapshot(box) });
          if (touched && !(await env.confirm('不存了嗎？剛填的會全部清掉。'))) return;
          closed = true;
          Draft.clear(key);
          leave(b);
        }
      };
      host.addEventListener('click', onClick);
      return () => { closed = true; host.removeEventListener('click', onClick); if (typeof stopWire === 'function') stopWire(); };
    };
    return { html, after };
  };
}
