/**
 * modules/me/views/settings.js — 我的資料 → 設定：每個功能的提醒開關（2026-11-17 Eason；docs/alert-prefs/spec.md）
 * 清單、存檔都走殼給的 ctx.alertPrefs（manifest alertSettings）：list() 只列這個人看得到、會跳提醒的功能。
 * 讀不到的功能不顯示開關，清單下方寫幾個；之後讀到了自動補上那一列。存檔時沒列在畫面上、原本關掉的維持關掉。
 * 一按就存（跟著帳號走，手機電腦一樣）；存失敗開關退回原狀並說明。試跑模式不存。
 *
 * 最上面多一張「字體大小」卡（2026-12-04 Eason「字體大小設定」）：標準／大／特大，點了立刻生效、不用存檔；走殼給的 ctx.fontSize。
 * 字體卡標 data-fz-ui（改前改後截圖比對時整張拿掉）。
 */
'use strict';

/** 每個功能底下那行小字：只講會跳什麼（沒列到的用 manifest.desc） */
export const ALERT_SUBS = {
  me: '有人等你審核、打卡對照；資料被退回或待確認固定開啟',
  staff: '待確認開通、變更待確認、忘記密碼鎖定',
  users: '帳號相關待辦',
  perms: '權限異動通知',
  approvals: '待你簽核、待你承辦',
  'audit-stock': '本月還沒盤點、追蹤未完成',
  'audit-ops': '營運稽核追蹤清單未完成',
  dorm: '合約快到期',
  eval: '本季要填的評核、新人考核',
  attendance: '工時沒核定、申請待審、新手機待核准',
  schedule: '班表沒排、沒送出',
  storeops: '開收班巡檢沒做完、等你檢查',
  cashbook: '上個月還沒月結',
  purchase: '貨單待核對',
  pnl: '本月損益待補',
  'ai-help': '同仁問了答不出來的題目'
};

const STYLE = `
.ap-wrap{display:grid;gap:12px}
.ap-grp{padding:0;overflow:hidden}
.ap-grp h3{margin:0;padding:10px 16px 4px;font-size:var(--fs-sm);color:var(--muted);font-weight:var(--fw-medium);letter-spacing:.04em}
.ap-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-top:1px solid var(--line);cursor:pointer}
.ap-grp h3 + .ap-row{border-top:0}
.ap-tx{min-width:0;display:grid;gap:2px}
.ap-tx b{font-weight:var(--fw-medium)}
.ap-tx small{color:var(--muted);font-size:var(--fs-sm);line-height:1.45}
.ap-sw{position:relative;flex:0 0 auto;width:48px;height:28px}
.ap-sw input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.ap-sw span{position:absolute;inset:0;border-radius:14px;background:var(--muted);transition:background .15s}
.ap-sw span::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .15s}
.ap-sw input:checked + span{background:var(--brand)}
.ap-sw input:checked + span::after{transform:translateX(20px)}
.ap-sw input:focus-visible + span{outline:2px solid var(--brand);outline-offset:2px}
.ap-sw input:disabled{cursor:wait}
.ap-st{font-size:var(--fs-sm);color:var(--muted);min-height:1.4em}
.ap-st.err{color:var(--danger)}
@media (prefers-reduced-motion:reduce){.ap-sw span,.ap-sw span::after{transition:none}}
`;

