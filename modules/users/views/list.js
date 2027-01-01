import { sortUnits } from '../../staff-shared/unit-order.js';
/**
 * modules/users/views/list.js — 人員清單畫面（T1-11；2026-08-15 對抗審查後修正兩個缺陷）
 *
 * 正本規格：docs/spec.md §4.3（角色→中文對照，2026-08-15 起改由後端 listRoles 動態
 * 回傳，不再是這個檔案裡的常數）、§4.4（節點代號→中文對照，節點仍是 spec 定死的
 * 五個，前端硬編碼是正確的，不隨角色一起動態化）、§4.7（ctx 逐字元形狀）、
 * §4.10（ctx.ui／ctx.fmt 簽章——dialog() 的 body 已在 2026-08-14 改成同時接受
 * 字串與 DOM 元素）、§5.2（listRoles 是 2026-08-15 新增的 action，
 * 回傳 {roles:[{role, name_zh, perms}]}}）。
 *
 * 表單彈窗為什麼還是模組自己刻（取代舊版「body 只吃純文字」的理由——
 * 那個理由 2026-08-14 已經不成立，ctx.ui.dialog() 的 body 現在可以塞真正的 DOM 節點，
 * 已經試過改用它，結論記錄如下）：
 *
 * 新增／修改使用者、重設密碼這兩個表單彈窗，繼續是模組自己組的 DOM
 *（沿用 platform/css/components.css 既有的 class：.dialog-overlay／.dialog／
 * .dialog-title／.dialog-body／.dialog-actions／.field／.field-label／
 * .field-hint／.input／.btn／.btn-primary／.btn-secondary，不新增任何 class、
 * 不內嵌樣式、不碰 platform/ 一個字）。原因不是 body 塞不下表單（那已經解決了），
 * 而是另一個更根本、目前 ctx.ui.dialog() 還做不到的缺口：
 *
 *   ctx.ui.dialog() 回傳單純一個 Promise<value>；它內部的 close() 是自己的閉包，
 *   沒有任何管道讓呼叫端「從外部」把一個已經開著的對話框強制關掉——沒有回傳
 *   { close() } 這樣的把手，也不接受 AbortSignal 之類的取消訊號。
 *
 *   而這次要修的缺陷①正是「unmount() 要能把開著的彈窗真的關掉（含拿掉
 *   document 上的 keydown 監聽）」。如果表單彈窗改用 ctx.ui.dialog()，
 *   unmount() 就完全沒有辦法叫它關閉——使用者切模組時彈窗一樣會留在畫面上、
 *   一樣能按送出，等於把要修的 bug 原封不動地搬進「共用元件」裡，缺陷沒修好。
 *   所以這裡繼續用模組自己刻的彈窗，靠自己持有的 close() 做到「unmount 時強制
 *   關閉」；下面的 openUserFormDialog／openPasswordDialog 都多了一個 handle
 *   參數，讓呼叫端（mountList 的 unmount）能拿到 close() 的參照。
 *
 *   真正的是非二選一確認（停用／啟用、重設密碼前的二次確認）仍照規格用
 *   ctx.ui.confirm()——那是一次性、不需要被模組從外部取消的互動，沒有這個缺口。
 *
 *   要讓以後的表單彈窗真的能改用共用元件，platform/ui.js 的 dialog() 需要多回傳
 *   一個外部可呼叫的 close(value)（或接受 AbortSignal）；這是平台層變更，本次
 *   任務規定不准動 platform/，因此只記錄在這裡、不動手實作。
 *
 * 角色下拉選單（2026-08-15 修正掉的另一個缺陷）：
 * 原本 ROLE_OPTIONS 把五個角色寫死在這個檔案裡，跟「roles 分頁可設定、加角色
 * 不改程式」互相矛盾——在試算表加一個角色，UI 認不得也指派不了。現在改成掛載
 * 時呼叫 ctx.api.call('users', 'listRoles', {})（spec §5.2），用回傳的 name_zh
 * 當顯示名、role 當選項值。listRoles 失敗或格式不符時不讓畫面壞掉：roleLabel()
 * 退回顯示原始代號（角色欄不會空白／不會炸），表單的角色下拉退回顯示手上已有的
 * 資料（見下面 loadRoles()／roleLabel() 的註解）。節點代號 2026-10-26 起也由後端回傳
 * （listUsers 的 data.nodes，審查 A-14）；NODE_OPTIONS 只是後端還沒更新時的退路。
 */
'use strict';

// ── §4.4 節點代號 → 中文：原本 5 家＋空字串（後端還沒回 nodes 時的退路）──
// 2026-10-26 審查 A-14：listUsers 會回 data.nodes＝原本 5 家＋店別對照裡啟用中門市的稽核店代碼，有就用後端的
const NODE_OPTIONS = [
  { value: '', label: '不限門市' },
  { value: 'sxl-gf', label: '麻的小辛辣 光復店' },
  { value: 'ck', label: '中央廚房' },
  { value: 'mzt-gf', label: '墨竹亭 光復店' },
  { value: 'mzt-js', label: '墨竹亭 金山店' },
  { value: 'mzt-lzl', label: '墨竹亭 六張犁店' }
];

const NODE_LABEL = {};
NODE_OPTIONS.forEach((o) => { NODE_LABEL[o.value] = o.label; });

const MIN_PASSWORD_LEN = 8;

/**
 * 角色顯示名。roleMap 由 loadRoles()（呼叫 spec §5.2 的 listRoles）動態填入，
 * 找不到對應項目（角色清單還沒載入完成、listRoles 失敗、或試算表刪掉了這個角色）
 * 就退回顯示原始代號，不讓表格空白或整個畫面壞掉。
 */
function roleLabel(role, roleMap) {
  return (roleMap && roleMap[role]) || role || '';
}

function nodeLabel(node) {
  if (node === undefined || node === null || node === '') return NODE_LABEL[''];
  return NODE_LABEL[node] || node;
}

function isActiveTrue(v) {
  return v === true || v === 'TRUE' || v === 'true';
}

/**
 * 顯示 created_at／last_login_at。直接用 ctx.fmt.datetime()，模組不做任何補救。
 *
 * 歷史（留著當教訓）：本函式原本有一層防呆，因為 platform/fmt.js 的 toDate() 只認得
 * 純日期 'YYYY-MM-DD'，讀不懂後端寫進試算表的 'YYYY-MM-DD HH:mm:ss'，整欄會空白。
 * 2026-08-14 已修在平台層（fmt.js 同時支援後端格式、ISO、純日期，並修掉純日期被當成
 * UTC 而偏移八小時的 bug），因此這裡的防呆拿掉——**模組不該長期扛平台的缺陷**，
 * 那會讓每個模組都各自繞一次路，正是這個專案要消滅的重複。
 */
