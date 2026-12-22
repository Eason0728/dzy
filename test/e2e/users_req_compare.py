#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""人員管理改外觀：同一組假資料、同一串操作，量「送給後端的請求（action＋payload＋順序）」、確認對話框／表單對話框的文字、提示訊息，改版前後逐筆比對。

用法：
  python3 test/e2e/users_req_compare.py old <改版前的程式樹根目錄> <輸出.json>   # 舊畫面：每列的編輯／停用／重設密碼三顆按鈕攤在外面
  python3 test/e2e/users_req_compare.py new <改版後的程式樹根目錄> <輸出.json>   # 新畫面：三個動作收進每列的「⋯」選單
  兩個輸出檔 diff 應該完全相同（動作清單另外用排序後比，因為新畫面把「停用」排到最後）。
操作：新增帳號（空白送出、密碼太短、帳號重複被後端退、成功）、編輯（改角色與範圍、取消）、重設密碼（太短、確認框取消、成功）、
  停用（確認框取消、確定）、啟用、自己那列沒有停用鈕、角色清單讀不到時按新增。
全程 mock、只連 127.0.0.1；姓名全是虛構。
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

mode, tree, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
common.ROOT = tree   # 要服務哪一棵程式樹

import shots_users_ui as S  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

NEW = mode == 'new'
SC = '[data-host="users"]'
OV = '[data-role="user-form-overlay"]'
PV = '[data-role="password-form-overlay"]'

HOOK_JS = r"""(() => {
  window.__toasts = []; window.__dlgs = [];
  const seen = (n, sel) => (n.nodeType === 1 ? (n.matches(sel) ? [n] : Array.from(n.querySelectorAll(sel))) : []);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
    seen(n, '.toast').forEach((t) => window.__toasts.push(t.textContent.trim()));
    seen(n, '.dialog').forEach((d) => window.__dlgs.push(d.textContent.replace(/\s+/g, ' ').trim()));
  }))).observe(document, { childList: true, subtree: true });
})();"""


def row(page, uid):
    return page.locator('%s [data-role=user-row][data-id="%s"]' % (SC, uid))


def act(page, uid, action):
    """按某列的動作：舊畫面直接按鈕；新畫面先開「⋯」再點項目"""
    r = row(page, uid)
    r.scroll_into_view_if_needed()
    if NEW:
        r.locator('[data-role=dots]').click()
        r.locator('[data-action=%s]' % action).click()
    else:
        r.locator('[data-action=%s]' % action).click()


def action_labels(page, uid):
    """某列有哪些動作（文字，排序後比）"""
    r = row(page, uid)
    if NEW:
        return sorted(r.locator('.usr-mi').all_text_contents())
    return sorted(r.locator('[data-action]').all_text_contents())


def dlg(page, label):
    page.locator('.dialog button', has_text=label).click()
    page.wait_for_timeout(250)


def goto(page, base):
    page.goto('about:blank')
    page.goto(base + '/index.html?ui=new#/users/list')
    page.wait_for_selector(SC + ' [data-role=user-row]', timeout=15000)
    page.wait_for_timeout(400)