function hhmm(s) {
  const m = /(\d{1,2}):(\d{2})/.exec(String(s || ''));
  if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 字體大小卡：三顆按鈕＝ctx.fontSize（殼）；回 {card, off}。換字體時（含別處的「字體」鈕改的）按下狀態跟著變 */
function fontCard(ctx, esc) {
  const fs = ctx.fontSize;
  if (!fs) return null;
  const names = fs.names || { 1: '標準', 2: '大', 3: '特大' };
  const card = document.createElement('div');
  card.className = 'card fz-card';
  card.setAttribute('data-fz-ui', '');
  card.setAttribute('data-role', 'fz-card');
  card.innerHTML = `<div class="card-title">字體大小</div>
    <p class="text-muted">選「大」或「特大」，畫面上的字會一起放大（按鈕和版面不變）。點了立刻生效、不用存檔；跟著帳號走，手機、電腦一樣。列印固定用標準大小。</p>
    <div class="fz-seg" role="group" aria-label="字體大小">${[1, 2, 3].map((c) => `<button type="button" class="fz-a fz-a${c}" data-fz-set="${c}" aria-pressed="${fs.get() === c}">${esc(names[c])}</button>`).join('')}</div>
    <div class="fz-st" data-role="fz-status" aria-live="polite"></div>`;
  const btns = [...card.querySelectorAll('button[data-fz-set]')];
  const status = card.querySelector('[data-role=fz-status]');
  const paint = () => btns.forEach((b) => b.setAttribute('aria-pressed', String(fs.get() === Number(b.getAttribute('data-fz-set')))));
  btns.forEach((b) => b.addEventListener('click', async () => {
    status.className = 'fz-st';
    const r = await fs.set(Number(b.getAttribute('data-fz-set')));
    if (!card.isConnected) return;
    if (r && r.dryrun) status.textContent = '試跑模式：只在這次畫面生效，不會存到帳號';
    else if (r && r.ok) status.textContent = `已套用，已存到帳號（${hhmm('')}）`;
    else { status.className = 'fz-st err'; status.textContent = '已套用在這台，但還沒存到帳號（' + ((r && r.error) || '連不上伺服器') + '），之後打開會再試'; }
  }));
  const off = fs.onChange ? fs.onChange(paint) : () => {};
  return { card, off };
}

export function mountSettings(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  const ap = ctx.alertPrefs;
  const fz = fontCard(ctx, esc);
  const body = document.createElement('div');
  if (fz) el.appendChild(fz.card);
  el.appendChild(body);
  const stop = () => { alive = false; if (fz) fz.off(); };
  if (!ap) {
    body.innerHTML = '<div class="card"><p class="text-muted">這個版本還不支援提醒設定，請重新整理頁面。</p></div>';
    return stop;
  }
  body.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
  const row = (it) => {
    const sub = ALERT_SUBS[it.id] || it.desc;
    const id = `ap-${it.id}`;
    return `<label class="ap-row" for="${id}" data-role="alert-pref" data-module="${esc(it.id)}">
        <span class="ap-tx"><b>${esc(it.name)}</b><small>${esc(sub)}</small></span>
        <span class="ap-sw"><input type="checkbox" role="switch" id="${id}" data-mod="${esc(it.id)}"${it.off ? '' : ' checked'} aria-label="${esc(it.name)}提醒"><span aria-hidden="true"></span></span>
      </label>`;
  };
  const unreadText = (n) => `${n} 個功能暫時讀不到，它們的提醒設定維持原樣。`;
  const message = (text) => { body.innerHTML = `<div class="card"><p class="text-muted">${text}</p></div>`; };

  /** 畫出清單；回傳補一列、更新「讀不到幾個」用的兩支 */
  const draw = (items, unread) => {
    const groups = [];
    for (const it of items) {
      let g = groups.find((x) => x.name === it.group);
      if (!g) { g = { name: it.group, items: [] }; groups.push(g); }
      g.items.push(it);
    }
    body.innerHTML = `<style>${STYLE}</style><div class="ap-wrap">
      <div class="card"><div class="card-title">提醒設定</div>
        <p class="text-muted">關掉的功能不會在首頁、待處理和側邊欄跳提醒，功能本身照常可以用。設定跟著帳號走，手機、電腦一樣。</p>
        <div class="ap-st" data-role="ap-status" aria-live="polite"></div></div>
      ${groups.map((g) => `<div class="card ap-grp"><h3>${esc(g.name)}</h3>${g.items.map(row).join('')}</div>`).join('')}${unread ? `<p class="text-muted" data-role="ap-unread" role="status">${unreadText(unread)}</p>` : ''}
    </div>`;
    const wrap = body.querySelector('.ap-wrap');
    const note = body.querySelector('[data-role=ap-unread]');
    const status = body.querySelector('[data-role=ap-status]');
    const boxes = [...body.querySelectorAll('input[data-mod]')];
    let saving = Promise.resolve();
    const wire = (box) => box.addEventListener('change', () => {
      saving = saving.then(async () => {
        if (!alive) return;
        // 沒列在畫面上的（讀不到、沒權限）原本關掉的照樣關著，不可以因為存別的開關被打開
        const shown = boxes.map((b) => b.getAttribute('data-mod'));
        const want = boxes.filter((b) => !b.checked).map((b) => b.getAttribute('data-mod'))
          .concat(ap.off().filter((id) => !shown.includes(id)));
        box.disabled = true;
        status.className = 'ap-st';
        status.textContent = '存檔中…';
        const r = await ap.save(want);
        if (!alive) return;
        box.disabled = false;
        if (r && r.ok) {
          status.textContent = `已存檔（${hhmm(r.data && r.data.updated_at)}）`;
        } else {
          box.checked = !box.checked;   // 退回原狀
          status.className = 'ap-st err';
          status.textContent = (r && r.error) || '存檔失敗，請稍後再試';
        }
      });
    });
    boxes.forEach(wire);

    // 補列只插新節點、不重畫：正在操作或存檔中的開關與焦點不受影響
    const cards = [...body.querySelectorAll('.ap-grp')];
    const rows = [...body.querySelectorAll('[data-role=alert-pref]')];
    let at = 0;
    for (const [i, g] of groups.entries()) {
      g.card = cards[i];
      g.rows = g.items.map((it) => ({ rank: it.rank, node: rows[at++] }));
    }
    const make = (html) => { const t = document.createElement('div'); t.innerHTML = html; return t.firstElementChild; };
    const add = (it) => {
      let g = groups.find((x) => x.name === it.group);
      if (!g) {
        g = { name: it.group, rows: [], card: make(`<div class="card ap-grp"><h3>${esc(it.group)}</h3></div>`) };
        const next = groups.findIndex((x) => x.rows[0].rank > it.rank);
        wrap.insertBefore(g.card, next < 0 ? note : groups[next].card);
        groups.splice(next < 0 ? groups.length : next, 0, g);
      }
      const node = make(row(it));
      const next = g.rows.findIndex((x) => x.rank > it.rank);
      g.card.insertBefore(node, next < 0 ? null : g.rows[next].node);
      g.rows.splice(next < 0 ? g.rows.length : next, 0, { rank: it.rank, node });
      const box = node.querySelector('input[data-mod]');
      boxes.push(box);
      wire(box);
    };
    const setUnread = (n) => {
      if (!note) return;
      if (n) note.textContent = unreadText(n); else wrap.removeChild(note);
    };
    return { add, setUnread };
  };

  ap.list().then((items) => {
    if (!alive) return;
    let unread = items.unread || 0;
    let ui = null;
    const empty = () => message(unread ? '功能清單暫時讀不到，請稍後再試。' : '你目前用得到的功能都不會跳提醒，沒有要設定的。');
    if (items.length) ui = draw(items, unread); else empty();
    for (const p of items.later || []) {
      p.then((it) => {
        if (!alive || it === undefined) return;   // 已離開，或還是讀不到
        unread--;
        if (ui) { if (it) ui.add(it); ui.setUnread(unread); } else if (it) ui = draw([it], unread); else empty();
      }).catch((err) => console.error('[me] 提醒設定補列失敗', err));
    }
  }).catch(() => {
    if (alive) body.innerHTML = '<div class="card"><p class="text-muted">讀不到功能清單，請重新整理頁面。</p></div>';
  });
  return stop;
}
