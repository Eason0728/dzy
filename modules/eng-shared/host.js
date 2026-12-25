/**
 * modules/eng-shared/host.js — 兩個模組（新店工程、文件圖面）共用的「開門」：讀 engMe、決定要畫哪一種空狀態、
 * 做出畫面用的 env（換頁、提示、送出動作、開檔案）、畫完之後接上圖片與清理。
 *  - 送出動作（env.run）：同一個動作送出中不能再按；失敗的 req_id 留著，網路斷線重按用同一個；成功用後端回傳的 project 重畫。
 *  - 試跑模式：平台攔下寫入時，講「試跑模式，沒有真的存」，不重畫。
 */
'use strict';

import * as U from './ui.js';
import * as Store from './store.js';
import * as F from './files.js';
import { testBanner } from './launch.js';

/** boot 失敗時的整頁：沒開放／沒權限／讀不到 */
export function bootFail(b) {
  if (b.state === 'not_inited') return U.empty('還沒開放', b.admin ? '初始化沒有成功，請稍後再按一次重試' : '這個功能還在準備中，開放之後會通知你', b.admin ? U.btn('再試一次', 'retry', { kind: 'primary' }) : '');
  if (b.state === 'forbidden') return U.empty('你沒有這個功能的權限', '需要的話請找系統管理者開');
  return U.empty('讀不到資料', b.error || '網路不穩，稍後再試一次', U.btn('再試一次', 'retry', { kind: 'primary' }));
}
export const banner = testBanner;

/** 造 env；opts: { ctx, params, st, el, rerender, reboot, navTo(prm, view) } */
export function makeEnv(o, v) {
  const { ctx } = o;
  const busy = new Set();
  const reqs = o.reqs;
  const env = {
    ctx, v, p: null, params: o.params, st: o.st, busy: false,
    nav: o.nav,
    rerender: o.rerender,
    reboot: o.reboot,
    toast: (text, kind) => ctx.ui.toast(text, kind),
    confirm: (text) => ctx.ui.confirm(text),
    docParams: o.docParams,
    primed: o.primed,
    /** 送出一個動作。fn(reqId) → store 的寫入結果。回結果。 */
    run: async (key, fn, okText, btn) => {
      if (busy.has(key)) return { ok: false, busy: true };
      busy.add(key);
      const old = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = '處理中…'; }
      if (!reqs[key]) reqs[key] = Store.newReq();
      let r;
      try { r = await fn(reqs[key]); } catch (_) { r = { ok: false, network: true, error: '網路不穩，這次沒送出去，再按一次就好。' }; }
      busy.delete(key);
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = old; }
      if (r && r.dryrun) { ctx.ui.toast('試跑模式：這次沒有真的存下去', 'info'); return r; }
      if (r && r.ok) {
        delete reqs[key];
        if (okText) ctx.ui.toast(okText, 'ok');
        if (r.project && env.primed) env.primed(r.project);
        o.rerender();
        return r;
      }
      if (r && r.conflict) {
        delete reqs[key];
        if (r.project && env.primed) env.primed(r.project);
        ctx.ui.toast(r.error, 'warn');
        o.rerender();
        return r;
      }
      if (!(r && r.network)) delete reqs[key];     // 後端明確說不行：下次是新的一次嘗試；斷線的才沿用
      ctx.ui.toast((r && r.error) || '沒成功，請再試一次', 'warn');
      return r;
    },
    /** 圖面或 PDF：點了開新分頁。要在點擊當下就開空白視窗，否則手機會擋 */
    openFile: async (id) => {
      let w = null;
      try { w = window.open('', '_blank'); } catch (_) { w = null; }
      const url = await F.objectUrl(id);
      if (!url) { if (w) w.close(); ctx.ui.toast('這個檔案打不開，稍後再試一次', 'warn'); return; }
      if (w) { w.location.href = url; } else { ctx.ui.toast('瀏覽器擋住了新分頁，請允許開新視窗再按一次', 'warn'); }
    }
  };
  return env;
}

/** 畫完之後接上圖片（照片縮圖、圖面預覽） */
export function afterPaint(host) { F.hydrate(host); }
