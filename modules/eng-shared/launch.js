/**
 * modules/eng-shared/launch.js — 「上線準備」：只有系統管理者（engMe.isAdmin）在專案清單最下面看得到。
 * 上線當天主管用手機照著按：①看現在是測試還是正式 ②清除測試資料（要再輸入一次確認字樣，可以復原） ③開始正式使用（還有測試資料就擋）。
 * live 之後清除與開始的按鈕都收起來，只留「已正式使用」。每一步都是後端執行（engPurgeTest／engGoLive），這裡只負責講白話。
 */
'use strict';

import * as U from './ui.js';
import * as Store from './store.js';

const PURGE_WORD = '清除測試資料';
const LIVE_WORD = '開始正式使用';
const NAMES = { eng_projects: '專案', eng_todos: '待辦', eng_changes: '變更單', eng_bills: '請款', eng_diary: '日誌', eng_hv_items: '點交項目', eng_defects: '缺失', eng_docs: '圖面', eng_files: '檔案' };
const KEY = 'eng.purge';

const store = () => { try { return window.sessionStorage; } catch (_) { return null; } };
const last = () => { const s = store(); try { return s ? JSON.parse(s.getItem(KEY) || 'null') : null; } catch (_) { return null; } };
const setLast = (o) => { const s = store(); if (!s) return; try { if (o) s.setItem(KEY, JSON.stringify(o)); else s.removeItem(KEY); } catch (_) { /* 沒關係 */ } };
const countsText = (c) => {
  const parts = Object.keys(c || {}).map((k) => `${NAMES[k] || k} ${c[k]} 筆`);
  return parts.length ? parts.join('、') : '沒有任何測試資料';
};

/** 提示條：測試階段每一頁、每個身分都看得到 */
export const testBanner = (v) => (v && !v.live ? '<p class="eng-test" role="status">測試中：現在輸入的資料之後會清掉</p>' : '');

/** 上線準備那一塊；不是系統管理者回空字串。st.msg 是上一個動作的結果 */
export function panel(v, st) {
  if (!v || !v.isAdmin) return '';
  if (v.live) {
    return U.card(U.cardHead('上線準備', '只有系統管理者看得到') + `<div class="eng-pad eng-launch"><p><b>${v.liveAt && /^\d{4}-\d\d-\d\d$/.test(v.liveAt) ? `已於 ${Number(v.liveAt.slice(5, 7))}/${Number(v.liveAt.slice(8, 10))} 開始正式使用` : '已正式使用中'}</b></p><p class="eng-ln">清除測試資料與開始正式使用的按鈕已經收起來了，之後輸入的都是正式資料。</p></div>`);
  }
  const lb = last();
  return U.card(U.cardHead('上線準備', '只有系統管理者看得到') + `<div class="eng-pad eng-launch" data-launch>
    <p><b>現在是測試階段</b>：輸入的資料之後會清掉。上線當天照下面兩步按：先清掉測試資料，再開始正式使用。</p>
    ${st.msg ? U.note(U.esc(st.msg), st.bad ? 'bad' : '') : ''}
    ${U.field('第一步　清除測試資料', U.input('purgeConfirm', { placeholder: `輸入「${PURGE_WORD}」` }), `為了防止按錯，要再輸入一次「${PURGE_WORD}」。清掉之後如果發現清錯了，可以按「復原這次清除」`)}
    ${U.btn('清除測試資料', 'live-purge', { kind: 'danger', block: true })}
    ${lb && lb.batch ? `<p class="eng-ln">上一次清掉了：${U.esc(countsText(lb.purged))}</p>${U.btn('復原這次清除', 'live-undo', { kind: 'secondary', block: true, attrs: { 'data-batch': lb.batch } })}` : ''}
    ${U.field('第二步　開始正式使用', U.input('goConfirm', { placeholder: `輸入「${LIVE_WORD}」` }), `還有測試資料沒清掉的話會擋下來。開始之後就不能再清除、也不能復原。`)}
    ${U.btn('開始正式使用', 'live-go', { kind: 'primary', block: true })}
  </div>`);
}

/** 按鈕處理；回 true 代表有處理 */
export async function on(act, el, env) {
  if (act !== 'live-purge' && act !== 'live-undo' && act !== 'live-go') return false;
  if (env.busy) return true;
  const box = el.closest('[data-launch]');
  const val = (name) => { const i = box && box.querySelector(`[name="${name}"]`); return i ? String(i.value || '').trim() : ''; };
  const done = (msg, bad) => { env.st.msg = msg; env.st.bad = !!bad; env.rerender(); };
  if (act === 'live-purge') {
    if (val('purgeConfirm') !== PURGE_WORD) { env.st.msg = `要先在上面那一格輸入「${PURGE_WORD}」才能清除`; env.st.bad = true; env.rerender(); return true; }
    if (!(await env.confirm('真的要清掉所有測試資料嗎？清完還可以按「復原這次清除」救回來。'))) return true;
    env.busy = true; el.disabled = true;
    const r = await Store.purgeTest(PURGE_WORD);
    env.busy = false;
    if (r.ok) { setLast({ batch: r.data.batch, purged: r.data.purged || {} }); return done(`清好了：${countsText(r.data.purged)}`, false), true; }
    return done(r.error, true), true;
  }
  if (act === 'live-undo') {
    env.busy = true; el.disabled = true;
    const r = await Store.undoPurge(el.getAttribute('data-batch'));
    env.busy = false;
    if (r.ok) { setLast(null); return done(`已復原：${countsText(r.data.restored)}`, false), true; }
    return done(r.error, true), true;
  }
  if (val('goConfirm') !== LIVE_WORD) { env.st.msg = `要先在上面那一格輸入「${LIVE_WORD}」才能開始`; env.st.bad = true; env.rerender(); return true; }
  if (!(await env.confirm('開始正式使用之後，不能再清除測試資料。確定嗎？'))) return true;
  env.busy = true; el.disabled = true;
  const r = await Store.goLive(LIVE_WORD);
  env.busy = false;
  if (r.ok) { setLast(null); env.st.msg = ''; await env.reboot(); return true; }
  return done(r.code === 'test_rows_left' ? r.error : r.error, true), true;
}