function displayDatetime(ctx, raw) {
  return ctx.fmt.datetime(raw);
}

// ============================================================
// 小工具：DOM 建構、事件委派找祖先節點（做法沿用 platform/shell.js 的風格，
// 但這裡是模組自己的一份，不是共用——平台層沒有輸出這個工具給模組用）
// ============================================================

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    }
  }
  if (children) {
    for (const child of children) if (child) node.appendChild(child);
  }
  return node;
}

function isDryRun(res) {
  return !!(res && res.data && res.data.dryRun);
}

function findAncestorWithAttr(startEl, attrName) {
  let node = startEl;
  while (node && typeof node.getAttribute === 'function') {
    const v = node.getAttribute(attrName);
    if (v !== null && v !== undefined) return node;
    node = node.parentNode;
  }
  return null;
}

// ============================================================
// 表單彈窗（新增／修改使用者、重設密碼）—— 見檔頭說明
// ============================================================

function makeInputField(container, { label, type, value, name }) {
  const input = el('input', { type, class: 'input', 'data-field': name });
  input.value = value || '';
  container.appendChild(
    el('div', { class: 'field' }, [el('label', { class: 'field-label', text: label }), input])
  );
  return input;
}

function makeSelectField(container, { label, options, value, name }) {
  const select = el('select', { class: 'input', 'data-field': name });
  for (const opt of options) {
    const optionEl = el('option', { value: opt.value, text: opt.label });
    select.appendChild(optionEl);
  }
  select.value = value || '';
  container.appendChild(
    el('div', { class: 'field' }, [el('label', { class: 'field-label', text: label }), select])
  );
  return select;
}

/**
 * 新增／修改使用者表單彈窗。
 * @param {object|null} existingUser 修改時傳現有使用者物件；新增傳 null
 * @param {Array<{value:string,label:string}>} roleOptions 目前的角色選項（來自 listRoles，
 *   可能是空陣列——例如 listRoles 還沒回來或失敗，這時下拉會沒有選項可選，但不會拋錯）
 * @param {Array<{value,label}>} [nodeOpts] 節點下拉（含「不限門市」）；沒給用原本 5 家（A-14）
 * @param {object} [handle] 呼叫端（mountList 的 unmount）用來強制關閉這個彈窗的把手，
 *   會被設成 handle.close = close（見檔頭「為什麼還是模組自己刻」的說明）
 * @returns {Promise<{username, name, role, node, password?}|null>} 取消或被強制關閉回 null
 */
function openUserFormDialog(existingUser, roleOptions, nodeOpts, handle) {
  const isEdit = !!existingUser;
  const options = Array.isArray(roleOptions) ? roleOptions : [];
  // 修改時，就算目前使用者的角色代號已經不在最新的角色清單裡（試算表刪掉了這個角色、
  // 或 listRoles 剛好失敗），下拉選單也要保留這個人現在的角色可以被選到，不然畫面上
  // 會變成「選了一個看不見的值」。新增沒有這個問題（新增本來就沒有既有角色）。
  const formRoleOptions = (isEdit && existingUser.role && !options.some((o) => o.value === existingUser.role))
    ? options.concat([{ value: existingUser.role, label: existingUser.role }])
    : options;

  return new Promise((resolve) => {
    const errorEl = el('div', { class: 'field-hint', 'data-role': 'form-error' });

    const bodyEl = el('div', { class: 'dialog-body' });
    const usernameInput = makeInputField(bodyEl, {
      label: '帳號', type: 'text', name: 'username',
      value: isEdit ? existingUser.username : ''
    });
    const nameInput = makeInputField(bodyEl, {
      label: '姓名', type: 'text', name: 'name',
      value: isEdit ? existingUser.name : ''
    });
    let passwordInput = null;
    if (!isEdit) {
      passwordInput = makeInputField(bodyEl, {
        label: `密碼（至少 ${MIN_PASSWORD_LEN} 個字元）`, type: 'password', name: 'password', value: ''
      });
    }
    const roleSelect = makeSelectField(bodyEl, {
      label: '角色', options: formRoleOptions, name: 'role',
      value: isEdit ? existingUser.role : (formRoleOptions[0] ? formRoleOptions[0].value : '')
    });
    // 編輯時目前的節點若已不在清單（門市停用、對照拿掉）仍要顯示，不然下拉會悄悄跳回「不限門市」
    const curNode = isEdit ? (existingUser.node || '') : '';
    const baseNodes = Array.isArray(nodeOpts) && nodeOpts.length ? nodeOpts : NODE_OPTIONS;
    const formNodeOptions = baseNodes.some((o) => o.value === curNode) ? baseNodes : baseNodes.concat([{ value: curNode, label: nodeLabel(curNode) + '（已不在店別對照）' }]);
    const nodeSelect = makeSelectField(bodyEl, {
      label: '所屬門市', options: formNodeOptions, name: 'node',
      value: isEdit ? (existingUser.node || '') : ''
    });
    bodyEl.appendChild(errorEl);

    const cancelBtn = el('button', { type: 'button', class: 'btn btn-secondary', 'data-role': 'cancel', text: '取消' });
    const submitBtn = el('button', {
      type: 'button', class: 'btn btn-primary', 'data-role': 'submit', text: isEdit ? '儲存' : '新增'
    });
    const actionsEl = el('div', { class: 'dialog-actions' }, [cancelBtn, submitBtn]);

    const box = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' }, [
      el('div', { class: 'dialog-title', text: isEdit ? '修改使用者' : '新增使用者' }),
      bodyEl,
      actionsEl
    ]);
    const overlay = el('div', { class: 'dialog-overlay', 'data-role': 'user-form-overlay' }, [box]);

    let closed = false;
    let release = null;   // ctx.ui.registerDialog 給的：關掉時要還
    function close(value, e) {
      if (closed) return;
      closed = true;
      if (release) release(e);
      document.removeEventListener('keydown', onKeydown, true);
      overlay.removeEventListener('click', onOverlayClick);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      resolve(value);
    }
    // 讓外部（目前只有 mountList 的 unmount()）能強制關掉這個還開著的彈窗——
    // ctx.ui.dialog() 現在做不到這件事，見檔頭「為什麼還是模組自己刻」的說明。
    if (handle) handle.close = close;

    function onKeydown(e) {
      if (e.key === 'Escape' || e.key === 'Esc') {
        close(null);
      }
    }
    function onOverlayClick(e) {
      if (e.target === overlay) close(null);
    }

    cancelBtn.addEventListener('click', (e) => close(null, e));
    submitBtn.addEventListener('click', (e) => {
      const username = (usernameInput.value || '').trim();
      const name = (nameInput.value || '').trim();
      if (!username || !name) {
        errorEl.textContent = '帳號與姓名為必填';
        return;
      }
      const payload = { username, name, role: roleSelect.value, node: nodeSelect.value };
      if (!isEdit) {
        const password = passwordInput.value || '';
        if (password.length < MIN_PASSWORD_LEN) {
          errorEl.textContent = `密碼至少需要 ${MIN_PASSWORD_LEN} 個字元`;
          return;
        }
        payload.password = password;
      }
      close(payload, e);
    });

    overlay.addEventListener('click', onOverlayClick);
    document.addEventListener('keydown', onKeydown, true);
    document.body.appendChild(overlay);
    if (handle && handle.register) release = handle.register(overlay, close);
  });
}

