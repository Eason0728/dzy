/**
 * modules/eng-repair/player.js — 報修單的「看影片」：頁內播放器（用平台共用的 ctx.ui.dialog，不開新分頁、不下載）。
 * 流程：先跳出對話框顯示「讀取影片中… 3／20」（讀回每段 1MiB，20MB 約 20 段）→ 讀完用 blob 網址放進 <video controls playsinline> → 按「關閉」、Esc、點灰底或離開模組時，
 * 暫停、拆掉 src、收掉 blob 網址、把這支影片的內容從記憶體放掉。mp4／mov 原檔直接播（不轉檔）；播不出來（例如電腦的瀏覽器不支援那種編碼）就說白話並給「下載」連結。
 * 只管影片；PDF／圖面照舊在 host.js 的 openFile 開新分頁。
 */
'use strict';

import * as F from '../eng-shared/files.js';

let current = null;       // 開著的對話框（Promise，有 close()）

/** 離開模組時呼叫：還開著的播放器關掉（內容與網址一起收） */
export function closePlayer() {
  if (current && typeof current.close === 'function') { try { current.close(null); } catch (_) { /* 已經關了 */ } }
  current = null;
}

const VID_STYLE = 'display:block;width:100%;max-height:70vh;background:#000;border-radius:8px';

/** 打開播放器。ctx：模組 ctx（要有 ui.dialog）；id：影片的檔號。回 Promise，對話框關掉（或讀不到的訊息顯示完）之後 resolve */
export async function openVideo(ctx, id) {
  const doc = document;
  const body = doc.createElement('div');
  body.setAttribute('data-role', 'rp-video');
  const msg = doc.createElement('p');
  msg.setAttribute('data-role', 'rp-video-msg');
  msg.textContent = '讀取影片中…（影片最大 20MB，網路慢的話要等一下）';
  body.appendChild(msg);
  closePlayer();
  const dlg = ctx.ui.dialog({ title: '報修影片', body, actions: [{ label: '關閉', value: 'close', variant: 'secondary' }] });
  current = dlg;
  let url = '';
  let closed = false;
  let video = null;
  const ac = typeof AbortController === 'function' ? new AbortController() : null;      // 關掉播放器時中止還在讀的請求（含 429 退避等待中的）
  const release = () => {
    if (video) { try { video.pause(); } catch (_) { /* 沒有播也沒關係 */ } try { video.removeAttribute('src'); if (typeof video.load === 'function') video.load(); } catch (_) { /* 略 */ } video = null; }
    if (url) { try { URL.revokeObjectURL(url); } catch (_) { /* 略 */ } url = ''; }
    F.dropFile(id);
  };
  Promise.resolve(dlg).then(() => { closed = true; if (ac) ac.abort(); release(); if (current === dlg) current = null; });
  const r = await F.readFile(id, (p) => {
    if (closed) return;
    msg.textContent = p.busy ? '系統忙碌，稍等再試…' : `讀取影片中… ${p.got}／${p.total}`;
  }, ac ? { signal: ac.signal } : undefined);
  if (closed) { release(); return dlg; }                    // 讀的時候他已經關掉了：讀到的內容也放掉
  if (!r.ok) { msg.textContent = r.error || '這支影片讀不到，稍後再試一次'; return dlg; }
  url = URL.createObjectURL(r.blob);
  video = doc.createElement('video');
  video.setAttribute('controls', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.setAttribute('preload', 'metadata');
  video.setAttribute('style', VID_STYLE);
  video.setAttribute('aria-label', '報修影片');
  const ext = /quicktime/i.test(String(r.mime || '')) ? 'mov' : 'mp4';
  video.addEventListener('error', () => {
    if (closed || body.contains(msg)) return;
    msg.textContent = '這支影片在這台裝置上播不出來。手機（iPhone、Android）通常可以直接看；也可以下載後用別的播放程式開。';
    const a = doc.createElement('a');
    a.setAttribute('href', url);
    a.setAttribute('download', '報修影片.' + ext);
    a.setAttribute('data-role', 'rp-video-dl');
    a.textContent = '下載這支影片';
    body.appendChild(msg);
    body.appendChild(a);
  });
  video.setAttribute('src', url);
  body.removeChild(msg);                                    // 讀取中的那句話收掉，換成播放器（播不出來時 error 會再放回說明）
  body.appendChild(video);
  return dlg;
}
