/**
 * modules/audit-stock/views/stores.js — 月初盤點抽查・門市管理（2026-09-28）
 *
 * 會計新增／停用稽核門市。後端是 ~/mala-audit/apps-script/Code.gs 的
 * addStore／setStoreStatus（2026-09-28 新增，舊站 eason0728.github.io/mala-audit 的
 * 「門市管理」畫面打的是同一組 action）。
 *
 * - 門市清單讀 getAll 的 config.all_stores（含停用）；後端還沒更新時退回 config.stores。
 * - 新增：只填店名，店代碼由後端自動給（st-01、st-02…），同時在試算表建同名顯示分頁。
 * - 停用：不再出現在兩張稽核表的店別選單與總覽，歷史紀錄與顯示分頁都保留，可重新啟用。
 * - 改名（renameStore）：店代碼不變、歷史紀錄不受影響；試算表分頁原本跟店名同名才會跟著改。
 * - 門市清單是兩個稽核模組共用的，所以這裡寫入成功後 submit() 會 invalidate 共用快取，
 *   營運稽核表那邊下次讀到的也是新清單。
 *
 * 2026-12-22 改外觀（管理部門改版第 2 批；只改畫面，請求照舊）：新增門市一排；清單一列一家、只留名稱與狀態（停用中），
 * 「改名」「停用／重新啟用」收進該列「⋯」（選項一直在畫面結構裡、只是藏起來，舊的 class／data-store 照掛；
 * 點下去的確認框與送出的請求跟以前一樣）。
 *
 * 新門市指派系統帳號（2026-10-26 審查 A-14 起）：人資在權限設定「店別對照」把組織門市對應到這裡的店代碼後，
 * 「人員管理」的所屬節點選單就會出現（Users.gs usrNodeOptions_）；原本「寫死五店」的限制已解除。
 */
'use strict';

import * as sharedApi from '../../audit-shared/api.js';
import { auMenu, auCloseMenus, auFormStyleText } from '../../audit-shared/api.js';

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
  (children || []).forEach((c) => { if (c) node.appendChild(c); });
  return node;
}