/**
 * 重設密碼表單彈窗——少於 8 字元前端就先擋下（送出時檢查，太短不關窗，
 * 只顯示錯誤訊息，不會 resolve），resolve 的一定是已通過長度檢查的新密碼；
 * 取消／Esc／點背景／被 handle.close() 強制關閉 → resolve(null)。
 * @param {object} user
 * @param {object} [handle] 同 openUserFormDialog 的 handle，用來讓外部強制關閉
 * @returns {Promise<string|null>}
 */
function openPasswordDialog(user, handle) {
  return new Promise((resolve) => {
    const errorEl = el('div', { class: 'field-hint', 'data-role': 'form-error' });
    const bodyEl = el('div', { class: 'dialog-body' });
    const passwordInput = makeInputField(bodyEl, {
      label: `新密碼（至少 ${MIN_PASSWORD_LEN} 個字元）`, type: 'password', name: 'newPassword', value: ''
    });
    bodyEl.appendChild(errorEl);

    const cancelBtn = el('button', { type: 'button', class: 'btn btn-secondary', 'data-role': 'cancel', text: '取消' });
    const submitBtn = el('button', { type: 'button', class: 'btn btn-primary', 'data-role': 'submit', text: '重設' });
    const actionsEl = el('div', { class: 'dialog-actions' }, [cancelBtn, submitBtn]);

    const box = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' }, [
      el('div', { class: 'dialog-title', text: '重設密碼' }),
      bodyEl,
      actionsEl
    ]);
    const overlay = el('div', { class: 'dialog-overlay', 'data-role': 'password-form-overlay' }, [box]);

    let closed = false;
    let release = null;   // ctx.ui.registerDialog 給的：關掉時要還
    function close(value, e) {
      if (closed) return;
      closed = true;
      if (release) release(e);
      document.removeEventListener('keydown', onKeydown, true);
      overlay.removeEventListener('click', onOverlayClick);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      resolve(value);
    }
    if (handle) handle.close = close;

    function onKeydown(e) {
      if (e.key === 'Escape' || e.key === 'Esc') {
        close(null);
      }
    }
    function onOverlayClick(e) {
      if (e.target === overlay) close(null);
    }

    cancelBtn.addEventListener('click', (e) => close(null, e));
    submitBtn.addEventListener('click', (e) => {
      const pw = passwordInput.value || '';
      if (pw.length < MIN_PASSWORD_LEN) {
        errorEl.textContent = `密碼至少需要 ${MIN_PASSWORD_LEN} 個字元`;
        return; // 太短：不關窗、不 resolve，前端先擋下
      }
      close(pw, e);
    });

    overlay.addEventListener('click', onOverlayClick);
    document.addEventListener('keydown', onKeydown, true);
    document.body.appendChild(overlay);
    if (handle && handle.register) release = handle.register(overlay, close);
  });
}


// ============================================================
// 版面樣式（2026-12-23 改版；樣式放在本檔，不新增模組檔）
// 電腦：一列一個帳號（姓名＋帳號小字、角色、看得到的範圍、最後登入），每列只留「⋯」；
//   點一列，右邊開 360px 明細面板（ID、建立時間等）。視窗 ≥1340px 面板跟清單並排；861～1339px 面板從右邊滑出蓋在清單上。
// 手機（≤860px，跟殼的手機斷點一致）：一個帳號一張卡，點進去是整頁明細，動作在明細底部（卡上的「⋯」也留著）。
// class 一律 usr- 前綴、只作用在 .usr-root 底下；字級＝設計 px × var(--fz)；顏色取 token。
// ============================================================

const H = 'var(--hairline, var(--line))';

