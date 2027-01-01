/**
 * modules/eng-shared/ext-launch.js — 第二～四批的「上線準備」卡：版面與字照第一批的 launch.js，差別只有參數化 feature（repair／fee／equip）。
 * 只有系統管理者（engExtMe.isAdmin）看得到。上線當天主管用手機照著按：①看現在是測試還是正式 ②清除測試資料（要再輸入一次確認字樣，可以復原）
 * ③開始正式使用（還有測試資料就擋）。live 之後兩顆按鈕收起來，只留「已於 M/D 開始正式使用」＋一句工程部同仁看不看得到
 * （入口已開放的功能列在 OPENED；還沒開放的請他通知資訊部打開）。
 * 每一步都是後端執行（engExtPurge／engExtGoLive），這裡只負責講白話。
 */
'use strict';

import * as U from './ui.js';
import * as Api from './ext-api.js';

export const PURGE_WORD = '清除測試資料';
export const LIVE_WORD = '開始正式使用';
const NAMES = {
  eng_vendors: '廠商', eng_repairs: '報修單', eng_events: '處理紀錄', eng_prices: '單價', eng_fees: '費用', eng_stmts: '對帳單',
  eng_equip: '設備', eng_files: '檔案'
};
const FEAT_NAMES = { equip: { eng_events: '保養紀錄' } };
const KEY = 'eng.fpurge.';
/** 入口（manifest 的 GATE）已開給工程部的功能；開放下一個功能時，跟它的 manifest 一起改 */
const OPENED = ['repair', 'fee', 'equip'];

const store = () => { try { return window.sessionStorage; } catch (_) { return null; } };
const last = (feat) => { const s = store(); try { return s ? JSON.parse(s.getItem(KEY + feat) || 'null') : null; } catch (_) { return null; } };
const setLast = (feat, o) => { const s = store(); if (!s) return; try { if (o) s.setItem(KEY + feat, JSON.stringify(o)); else s.removeItem(KEY + feat); } catch (_) { /* 沒關係 */ } };
export const countsText = (feat, c) => {
  const parts = Object.keys(c || {}).map((k) => `${((FEAT_NAMES[feat] || {})[k]) || NAMES[k] || k} ${c[k]} 筆`);
  return parts.length ? parts.join('、') : '沒有任何測試資料';
};

/**
 * 每個功能「清除測試資料」實際會清掉哪些，用白話寫給按的人看。範圍以後端 EngExt.gs 的 ENG_EXT_FEATURES（purge 的表、bound 的檔案）為準，
 * tables 給測試逐表對照：後端改了清除範圍，這裡沒跟著改測試會紅。
 */
export const PURGE_SCOPE = {
  repair: { tables: ['eng_vendors', 'eng_repairs', 'eng_events'], gone: '廠商、報修單、報修的處理紀錄與備註、廠商報價，以及這些資料附的照片、影片和檔案', keep: '專長類別與提醒天數的設定、其他功能的資料' },
  fee: { tables: ['eng_prices', 'eng_fees', 'eng_stmts'], gone: '單價表（先建好的品項也會清掉）、費用、對帳單，以及費用附的原始報價單和簽回報價單', keep: '付款期限天數的設定、其他功能的資料' },
  equip: { tables: ['eng_equip', 'eng_events'], gone: '設備清冊裡的設備、保養紀錄，以及這些資料附的照片', keep: '設備類別與提醒天數的設定、廠商和報修單、其他功能的資料' }
};
const scopeHtml = (feat) => {
  const s = PURGE_SCOPE[feat];
  return s ? `<p class="eng-scope"><b>清除測試資料會清掉：</b>${s.gone}。</p><p class="eng-scope"><b>不會清：</b>${s.keep}。</p>` : '';
};

/** 提示條：這個功能還在測試階段時，每一頁、每個身分都看得到 */
export const testBanner = (v) => (v && v.open !== false && !v.live ? '<p class="eng-test" role="status">測試中：現在輸入的資料之後會清掉</p>' : '');