export function mountStores(root, ctx) {
  let destroyed = false;
  let stores = [];
  let busy = false;

  function canWrite() {
    return typeof ctx.can === 'function' ? ctx.can('audit.write') : false;
  }
  // 2026-12-25 主管指示：區經理、區督導、品牌總監保留填寫，但稽核範圍只有自己品牌／負責區域（後端 audit_scope 是店代碼陣列）。
  // 門市清單是全集團共用的，範圍受限的人不能新增、停用、改名（平台代轉也會擋：mini 的 proxy-hook.js 回 403 OP_FORBIDDEN）。
  function scopeLimited() {
    return Array.isArray(ctx && ctx.auditScope);
  }

  function render() {
    auCloseMenus();
    while (root.firstChild) root.removeChild(root.firstChild);
    root.appendChild(el('style', { text: auFormStyleText() }));

    if (!canWrite() || scopeLimited()) {
      root.appendChild(el('div', { class: 'au-root' }, [el('div', { class: 'au-card' }, [
        el('div', { class: 'au-ch' }, [el('h3', { class: 'card-title', text: '門市管理' })]),
        el('p', { class: 'au-hint is-pad', text: canWrite() ? '門市清單是全集團共用的，只有看得到全部門市的人（例如會計）能新增、停用或改名門市。' : '僅會計可新增或停用門市。' })
      ])]));
      return;
    }

    // ---- 新增門市（一排：名稱＋按鈕）----
    const input = el('input', {
      class: 'au-in', id: 'store-new-name', type: 'text', maxlength: '20', 'aria-label': '新門市名稱',
      placeholder: '新門市名稱，例：一悟燒肉竹北'
    });
    const addBtn = el('button', {
      class: 'btn btn-primary', id: 'store-add-btn', type: 'button', text: '新增門市'
    });
    addBtn.addEventListener('click', () => onAdd(input));
    const addCard = el('div', { class: 'au-card' }, [
      el('div', { class: 'au-ch' }, [el('h3', { class: 'card-title', text: '新增門市' })]),
      el('div', { class: 'au-newst' }, [input, addBtn]),
      el('p', { class: 'au-hint is-pad', text: '新增後兩張稽核表的店別選單都會出現，試算表會自動多一個同名分頁。' })
    ]);

    // ---- 門市清單：一列一家，名稱＋狀態，動作收進「⋯」----
    const tbody = el('tbody');
    stores.forEach((s) => {
      const menu = auMenu({
        label: '「' + s.name + '」的更多動作',
        items: [
          { text: '改名', cls: 'store-rename', attrs: { 'data-store': s.code }, onClick: () => onRename(s) },
          { text: s.active ? '停用' : '重新啟用', cls: 'store-toggle', danger: !!s.active, attrs: { 'data-store': s.code }, onClick: () => onToggle(s) }
        ]
      });
      const nameCell = el('td', { class: 'au-stn' }, [
        document.createTextNode(s.name),
        s.active ? null : el('span', { class: 'tag tag-danger', text: '停用中' })
      ]);
      tbody.appendChild(el('tr', { 'data-store': s.code, class: s.active ? '' : 'is-off' }, [nameCell, el('td', { class: 'is-act' }, [menu.el])]));
    });
    const listCard = el('div', { class: 'au-card is-open' }, [
      el('div', { class: 'au-ch' }, [el('h3', { class: 'card-title', text: '門市清單' }), el('span', { class: 'au-cnt', text: stores.length + ' 家' })]),
      el('table', { class: 'au-stl', id: 'store-list' }, [tbody]),
      el('p', { class: 'au-hint is-pad is-foot', text: '停用＝不再出現在店別選單與總覽，歷史紀錄與試算表分頁都保留。' })
    ]);
    root.appendChild(el('div', { class: 'au-root', 'data-role': 'au-root' }, [addCard, listCard]));
  }

  async function load() {
    ctx.ui.loading(true);
    try {
      const res = await sharedApi.getAll(ctx);
      if (destroyed) return;
      if (!res || res.ok !== true) {
        ctx.ui.toast((res && res.error) || '發生錯誤，請稍後再試', 'danger');
        return;
      }
      const config = (res.data && res.data.config) || {};
      stores = (config.all_stores && config.all_stores.length)
        ? config.all_stores
        : (config.stores || []).map((s) => ({ code: s.code, name: s.name, active: true, order: s.order }));
      render();
    } catch (err) {
      console.error('[audit-stock] 門市管理載入失敗', err);
      if (!destroyed) ctx.ui.toast('發生錯誤，請稍後再試', 'danger');
    } finally {
      if (!destroyed) ctx.ui.loading(false);
    }
  }

  async function write(action, payload, okText) {
    if (busy) return;
    busy = true;
    ctx.ui.loading(true);
    try {
      const res = await sharedApi.submit(ctx, action, payload);
      if (destroyed) return;
      if (!res || res.ok !== true) {
        ctx.ui.toast((res && res.error) || '沒有成功，請再試一次', 'danger');
        return;
      }
      ctx.ui.toast(res.data && res.data.dryRun ? '試跑模式：未實際寫入' : okText, 'ok');
      await load();
    } catch (err) {
      console.error('[audit-stock] 門市管理寫入失敗', err);
      if (!destroyed) ctx.ui.toast('網路不穩，這次沒有送出，請再試一次', 'danger');
    } finally {
      busy = false;
      if (!destroyed) ctx.ui.loading(false);
    }
  }

  async function onAdd(input) {
    const name = String(input.value || '').trim();
    if (!name) {
      ctx.ui.toast('請填門市名稱', 'warn');
      return;
    }
    if (!(await ctx.ui.confirm('確定新增門市「' + name + '」？'))) return;
    await write('addStore', { name }, '已新增「' + name + '」');
  }

  async function onRename(s) {
    const input = el('input', { class: 'input', id: 'store-rename-input', type: 'text', maxlength: '20' });
    input.value = s.name;
    const body = el('div', { class: 'field' }, [
      el('label', { class: 'field-label', for: 'store-rename-input', text: '新名稱' }),
      input,
      el('div', { class: 'field-hint', text: '歷史紀錄不受影響；試算表分頁原本跟店名同名的會一起改名。' })
    ]);
    const choice = await ctx.ui.dialog({
      title: '修改「' + s.name + '」名稱',
      body,
      actions: [
        { label: '取消', value: null, variant: 'secondary' },
        { label: '儲存', value: 'save', variant: 'primary' }
      ]
    });
    if (choice !== 'save') return;
    const name = String(input.value || '').trim();
    if (!name || name === s.name) return;
    await write('renameStore', { store: s.code, name }, '已把「' + s.name + '」改名為「' + name + '」');
  }

  async function onToggle(s) {
    const status = s.active ? '停用' : '啟用';
    const ask = s.active
      ? '確定停用「' + s.name + '」？停用後不會出現在店別選單與總覽，歷史紀錄保留，之後可重新啟用。'
      : '確定重新啟用「' + s.name + '」？';
    if (!(await ctx.ui.confirm(ask))) return;
    await write('setStoreStatus', { store: s.code, status },
      (s.active ? '已停用「' : '已重新啟用「') + s.name + '」');
  }

  load();

  return function unmount() {
    destroyed = true;
    auCloseMenus();
  };
}