const USERS_CSS = `
.usr-root{display:flex;flex-direction:column;gap:12px;min-width:0}
.usr-root *{box-sizing:border-box}
.usr-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.usr-note{padding:10px 14px;border-radius:12px;background:color-mix(in srgb, var(--ink) 5%, transparent);font-size:calc(14px * var(--fz));color:var(--ink);overflow-wrap:anywhere}
.usr-note a{color:var(--brand);font-weight:700;text-decoration:none}
.usr-note a:hover{text-decoration:underline}

/* ---- 工具列：左搜尋＋角色＋啟用／停用，右新增 ---- */
.usr-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.usr-sp{flex:1 1 0;min-width:0}
.usr-search{width:260px;max-width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px;min-width:0}
.usr-search::placeholder{color:var(--muted);opacity:1}
.usr-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.usr-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.usr-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.usr-seg{display:inline-flex;gap:2px;padding:3px;border-radius:11px;background:${H}}
.usr-sg{height:32px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--muted);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.usr-sg.is-on{background:var(--card);color:var(--ink);box-shadow:var(--shadow)}
.usr-search:focus-visible,.usr-sel:focus-visible,.usr-sg:focus-visible,.usr-dots:focus-visible,.usr-x:focus-visible,.usr-back:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.usr-add{height:38px;white-space:nowrap}

/* ---- 清單卡＋表格 ---- */
.usr-main{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}
.usr-left{min-width:0}
.usr-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.usr-wrap{border:0;border-radius:0;overflow-x:visible}
.usr-table{min-width:0;table-layout:auto;width:100%}
.usr-table th,.usr-table td{white-space:normal;overflow-wrap:anywhere;vertical-align:middle;text-align:left;border-bottom:1px solid ${H}}
.usr-table th{font-size:calc(12.5px * var(--fz-tbl));padding:10px 14px}
.usr-table td{padding:12px 14px;font-size:calc(14.5px * var(--fz))}
.usr-table tbody tr:last-child td{border-bottom:0}
.usr-nm{display:block;font-size:calc(15.5px * var(--fz));font-weight:700}
.usr-un{display:block;font-size:calc(12.5px * var(--fz));color:var(--muted);font-weight:400}
.usr-table .c-role,.usr-table .c-login{white-space:nowrap}
.usr-table .c-act{width:1%;white-space:nowrap;text-align:right;padding-left:0}
.usr-table .c-none{text-align:center;color:var(--muted);padding:28px 12px}
.usr-actw{display:inline-flex;align-items:center;gap:6px}
.usr-off{background:${H};color:var(--muted);font-weight:600;white-space:nowrap}
.usr-table .usr-off{font-size:calc(12px * var(--fz-tbl))}
.usr-r{cursor:pointer}
.usr-r:hover{background:var(--bg)}
.usr-r.is-sel{background:var(--brand-light, #fbe9e6);box-shadow:inset 3px 0 0 var(--brand)}
.usr-r.is-off td:not(.c-act){color:var(--muted)}
.usr-r.is-off .usr-nm{color:var(--muted)}
.usr-r.is-off td:not(.c-act) .usr-nm,.usr-r.is-off td:not(.c-act) .usr-un{opacity:.85}

/* ---- 「⋯」選單：固定在視窗座標，位置由 placeMenu() 量按鈕與視窗後設定（不會被卡片切掉、不會被手機底部分頁列蓋住） ---- */
.usr-dw{position:relative;display:inline-flex;flex:0 0 auto}
.usr-dots{appearance:none;-webkit-appearance:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:10px;background:transparent;color:var(--muted);font:inherit;font-size:calc(20px * var(--fz));line-height:1;letter-spacing:1px;cursor:pointer}
.usr-dots:hover,.usr-dots[aria-expanded="true"]{background:color-mix(in srgb, var(--ink) 8%, transparent);color:var(--ink)}
.usr-menu{position:fixed;left:0;top:0;z-index:60;display:flex;flex-direction:column;min-width:150px;max-width:calc(100vw - 16px);padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float);overflow-y:auto;overscroll-behavior:contain;text-align:left;white-space:nowrap}
.usr-menu[hidden]{display:none}
.usr-mi{appearance:none;-webkit-appearance:none;height:42px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;white-space:nowrap;cursor:pointer}
.usr-mi:hover,.usr-mi:focus-visible{background:color-mix(in srgb, var(--ink) 7%, transparent);outline:0}
.usr-mi.is-danger{color:var(--danger)}

/* ---- 明細面板（右邊 360px） ---- */
.usr-panel{display:none;background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0;outline:0}
.usr-panel[data-open="1"]{display:block}
.usr-ph{position:relative;padding:18px 20px 12px}
.usr-pn{font-size:calc(21px * var(--fz));font-weight:700;padding-right:32px;overflow-wrap:anywhere;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.usr-pm{font-size:calc(13.5px * var(--fz));color:var(--muted);margin-top:2px;overflow-wrap:anywhere}
.usr-x{position:absolute;right:12px;top:12px;width:34px;height:34px;border:0;border-radius:8px;background:none;color:var(--muted);font-size:calc(17px * var(--fz));cursor:pointer}
.usr-x:hover{background:${H}}
.usr-back{display:none}
.usr-dl{margin:0;padding:4px 20px 14px}
.usr-kv{display:flex;gap:14px;padding:6px 0;font-size:calc(14.5px * var(--fz))}
.usr-kv dt{flex:0 0 96px;color:var(--muted);margin:0}
.usr-kv dd{flex:1 1 0;min-width:0;margin:0;overflow-wrap:anywhere}
.usr-grp{padding:12px 20px 16px;border-top:1px solid ${H}}
.usr-gt{font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600;margin-bottom:8px}
.usr-gb{display:flex;flex-wrap:wrap;gap:8px}
.usr-gb .btn{white-space:nowrap}
.usr-b-danger{color:var(--danger);border-color:rgba(179,38,30,.45)}
.usr-hint{margin-top:8px;font-size:calc(13px * var(--fz));color:var(--muted)}

/* ---- 寬螢幕：面板跟清單並排 ---- */
@media (min-width: 1340px){
  .usr-root[data-panel="1"] .usr-main{grid-template-columns:minmax(0,1fr) 360px}
  .usr-panel{position:sticky;top:12px;max-height:calc(100vh - 24px);overflow-y:auto}
}
/* ---- 中間寬度：面板從右邊滑出蓋在清單上 ---- */
@media (min-width: 861px) and (max-width: 1339px){
  .usr-panel[data-open="1"]{position:fixed;top:0;right:0;bottom:0;width:360px;max-width:100vw;z-index:calc(var(--z-dialog, 300) - 5);border-radius:0;box-shadow:var(--shadow-float);overflow-y:auto}
}

/* ---- 手機（≤860px）：一個帳號一張卡；點進去是整頁明細 ---- */
@media (max-width: 860px){
  .usr-search{order:1;flex:1 1 120px;width:auto;font-size:calc(16px * var(--fz))}
  .usr-sp{display:none}
  .usr-add{order:2;flex:0 0 auto;padding:0 14px}
  .usr-selw,.usr-seg{order:3}
  .usr-sel{font-size:calc(16px * var(--fz))}
  .usr-card{background:none;box-shadow:none;border-radius:0;overflow:visible}
  .usr-wrap{border:0;overflow:visible}
  .usr-table{background:transparent}
  .usr-table thead{display:none}
  .usr-table tbody{display:flex;flex-direction:column;gap:10px}
  .usr-table tbody tr{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"name name act" "role scope scope" "login login login";gap:4px 10px;padding:12px 6px 12px 14px;background:var(--card);border-radius:12px;box-shadow:var(--shadow)}
  .usr-table tbody tr:hover{background:var(--card)}
  .usr-table tbody tr.is-sel{box-shadow:inset 3px 0 0 var(--brand),var(--shadow)}
  .usr-table td{display:block;padding:0;border:0;min-width:0;width:auto;font-size:calc(14px * var(--fz))}
  .usr-table td.c-name{grid-area:name;align-self:center}
  .usr-table td.c-act{grid-area:act;align-self:center;padding:0}
  .usr-table td.c-role{grid-area:role;color:var(--ink);font-weight:600;white-space:normal}
  .usr-table td.c-scope{grid-area:scope;color:var(--muted)}
  .usr-table td.c-login{grid-area:login;color:var(--muted);font-size:calc(13px * var(--fz));white-space:normal}
  .usr-table td.c-login::before{content:"最後登入　"}
  .usr-r.is-off td.c-role{color:var(--muted)}
  .usr-table td.c-none{grid-column:1 / -1;grid-area:auto}
  .usr-table td.c-none::before{content:none}
  .usr-menu{min-width:168px}
  .usr-mi{height:46px}
  .usr-dots{width:40px;height:40px}
  .usr-panel[data-open="1"]{position:fixed;inset:0;z-index:calc(var(--z-dialog, 300) - 5);border-radius:0;box-shadow:none;overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--card)}
  .usr-back{display:block;width:100%;text-align:left;padding:14px 20px;border:0;border-bottom:1px solid ${H};background:var(--card);color:var(--brand);font:inherit;font-weight:700;cursor:pointer}
  .usr-x{display:none}
  .usr-ph{padding:14px 20px 8px}
  .usr-gb .btn{flex:1 1 auto;min-height:44px}
}
`;