/** 上線準備那一塊；不是系統管理者回空字串。st.msg 是上一個動作的結果；v＝Api.viewerOf 的結果 */
export function panel(v, st, feat) {
  if (!v || !v.isAdmin) return '';
  const head = U.cardHead('上線準備', '只有系統管理者看得到');
  if (v.live) {
    const d = v.liveAt && /^\d{4}-\d\d-\d\d$/.test(v.liveAt) ? `已於 ${Number(v.liveAt.slice(5, 7))}/${Number(v.liveAt.slice(8, 10))} 開始正式使用` : '已正式使用中';
    const who = OPENED.includes(feat) ? '工程部同仁現在看得到、也能用這個功能。' : '要讓工程部同仁看到這個功能，請通知資訊部打開。';
    return U.card(head + `<div class="eng-pad eng-launch"><p><b>${d}</b></p><p class="eng-ln">清除測試資料與開始正式使用的按鈕已經收起來了，之後輸入的都是正式資料。</p><p class="eng-ln">${who}</p></div>`);
  }
  const lb = last(feat);
  // 預設收合；按過裡面的鈕（或有上一步的結果要看）才維持打開，不然重畫後結果會看不到
  const open = st && (st.open || st.msg) ? ' open' : '';
  const toggle = U.cardHead(`<span class="eng-launch-chev">${U.icon.chevron}</span><span>上線準備</span>`, '只有系統管理者看得到');
  return U.card(`<details class="eng-launch-d"${open}><summary>${toggle}</summary><div class="eng-pad eng-launch" data-launch>
    <p><b>現在是測試階段</b>：輸入的資料之後會清掉。上線當天照下面兩步按：先清掉測試資料，再開始正式使用。</p>
    ${scopeHtml(feat)}
    ${st && st.msg ? U.note(U.esc(st.msg), st.bad ? 'bad' : '') : ''}
    ${U.field('第一步　清除測試資料', U.input('purgeConfirm', { placeholder: `輸入「${PURGE_WORD}」` }), `為了防止按錯，要再輸入一次「${PURGE_WORD}」。清掉之後如果發現清錯了，可以按「復原這次清除」`)}
    ${U.btn('清除測試資料', 'live-purge', { kind: 'danger', block: true })}
    ${lb && lb.batch ? `<p class="eng-ln">上一次清掉了：${U.esc(countsText(feat, lb.purged))}</p>${U.btn('復原這次清除', 'live-undo', { kind: 'secondary', block: true, attrs: { 'data-batch': lb.batch } })}` : ''}
    ${U.field('第二步　開始正式使用', U.input('goConfirm', { placeholder: `輸入「${LIVE_WORD}」` }), '還有測試資料沒清掉的話會擋下來。')}
    ${U.note('開始之後就不能再清除、也不能復原。', 'bad')}
    ${U.btn('開始正式使用', 'live-go', { kind: 'danger', block: true })}
  </div></details>`);
}

/** 按鈕處理；回 true 代表有處理。env：{ st, busy, confirm, rerender, reboot, feat } */
export async function on(act, el, env) {
  if (act !== 'live-purge' && act !== 'live-undo' && act !== 'live-go') return false;
  if (env.busy) return true;
  env.st.open = true;   // 正在用這一塊：重畫後維持打開
  const feat = env.feat;
  const box = el.closest('[data-launch]');
  const val = (name) => { const i = box && box.querySelector(`[name="${name}"]`); return i ? String(i.value || '').trim() : ''; };
  const done = (msg, bad) => { env.st.msg = msg; env.st.bad = !!bad; env.rerender(); return true; };
  if (act === 'live-purge') {
    if (val('purgeConfirm') !== PURGE_WORD) return done(`要先在上面那一格輸入「${PURGE_WORD}」才能清除`, true);
    if (!(await env.confirm('真的要清掉所有測試資料嗎？清完還可以按「復原這次清除」救回來。'))) return true;
    env.busy = true; el.disabled = true;
    const r = await Api.purge(feat, PURGE_WORD);
    env.busy = false;
    if (r.ok) { setLast(feat, { batch: r.data.batch, purged: r.data.purged || {} }); return done(`清好了：${countsText(feat, r.data.purged)}`, false); }
    return done(r.error, true);
  }
  if (act === 'live-undo') {
    env.busy = true; el.disabled = true;
    const r = await Api.undoPurge(feat, el.getAttribute('data-batch'));
    env.busy = false;
    if (r.ok) { setLast(feat, null); return done(`已復原：${countsText(feat, r.data.restored)}`, false); }
    return done(r.error, true);
  }
  if (val('goConfirm') !== LIVE_WORD) return done(`要先在上面那一格輸入「${LIVE_WORD}」才能開始`, true);
  if (!(await env.confirm('開始正式使用之後，不能再清除測試資料。確定嗎？'))) return true;
  env.busy = true; el.disabled = true;
  const r = await Api.goLive(feat, LIVE_WORD);
  env.busy = false;
  if (r.ok) { setLast(feat, null); env.st.msg = ''; await env.reboot(); return true; }
  // test_rows_left：後端附各表剩幾筆，講出來讓主管知道還要清什麼
  if (r.code === 'test_rows_left' && r.data && r.data.tables) return done(`${r.error}（${countsText(feat, r.data.tables)}）`, true);
  return done(r.error, true);
}