def main():
    httpd, base = common.start_server(S.free_port(9362))
    steps = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = ctx.new_page()
        mock = S.M(base)
        S.prepare(ctx, page, mock)
        ctx.add_init_script(HOOK_JS)
        S.login(page, base, 'admin', '?ui=new')
        page.wait_for_timeout(3500)
        goto(page, base)
        state = {'mark': len(mock.calls_users)}

        def record(name, **info):
            page.wait_for_timeout(500)
            reqs = mock.calls_users[state['mark']:]
            state['mark'] = len(mock.calls_users)
            toasts = page.evaluate('() => { const t = window.__toasts.slice(); window.__toasts.length = 0; return t; }')
            dlgs = page.evaluate('() => { const t = window.__dlgs.slice(); window.__dlgs.length = 0; return t; }')
            steps.append({'step': name, 'requests': reqs, 'toasts': toasts, 'dialogs': dlgs, **info})

        def err(overlay):
            return page.locator(overlay + ' [data-role=form-error]').inner_text()

        # ── 新增 ──
        page.locator(SC + ' [data-role=add-user]').click()
        page.wait_for_selector(OV)
        page.locator(OV + ' [data-role=submit]').click()
        record('新增：空白送出', error=err(OV), dialog_still_open=page.locator(OV).count() == 1)
        page.fill(OV + ' input[data-field=username]', 'demoacc1')
        page.fill(OV + ' input[data-field=name]', '示範新帳號甲')
        page.fill(OV + ' input[data-field=password]', 'short')
        page.locator(OV + ' [data-role=submit]').click()
        record('新增：密碼太短', error=err(OV), dialog_still_open=page.locator(OV).count() == 1)
        page.fill(OV + ' input[data-field=username]', 'acc01')   # 已存在的帳號：後端退回
        page.fill(OV + ' input[data-field=password]', 'long-enough-pw-1')
        page.select_option(OV + ' select[data-field=role]', 'storelead')
        page.select_option(OV + ' select[data-field=node]', 'demo-gf')
        page.locator(OV + ' [data-role=submit]').click()
        record('新增：帳號重複（後端退回）')
        page.locator(SC + ' [data-role=add-user]').click()
        page.wait_for_selector(OV)
        page.fill(OV + ' input[data-field=username]', 'demoacc1')
        page.fill(OV + ' input[data-field=name]', '示範新帳號甲')
        page.fill(OV + ' input[data-field=password]', 'long-enough-pw-1')
        page.select_option(OV + ' select[data-field=role]', 'storelead')
        page.select_option(OV + ' select[data-field=node]', 'demo-gf')
        page.locator(OV + ' [data-role=submit]').click()
        record('新增：成功', rows_after=page.locator(SC + ' [data-role=user-row]').count())
        page.locator(SC + ' [data-role=add-user]').click()
        page.wait_for_selector(OV)
        page.keyboard.press('Escape')
        record('新增：Esc 取消', dialog_open_after=page.locator(OV).count())

        # ── 編輯 ──
        act(page, 'u003', 'edit-user')
        page.wait_for_selector(OV)
        pre = {'username': page.input_value(OV + ' input[data-field=username]'), 'name': page.input_value(OV + ' input[data-field=name]'),
               'role': page.input_value(OV + ' select[data-field=role]'), 'node': page.input_value(OV + ' select[data-field=node]'),
               'has_password_field': page.locator(OV + ' input[data-field=password]').count()}
        page.select_option(OV + ' select[data-field=role]', 'manager')
        page.select_option(OV + ' select[data-field=node]', 'demo-ck')
        page.locator(OV + ' [data-role=submit]').click()
        record('編輯：改角色與範圍', prefilled=pre)
        act(page, 'u004', 'edit-user')
        page.wait_for_selector(OV)
        page.fill(OV + ' input[data-field=name]', '')
        page.locator(OV + ' [data-role=submit]').click()
        e = err(OV)
        page.locator(OV + ' [data-role=cancel]').click()
        record('編輯：姓名清空被擋、再取消', error=e)
        act(page, 'u023', 'edit-user')   # 停用中的帳號也能編輯
        page.wait_for_selector(OV)
        page.fill(OV + ' input[data-field=name]', '示範停用帳號改名')
        page.locator(OV + ' [data-role=submit]').click()
        record('編輯：停用中的帳號改名')

        # ── 重設密碼 ──
        act(page, 'u005', 'reset-password')
        page.wait_for_selector(PV)
        page.fill(PV + ' input[data-field=newPassword]', 'short')
        page.locator(PV + ' [data-role=submit]').click()
        record('重設密碼：太短', error=err(PV), dialog_still_open=page.locator(PV).count() == 1)
        page.fill(PV + ' input[data-field=newPassword]', 'reset-pw-12345')
        page.locator(PV + ' [data-role=submit]').click()
        page.wait_for_selector('.dialog')
        dlg(page, '取消')
        record('重設密碼：確認框按取消')
        act(page, 'u005', 'reset-password')
        page.wait_for_selector(PV)
        page.fill(PV + ' input[data-field=newPassword]', 'reset-pw-12345')
        page.locator(PV + ' [data-role=submit]').click()
        page.wait_for_selector('.dialog')
        dlg(page, '確定')
        record('重設密碼：確定')
        act(page, 'u005', 'reset-password')
        page.wait_for_selector(PV)
        page.locator(PV + ' [data-role=cancel]').click()
        record('重設密碼：表單取消')

        # ── 停用／啟用 ──
        act(page, 'u008', 'toggle-active')
        page.wait_for_selector('.dialog')
        dlg(page, '取消')
        record('停用：確認框取消')
        act(page, 'u008', 'toggle-active')
        page.wait_for_selector('.dialog')
        dlg(page, '確定')
        page.wait_for_timeout(400)
        record('停用：確定', backend_active=next(x for x in mock.users if x['id'] == 'u008')['active'])
        act(page, 'u008', 'toggle-active')
        page.wait_for_selector('.dialog')
        dlg(page, '確定')
        record('啟用：確定', backend_active=next(x for x in mock.users if x['id'] == 'u008')['active'])
        act(page, 'u007', 'toggle-active')   # 一開始就停用的帳號：啟用
        page.wait_for_selector('.dialog')
        dlg(page, '確定')
        record('啟用：原本停用的帳號')

        # ── 前端擋 ──
        record('動作清單', self_row=action_labels(page, 'u-admin'), other_active_row=action_labels(page, 'u009'),
               disabled_row=action_labels(page, 'u019'),
               self_has_toggle=row(page, 'u-admin').locator('[data-action=toggle-active]').count() > 0)

        # 角色清單讀不到：按新增 → 先重抓一次、仍失敗就明講原因、不開表單
        mock.roles_fail = True
        goto(page, base)
        state['mark'] = len(mock.calls_users)
        page.locator(SC + ' [data-role=add-user]').click()
        page.wait_for_timeout(600)
        record('新增：角色清單讀不到', dialog_open=page.locator(OV).count())
        mock.roles_fail = False
        res = {'steps': steps, 'leaked': mock.leaked}
        browser.close()
    httpd.shutdown()
    open(out, 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False, indent=1, sort_keys=True))
    n_req = sum(len([r for r in s['requests'] if r[0] in ('saveUser', 'setActive', 'resetPassword')]) for s in steps)
    print('%s：%d 個步驟、寫入請求 %d 筆 → %s' % (mode, len(steps), n_req, out))


main()