// ============================================================
// 小工具：最後登入的短寫法、「⋯」選單定位（做法同 modules/inspection/lib.js 的 placeMenu／usableBottom，模組自己一份，不 import 別的模組）
// ============================================================

const LOGIN_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/;

function taipeiToday() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return '';
  }
}

function addDays(ymd, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n));
  return d.toISOString().slice(0, 10);
}

/**
 * 清單上的「最後登入」短寫法：今天 09:12／昨天 18:20／12/18（同一年）／2025/12/18（跨年）；空的顯示「—」。
 * 後端寫的是台北時間 'YYYY-MM-DD HH:mm:ss'；讀不懂的格式就退回 ctx.fmt.datetime() 的完整字串。完整時間一律在明細面板。
 */
function shortLogin(ctx, raw) {
  const s = raw === undefined || raw === null ? '' : String(raw).trim();
  if (!s) return '—';
  const m = LOGIN_RE.exec(s);
  if (!m) return displayDatetime(ctx, s) || s;
  const ymd = `${m[1]}-${m[2]}-${m[3]}`;
  const hm = `${m[4]}:${m[5]}`;
  const today = taipeiToday();
  if (today && ymd === today) return `今天 ${hm}`;
  if (today && ymd === addDays(today, -1)) return `昨天 ${hm}`;
  if (today && m[1] === today.slice(0, 4)) return `${m[2]}/${m[3]}`;
  return `${m[1]}/${m[2]}/${m[3]}`;
}

/** 手機底部會蓋住內容的固定列（平台分頁列）：回視窗底部扣掉它之後的可用下緣 */
function usableBottom() {
  let bottom = window.innerHeight;
  const n = document.querySelector('.m-tabs');
  if (!n) return bottom;
  const cs = window.getComputedStyle(n);
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position !== 'fixed') return bottom;
  const r = n.getBoundingClientRect();
  if (r.height > 0 && r.top > window.innerHeight / 3 && r.top < bottom) bottom = r.top;
  return bottom;
}

/**
 * 把展開的選單放到「整個都在可視範圍內」的位置：先量按鈕與選單的實際大小。
 * 水平：預設右緣對齊按鈕右緣（向左展開），左邊放不下就改成左緣對齊按鈕左緣，最後夾進視窗；
 * 垂直：預設在按鈕下方，下方（扣掉手機底部分頁列）放不下就往上，兩邊都不夠就選空間大的那邊並限制高度、選單內自己捲。
 */
function placeMenu(btn, menu) {
  const M = 8, GAP = 4;
  menu.style.maxHeight = '';
  menu.style.left = '0px';
  menu.style.top = '0px';
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const b = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  let h = menu.offsetHeight;
  let left = b.right - w;
  if (left < M) left = b.left;
  left = Math.max(M, Math.min(left, vw - M - w));
  const bottom = usableBottom();
  const below = bottom - M - (b.bottom + GAP);
  const above = b.top - GAP - M;
  let top;
  if (h <= below) top = b.bottom + GAP;
  else if (h <= above) top = b.top - GAP - h;
  else if (below >= above) { h = Math.max(80, below); menu.style.maxHeight = h + 'px'; top = b.bottom + GAP; }
  else { h = Math.max(80, above); menu.style.maxHeight = h + 'px'; top = b.top - GAP - h; }
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
}

function ancestorWithRole(startEl, role) {
  let node = startEl;
  while (node && typeof node.getAttribute === 'function') {
    if (node.getAttribute('data-role') === role) return node;
    node = node.parentNode;
  }
  return null;
}

// ============================================================
// 掛載
// ============================================================

const STATUS_FILTERS = [['all', '全部'], ['on', '啟用'], ['off', '停用']];

/**
 * @param {HTMLElement} root 殼給的掛載點（spec §4.6 mount(el, ctx)）
 * @param {object} ctx spec §4.7
 * @returns {function} unmount
 */
export function mountList(root, ctx) {
  let destroyed = false;
  let users = [];
  let nodeOptions = NODE_OPTIONS;   // 節點下拉；loadUsers 拿到後端的 nodes 就換掉（A-14）
  let roleOptions = []; // [{value, label}]，由 loadRoles() 動態填入（spec §5.2 listRoles）
  let roleMap = {};     // role -> name_zh，同上；找不到就在 roleLabel() 退回顯示原始代號
  const state = { q: '', role: '', status: 'all', sel: '' };

  // 目前開著、由這個模組自己刻的彈窗（user-form-overlay／password-form-overlay）的
  // close() 把手集合。unmount() 時要把裡面每一個都強制關掉——見檔頭「缺陷①」說明。
  const openDialogHandles = new Set();

  function trackDialog(openFn, ...args) {
    const handle = { register: ctx.ui.registerDialog };   // 手機按返回要關得到
    const promise = openFn(...args, handle);
    openDialogHandles.add(handle);
    return promise.finally(() => { openDialogHandles.delete(handle); });
  }

  // ── 骨架 ──
  const noteEl = el('div', { class: 'usr-note', 'data-role': 'note' });
  const canStaff = typeof ctx.can === 'function' && ctx.can('platform.staff');
  if (canStaff) {
    const link = el('a', { href: '#/staff', 'data-role': 'staff-link', text: '同仁名單' });
    noteEl.appendChild(el('span', { text: '同仁的 DZY 帳號請到「' }));
    noteEl.appendChild(link);
    noteEl.appendChild(el('span', { text: '」。' }));
  } else {
    noteEl.appendChild(el('span', { text: '同仁的 DZY 帳號請到「同仁名單」。' }));
  }

  const searchInput = el('input', {
    type: 'search', class: 'usr-search', 'data-role': 'search', placeholder: '找姓名、帳號', 'aria-label': '搜尋姓名或帳號'
  });
  const roleSelect = el('select', { class: 'usr-sel', 'data-role': 'role-filter', 'aria-label': '依角色篩選' });
  const roleWrap = el('label', { class: 'usr-selw' }, [roleSelect]);
  const segEl = el('div', { class: 'usr-seg', 'data-role': 'status-filter', role: 'group', 'aria-label': '依狀態篩選' });
  const segBtns = {};
  for (const [v, label] of STATUS_FILTERS) {
    const b = el('button', { type: 'button', class: 'usr-sg', 'data-role': 'status-btn', 'data-v': v, text: label });
    segBtns[v] = b;
    segEl.appendChild(b);
  }
  const addBtn = el('button', {
    type: 'button', class: 'btn btn-primary usr-add', 'data-role': 'add-user', text: '＋ 新增使用者'
  });
  const barEl = el('div', { class: 'usr-bar', 'data-role': 'usr-bar' }, [
    searchInput, roleWrap, segEl, el('span', { class: 'usr-sp' }), addBtn
  ]);

  const headTr = el('tr', {}, [
    el('th', { text: '姓名' }), el('th', { text: '角色' }), el('th', { text: '看得到的範圍' }), el('th', { text: '最後登入' }),
    el('th', {}, [el('span', { class: 'usr-sr', text: '操作' })])
  ]);
  const tbody = el('tbody', { 'data-role': 'rows' });
  const table = el('table', { class: 'table usr-table' }, [el('thead', {}, [headTr]), tbody]);
  const tableWrap = el('div', { class: 'table-wrap usr-wrap' }, [table]);
  const card = el('div', { class: 'usr-card' }, [tableWrap]);
  const panel = el('aside', { class: 'usr-panel', 'data-role': 'panel', 'data-open': '0', tabindex: '-1', 'aria-label': '帳號明細' });
  const mainEl = el('div', { class: 'usr-main' }, [el('div', { class: 'usr-left' }, [card]), panel]);
  const rootEl = el('div', { class: 'usr-root', 'data-panel': '0' }, [
    el('style', { text: USERS_CSS }), noteEl, barEl, mainEl
  ]);
  root.appendChild(rootEl);

  // ── 資料→畫面 ──
  function setHtml(node, value) {
    // 所有顯示到畫面的字串一律經 ctx.fmt.esc()（任務指示第 4 點）。
    node.innerHTML = ctx.fmt.esc(value);
    return node;
  }

  function isSelfUser(u) {
    return !!(ctx.user && String(ctx.user.id) === String(u.id));
  }

  function visibleUsers() {
    const q = state.q.trim().toLowerCase();
    return users.filter((u) => {
      const on = isActiveTrue(u.active);
      if (state.status === 'on' && !on) return false;
      if (state.status === 'off' && on) return false;
      if (state.role && String(u.role || '') !== state.role) return false;
      if (!q) return true;
      const hay = [u.name, u.username, roleLabel(u.role, roleMap), nodeLabel(u.node)].map((x) => String(x || '').toLowerCase()).join('\n');
      return hay.indexOf(q) !== -1;
    });
  }

  function actionItems(u) {
    const on = isActiveTrue(u.active);
    // 自己那列不給停用鈕（後端也會擋；這裡只是不讓人點到）
    return [
      { text: '編輯', action: 'edit-user' },
      { text: '重設密碼', action: 'reset-password' },
      isSelfUser(u) ? null : { text: on ? '停用' : '啟用', action: 'toggle-active', danger: on }
    ].filter(Boolean);
  }

  function buildMenu(u) {
    const dots = el('button', {
      type: 'button', class: 'usr-dots', 'data-role': 'dots', 'aria-label': `${u.name || u.username || ''} 的更多動作`,
      'aria-haspopup': 'menu', 'aria-expanded': 'false', text: '⋯'
    });
    const menu = el('div', { class: 'usr-menu', role: 'menu' }, actionItems(u).map((it) => el('button', {
      type: 'button', role: 'menuitem', class: 'usr-mi' + (it.danger ? ' is-danger' : ''),
      'data-action': it.action, 'data-id': u.id, text: it.text
    })));
    menu.hidden = true;
    return el('span', { class: 'usr-dw', 'data-nosel': '1' }, [dots, menu]);
  }

  function buildRow(u) {
    const on = isActiveTrue(u.active);
    const tr = el('tr', {
      class: 'usr-r' + (on ? '' : ' is-off') + (String(u.id) === String(state.sel) ? ' is-sel' : ''),
      'data-role': 'user-row', 'data-id': u.id
    });
    const nameTd = el('td', { class: 'c-name' }, [
      setHtml(el('span', { class: 'usr-nm', 'data-role': 'user-name' }), u.name),
      setHtml(el('span', { class: 'usr-un', 'data-role': 'user-account' }), u.username)
    ]);
    const roleTd = setHtml(el('td', { class: 'c-role' }), roleLabel(u.role, roleMap));
    const scopeTd = setHtml(el('td', { class: 'c-scope' }), nodeLabel(u.node));
    const loginTd = setHtml(el('td', { class: 'c-login' }), shortLogin(ctx, u.last_login_at));
    const full = displayDatetime(ctx, u.last_login_at);
    if (full) loginTd.setAttribute('title', full);
    const actKids = [];
    if (!on) actKids.push(setHtml(el('span', { class: 'tag usr-off', 'data-role': 'off-tag' }), '停用'));
    actKids.push(buildMenu(u));
    const actTd = el('td', { class: 'c-act' }, [el('span', { class: 'usr-actw' }, actKids)]);
    [nameTd, roleTd, scopeTd, loginTd, actTd].forEach((td) => tr.appendChild(td));
    return tr;
  }

  function renderRows() {
    while (tbody.children.length) tbody.removeChild(tbody.children[0]);
    const list = visibleUsers();
    if (!list.length) {
      const td = el('td', { class: 'c-none', colspan: '5', 'data-role': 'empty' });
      td.textContent = users.length ? '沒有符合的帳號' : '還沒有帳號';
      tbody.appendChild(el('tr', {}, [td]));
      return;
    }
    for (const u of list) tbody.appendChild(buildRow(u));
  }

  function renderFilters() {
    const onN = users.filter((u) => isActiveTrue(u.active)).length;
    const counts = { all: users.length, on: onN, off: users.length - onN };
    for (const [v, label] of STATUS_FILTERS) {
      const b = segBtns[v];
      b.textContent = `${label} ${counts[v]}`;
      b.className = 'usr-sg' + (state.status === v ? ' is-on' : '');
      b.setAttribute('aria-pressed', state.status === v ? 'true' : 'false');
    }
    // 角色篩選：listRoles 的角色＋名單裡出現、但角色清單沒有的代號（roleLabel 會退回顯示代號）
    const opts = [{ value: '', label: '全部角色' }].concat(roleOptions);
    const known = new Set(opts.map((o) => o.value));
    for (const u of users) {
      const r = String(u.role || '');
      if (r && !known.has(r)) { known.add(r); opts.push({ value: r, label: roleLabel(r, roleMap) }); }
    }
    if (state.role && !known.has(state.role)) state.role = '';
    while (roleSelect.children.length) roleSelect.removeChild(roleSelect.children[0]);
    for (const o of opts) roleSelect.appendChild(el('option', { value: o.value, text: o.label }));
    roleSelect.value = state.role;
  }

  function kv(key, value, html) {
    const dd = el('dd', { 'data-k': key[0] });
    if (html) dd.appendChild(html); else setHtml(dd, value);
    return el('div', { class: 'usr-kv' }, [el('dt', { text: key[1] }), dd]);
  }

  function drawPanel() {
    while (panel.children.length) panel.removeChild(panel.children[0]);
    const u = state.sel ? users.find((x) => String(x.id) === String(state.sel)) : null;
    if (!u) {
      state.sel = '';
      panel.setAttribute('data-open', '0');
      rootEl.setAttribute('data-panel', '0');
      return;
    }
    const on = isActiveTrue(u.active);
    const nameEl = setHtml(el('span', { 'data-role': 'panel-name' }), u.name);
    const pn = el('div', { class: 'usr-pn' }, [nameEl]);
    if (!on) pn.appendChild(setHtml(el('span', { class: 'tag usr-off' }), '停用'));
    const head = el('div', { class: 'usr-ph' }, [
      pn,
      setHtml(el('div', { class: 'usr-pm' }), u.username),
      el('button', { type: 'button', class: 'usr-x', 'data-role': 'panel-close', 'aria-label': '關閉明細', text: '✕' })
    ]);
    const statusTag = setHtml(el('span', { class: on ? 'tag tag-ok' : 'tag tag-danger' }), on ? '啟用' : '停用');
    const dl = el('dl', { class: 'usr-dl' }, [
      kv(['id', 'ID'], u.id),
      kv(['username', '帳號'], u.username),
      kv(['role', '角色'], roleLabel(u.role, roleMap)),
      kv(['scope', '看得到的範圍'], nodeLabel(u.node)),
      kv(['status', '狀態'], '', statusTag),
      kv(['created', '建立時間'], displayDatetime(ctx, u.created_at) || '—'),
      kv(['login', '最後登入'], displayDatetime(ctx, u.last_login_at) || '—')
    ]);
    const btns = actionItems(u).map((it) => el('button', {
      type: 'button', class: 'btn btn-secondary' + (it.danger ? ' usr-b-danger' : ''),
      'data-action': it.action, 'data-id': u.id, text: it.text
    }));
    const grp = el('div', { class: 'usr-grp', 'data-role': 'panel-actions' }, [
      el('div', { class: 'usr-gt', text: '帳號操作' }),
      el('div', { class: 'usr-gb' }, btns)
    ]);
    if (isSelfUser(u)) grp.appendChild(el('div', { class: 'usr-hint', text: '這是你目前登入的帳號，不能停用自己。' }));
    [el('button', { type: 'button', class: 'usr-back', 'data-role': 'panel-close', text: '← 回人員清單' }), head, dl, grp]
      .forEach((n) => panel.appendChild(n));
    panel.setAttribute('data-open', '1');
    rootEl.setAttribute('data-panel', '1');
  }

  function renderAll() {
    renderFilters();
    renderRows();
    drawPanel();
  }

  function openPanel(id) {
    state.sel = String(id);
    renderRows();
    drawPanel();
    if (typeof panel.focus === 'function') {
      try { panel.focus({ preventScroll: true }); } catch { /* 舊瀏覽器沒有選項 */ }
    }
  }

  function closePanel() {
    state.sel = '';
    renderRows();
    drawPanel();
  }

  /** 後端呼叫的共用包裝：失敗一律 toast 後端訊息，絕不讓例外炸到畫面（任務指示第 5 點）。 */
  async function callBackend(action, payload) {
    try {
      const res = await ctx.api.call('users', action, payload);
      if (!res || res.ok !== true) {
        ctx.ui.toast((res && res.error) || '發生錯誤，請稍後再試', 'danger');
        return null;
      }
      return res;
    } catch {
      // 不顯示技術性訊息（任務指示第 5 點），只給看得懂的中文提示。
      ctx.ui.toast('發生錯誤，請稍後再試', 'danger');
      return null;
    }
  }

  /**
   * 角色清單：呼叫 spec §5.2 的 listRoles，取代原本寫死在這個檔案裡的 ROLE_OPTIONS。
   * 失敗或回傳形狀不對時「維持原樣」（初始是空陣列／空物件）而不是清空已經抓到的
   * 資料或拋錯——roleLabel() 會自動退回顯示原始代號，角色下拉會退回顯示手上已有
   * 的選項，畫面不會壞掉（任務指示的退路要求）。
   */
  async function loadRoles() {
    const res = await callBackend('listRoles', {});
    if (destroyed) return;
    if (res && res.data && Array.isArray(res.data.roles)) {
      const roles = res.data.roles;
      roleOptions = roles.map((r) => ({ value: r.role, label: (r && r.name_zh) || r.role }));
      const map = {};
      for (const r of roles) map[r.role] = (r && r.name_zh) || r.role;
      roleMap = map;
    }
  }

  async function loadUsers() {
    ctx.ui.loading(true);
    try {
      const res = await callBackend('listUsers', {});
      if (destroyed) return;
      users = (res && res.data && Array.isArray(res.data.users)) ? res.data.users : [];
      const fromServer = res && res.data && Array.isArray(res.data.nodes)
        ? res.data.nodes.filter((o) => o && typeof o.value === 'string' && o.value && typeof o.label === 'string') : null;
      if (fromServer && fromServer.length) {
        nodeOptions = [NODE_OPTIONS[0]].concat(sortUnits(fromServer, (o) => o.value));
        fromServer.forEach((o) => { NODE_LABEL[o.value] = o.label; });
      }
      renderAll();
    } finally {
      ctx.ui.loading(false);
    }
  }

  async function onAddClick() {
    // 2026-08-17 修：角色清單載入失敗時，原本會靜靜開出一個「空的角色下拉」，
    // 使用者只看到選不了角色、完全不知道原因（Eason 實際踩到）。
    // 改成：開之前先確認有選項；沒有就當場重抓一次，仍然沒有就明講原因並不開對話框
    //（開了也建不成帳號——角色是必填，saveUser 會被後端擋下）。
    if (!roleOptions.length) {
      await loadRoles();
      if (destroyed) return;
    }
    if (!roleOptions.length) {
      ctx.ui.toast('讀不到角色清單，無法新增帳號。請重新整理；若持續發生，檢查「帳號權限」試算表的 roles 分頁是否有資料', 'danger');
      return;
    }

    const payload = await trackDialog(openUserFormDialog, null, roleOptions, nodeOptions);
    if (!payload) return;
    ctx.ui.loading(true);
    try {
      const res = await callBackend('saveUser', payload);
      if (!res) return;
      if (isDryRun(res)) return; // 平台層已提示「試跑模式，未寫入」
      ctx.ui.toast('已新增', 'ok');
      await loadUsers();
    } finally {
      ctx.ui.loading(false);
    }
  }

  async function onEditClick(user) {
    // 同 onAddClick：角色清單空的時候先重抓一次（修改時至少還保得住他現在的角色，
    // 所以這裡不擋著不開，只是盡量把選項補回來）
    if (!roleOptions.length) {
      await loadRoles();
      if (destroyed) return;
    }
    const payload = await trackDialog(openUserFormDialog, user, roleOptions, nodeOptions);
    if (!payload) return;
    ctx.ui.loading(true);
    try {
      const res = await callBackend('saveUser', { id: user.id, ...payload });
      if (!res) return;
      if (isDryRun(res)) return; // 平台層已提示「試跑模式，未寫入」
      ctx.ui.toast('已儲存', 'ok');
      await loadUsers();
    } finally {
      ctx.ui.loading(false);
    }
  }

  async function onToggleActive(user) {
    const active = isActiveTrue(user.active);
    const msg = active ? `確定要停用「${user.name}」嗎？` : `確定要啟用「${user.name}」嗎？`;
    const confirmed = await ctx.ui.confirm(msg);
    if (!confirmed) return;
    ctx.ui.loading(true);
    try {
      const res = await callBackend('setActive', { id: user.id, active: !active });
      if (!res) return;
      if (isDryRun(res)) return; // 平台層已提示「試跑模式，未寫入」
      ctx.ui.toast('已更新', 'ok');
      await loadUsers();
    } finally {
      ctx.ui.loading(false);
    }
  }

  async function onResetPassword(user) {
    const newPassword = await trackDialog(openPasswordDialog, user); // 太短已在彈窗裡被擋下，這裡拿到的一定是合格長度或 null
    if (newPassword === null) return;
    const confirmed = await ctx.ui.confirm(`確定要重設「${user.name}」的密碼嗎？`);
    if (!confirmed) return;
    ctx.ui.loading(true);
    try {
      const res = await callBackend('resetPassword', { id: user.id, newPassword });
      if (!res) return;
      if (isDryRun(res)) return; // 平台層已提示「試跑模式，未寫入」
      ctx.ui.toast('密碼已重設', 'ok');
    } finally {
      ctx.ui.loading(false);
    }
  }

  // ── 「⋯」選單：開關、定位 ──
  function menuOf(dots) {
    const wrap = dots.parentNode;
    if (!wrap || !wrap.children) return null;
    for (let i = 0; i < wrap.children.length; i++) {
      const c = wrap.children[i];
      if (c !== dots && typeof c.getAttribute === 'function' && c.getAttribute('role') === 'menu') return c;
    }
    return null;
  }

  function closeMenus(except) {
    if (typeof rootEl.querySelectorAll !== 'function') return;
    rootEl.querySelectorAll('.usr-menu:not([hidden])').forEach((m) => {
      if (m === except) return;
      m.hidden = true;
      const b = m.parentNode && m.parentNode.querySelector('[data-role="dots"]');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }

  function onDocClick(e) {
    const dots = ancestorWithRole(e.target, 'dots');
    if (dots && rootEl.contains(dots)) {
      const menu = menuOf(dots);
      if (!menu) return;
      closeMenus(menu);
      const open = menu.hidden;
      menu.hidden = !open;
      dots.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) placeMenu(dots, menu);
      return;
    }
    closeMenus(null);
  }

  function onDocKey(e) {
    if (e.key === 'Escape') closeMenus(null);
  }

  // 選單固定在視窗座標：畫面捲動或換大小（手機網址列縮放也算）後重新量按鈕位置再放一次（選單本身在捲不算）
  function onMove(e) {
    if (e && e.target && e.target.nodeType === 1 && e.target.closest && e.target.closest('.usr-menu')) return;
    if (typeof rootEl.querySelectorAll !== 'function') return;
    rootEl.querySelectorAll('.usr-menu:not([hidden])').forEach((m) => {
      const b = m.parentNode && m.parentNode.querySelector('[data-role="dots"]');
      if (b) placeMenu(b, m);
    });
  }

  function runAction(action, id) {
    const user = users.find((u) => String(u.id) === String(id));
    if (!user) return;
    closeMenus(null);
    if (action === 'edit-user') onEditClick(user);
    else if (action === 'toggle-active') onToggleActive(user);
    else if (action === 'reset-password') onResetPassword(user);
  }

  function onRowClick(e) {
    const btn = findAncestorWithAttr(e.target, 'data-action');
    if (btn) {
      runAction(btn.getAttribute('data-action'), btn.getAttribute('data-id'));
      return;
    }
    // 「⋯」和它的選單自己處理，不當成「點了一列」
    if (findAncestorWithAttr(e.target, 'data-nosel')) return;
    const tr = findAncestorWithAttr(e.target, 'data-id');
    if (tr && tr.getAttribute('data-role') === 'user-row') openPanel(tr.getAttribute('data-id'));
  }

  function onPanelClick(e) {
    if (ancestorWithRole(e.target, 'panel-close')) { closePanel(); return; }
    const btn = findAncestorWithAttr(e.target, 'data-action');
    if (btn) runAction(btn.getAttribute('data-action'), btn.getAttribute('data-id'));
  }

  function onSearch() { state.q = searchInput.value || ''; renderRows(); }
  function onRoleFilter() { state.role = roleSelect.value || ''; renderRows(); }
  function onStatusFilter(e) {
    const b = findAncestorWithAttr(e.target, 'data-v');
    if (!b) return;
    state.status = b.getAttribute('data-v');
    renderFilters();
    renderRows();
  }

  addBtn.addEventListener('click', onAddClick);
  tbody.addEventListener('click', onRowClick);
  panel.addEventListener('click', onPanelClick);
  searchInput.addEventListener('input', onSearch);
  roleSelect.addEventListener('change', onRoleFilter);
  segEl.addEventListener('click', onStatusFilter);
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKey);
  const hasWin = typeof window !== 'undefined' && window && typeof window.addEventListener === 'function';
  if (hasWin) { window.addEventListener('scroll', onMove, true); window.addEventListener('resize', onMove); }

  (async function bootstrap() {
    await loadRoles();
    if (destroyed) return;
    await loadUsers();
  })();

  return function unmount() {
    destroyed = true;
    // 缺陷①：開著的彈窗（新增／修改使用者、重設密碼）要一併關掉，不能留在畫面上
    // 繼續浮著、繼續能按送出。close(null) 會順便拿掉 document 上的 keydown 監聽。
    for (const handle of openDialogHandles) {
      if (handle && typeof handle.close === 'function') handle.close(null);
    }
    openDialogHandles.clear();
    addBtn.removeEventListener('click', onAddClick);
    tbody.removeEventListener('click', onRowClick);
    panel.removeEventListener('click', onPanelClick);
    searchInput.removeEventListener('input', onSearch);
    roleSelect.removeEventListener('change', onRoleFilter);
    segEl.removeEventListener('click', onStatusFilter);
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onDocKey);
    if (hasWin) { window.removeEventListener('scroll', onMove, true); window.removeEventListener('resize', onMove); }
    if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
  };
}
