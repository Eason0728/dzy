#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""匯款清單改外觀：同一組假資料、同一串操作，量「送給後端的請求（action＋payload＋順序）」「確認對話框文字」「匯出 CSV 的內容」，改版前後逐筆比對。

用法：
  python3 test/e2e/remit_req_compare.py old <改版前的程式樹根目錄> <輸出.json>   # 舊畫面的選擇器（每列 4 顆按鈕攤在外面）
  python3 test/e2e/remit_req_compare.py new <改版後的程式樹根目錄> <輸出.json>   # 新畫面（每列一顆主按鈕、其餘在「⋯」、例行款與廠商帳戶點一列編輯）
  兩個輸出檔 diff 應該完全相同。
操作（電腦版 1384 寬，假資料與假後端同 shots_remit_ui.py，時間固定 2026-12-23）：
  匯款清單：標記已匯款（單位請款、例行款虛擬列、手動款各一）、沒帳戶的單位請款照樣可標、待填金額沒有標記鈕（要先填金額）、填金額、
            取消已匯款（取消、沒寫原因被前端擋、寫原因送出）、新增手動匯款（空白被前端擋、填好送出）、修改、本月跳過（沒寫原因被擋、寫原因送出）、刪除、明細、設定帳戶（廠商表單存檔）、
            搜尋不送請求、換單位後匯出（待出帳、全部各一份）。
  例行款：新增、修改（點一列／舊畫面按編輯）、本月跳過、紀錄、停用、重新啟用。
  廠商帳戶：新增、修改（點一列／舊畫面按修改）、停用、重新啟用。
全程 mock、只連 127.0.0.1；比較內容＝每個寫入類請求的 action 與 payload（照順序）＋會讀到資料的 apvGet／apvVendorList 請求＋每次出現的對話框（標題、內文文字、按鈕字）＋匯出的 CSV 全文。
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

mode, tree, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
common.ROOT = tree   # 要服務哪一棵程式樹

import shots_remit_ui as S  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

NEW = mode == 'new'
SC = '[data-keep=remit]'

DLG_JS = """(() => {
  window.__dlg = []; window.__toast = [];
  const start = () => new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
    if (n.nodeType !== 1 || !n.classList) return;
    if (n.classList.contains('dialog-overlay')) {
      const t = n.querySelector('.dialog-title'), b = n.querySelector('.dialog-body');
      window.__dlg.push({ title: t ? t.textContent : '', body: b ? b.innerText.replace(/\\s+/g, ' ').trim() : '', actions: [...n.querySelectorAll('.dialog-actions button')].map((x) => x.textContent) });
    }
    if (n.classList.contains('toast')) window.__toast.push(n.textContent.trim());
  }))).observe(document.body, { childList: true, subtree: true });
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();"""

LABEL = {'mark': '標記已匯款', 'fill': '填金額', 'set-bank': '設定帳戶', 'detail': '明細', 'edit': '修改', 'skip': '本月跳過', 'delete': '刪除', 'unmark': '取消已匯款'}


def row(page, text):
    return page.locator(SC + ' [data-role="remit-row"]', has_text=text)


def act(page, r, name):
    """舊畫面：按鈕都攤在列上；新畫面：主按鈕直接點，其餘先開「⋯」"""
    if not NEW:
        r.locator('[data-act="%s"]' % name).click()
        return
    btn = r.locator('.rmx-main[data-act="%s"]' % name)
    if btn.count():
        btn.click()
        return
    r.locator('[data-role="dots"]').click()
    r.locator('.rmx-menu [data-act="%s"]' % name).click()


def dlg_btn(page, label):
    page.locator('.dialog-actions button', has_text=label).click()
    page.wait_for_timeout(250)


def toast_clear(page):
    page.evaluate('() => { window.__toast.length = 0; }')


def goto(page, base, view):
    page.goto('about:blank')
    page.goto(base + '/index.html?ui=new#/remit/' + view)
    page.wait_for_selector(SC + ' [data-role=%s]' % {'list': 'remit-row', 'recur': 'recur-row', 'vendors': 'vendor-row'}[view], timeout=15000)
    page.wait_for_timeout(400)


def pick_unit(page, u):
    page.select_option(SC + ' #remit-unit', u)
    page.wait_for_timeout(300)


def state_tab(page, st):
    page.locator(SC + ' button[data-state="%s"]' % st).click()
    page.wait_for_timeout(500)


def export_csv(page):
    with page.expect_download() as dl:
        page.locator(SC + ' [data-act="export"]').click()
    return open(dl.value.path(), encoding='utf-8-sig').read(), dl.value.suggested_filename


def main():
    httpd, base = common.start_server(S.free_port(9357))
    res = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1384, 'height': 900}, accept_downloads=True)
        page = ctx.new_page()
        mock = S.M(base, 'normal')
        S.prepare(ctx, page, mock)
        ctx.add_init_script(DLG_JS)
        S.login(page, base, 'admin', '?ui=new')
        page.wait_for_timeout(3500)

        def step(name, fn):
            """做一個動作，記下這個動作期間送出的請求（寫入類＋apvGet＋apvVendorList）、出現的對話框、提示"""
            n0, d0 = len(mock.calls_remit), page.evaluate('() => window.__dlg.length')
            page.evaluate('() => { window.__toast.length = 0; }')
            fn()
            page.wait_for_timeout(350)
            res[name] = {'requests': mock.calls_remit[n0:], 'dialogs': page.evaluate('(n) => window.__dlg.slice(n)', d0), 'toasts': page.evaluate('() => window.__toast.slice()')}

        # ── 讓清單先有點記錄：所有「讀」也記下來（apvGet、apvVendorList），寫入類 mock 本來就記 ──
        orig = mock.remit_action

        def spy(action, payload):
            if action in ('apvGet', 'apvVendorList'):
                mock.calls_remit.append([action, json.loads(json.dumps(payload))])
            return orig(action, payload)
        mock.remit_action = spy

        # ══ 匯款清單 ══
        goto(page, base, 'list')
        pick_unit(page, 'demo-gf')
        csv, fn = export_csv(page)
        res['export_gf_pending'] = {'csv': csv, 'filename': fn}
        state_tab(page, 'all')
        csv, fn = export_csv(page)
        res['export_gf_all'] = {'csv': csv, 'filename': fn}
        state_tab(page, 'pending')

        def mark(text, note):
            act(page, row(page, text), 'mark')
            page.wait_for_selector('.dialog #remit-pd')
            page.fill('#remit-note', note)
            dlg_btn(page, '確定已匯款')
        step('mark_form_unitpay', lambda: mark('範例冷凍食品行', '單位請款備註'))
        step('mark_recur_virtual', lambda: mark('範例房東', '例行款備註'))
        step('mark_manual', lambda: mark('範例清運行', '手動款備註'))

        def no_account_mark():
            act(page, row(page, '範例瓦斯行'), 'mark')
            page.wait_for_selector('.dialog #remit-pd')
            dlg_btn(page, '確定已匯款')
        step('mark_form_without_account', no_account_mark)

        res['need_amount_row_has_mark_button'] = row(page, '範例電力公司').locator('[data-act="mark"]').count()

        def fill_amount():
            act(page, row(page, '範例電力公司'), 'fill')
            page.wait_for_selector('#xf-fill')
            page.fill('#xf-fill', 'abc')
            dlg_btn(page, '儲存')            # 不是數字：前端擋、不送
            page.fill('#xf-fill', '2,345')
            dlg_btn(page, '儲存')
        step('fill_amount', fill_amount)

        def detail():
            act(page, row(page, '範例水電行'), 'detail')
            page.wait_for_selector('.dialog [data-role="detail-body"]')
            dlg_btn(page, '關閉')
            act(page, row(page, '範例舊廠商'), 'detail')
            page.wait_for_selector('.dialog')
            dlg_btn(page, '關閉')
        step('detail_form_and_extra', detail)

        def search_nothing_sent():
            if NEW:   # 舊畫面沒有搜尋框；新畫面打字只過濾已拿到的列，不能送任何請求
                page.fill(SC + ' [data-role=q]', '冷凍')
                page.wait_for_timeout(300)
                page.fill(SC + ' [data-role=q]', '')
        step('search_sends_nothing', search_nothing_sent)

        # 取消已匯款：不要／沒寫原因被前端擋／寫原因送出
        state_tab(page, 'paid')

        def unmark():
            act(page, row(page, '範例包材行'), 'unmark')
            page.wait_for_selector('#remit-reason')
            dlg_btn(page, '不要')
            act(page, row(page, '範例包材行'), 'unmark')
            page.wait_for_selector('#remit-reason')
            dlg_btn(page, '確定取消')         # 沒寫原因：被擋
        step('unmark_cancel_and_blocked', unmark)
        # 上一步的確認框還開著（被擋後不會關）→ 這時填原因再按
        def unmark_go():
            if page.locator('#remit-reason').count() == 0:
                act(page, row(page, '範例包材行'), 'unmark')
                page.wait_for_selector('#remit-reason')
            page.fill('#remit-reason', '標錯了')
            dlg_btn(page, '確定取消')
        step('unmark_with_reason', unmark_go)
        state_tab(page, 'pending')

        # 新增手動匯款：空白被擋、填好送出
        def add_manual():
            page.locator(SC + ' [data-act="add"]').first.click()
            page.wait_for_selector('.dialog [data-role="manual-form"]')
            dlg_btn(page, '儲存')            # 全空白：前端擋
            page.select_option('#xf-vendor', 'V101')
            page.select_option('#xf-unit', 'demo-gf')
            page.select_option('#xf-cat', 'misc')
            page.fill('#xf-amount', '1,500')
            page.fill('#xf-pd', '2026-12-29')
            page.fill('#xf-desc', '比對用的臨時款')
            dlg_btn(page, '儲存')
        step('add_manual', add_manual)

        def edit_manual():
            act(page, row(page, '比對用的臨時款'), 'edit')
            page.wait_for_selector('.dialog [data-role="manual-form"]')
            page.fill('#xf-amount', '1600')
            dlg_btn(page, '儲存')
        step('edit_manual', edit_manual)

        def edit_recur_item():
            act(page, row(page, '12 月電費'), 'edit')
            page.wait_for_selector('.dialog [data-role="manual-form"]')
            page.fill('#xf-pd', '2026-12-30')
            dlg_btn(page, '儲存')
        step('edit_recur_item', edit_recur_item)

        def skip():
            act(page, row(page, '12 月電費'), 'skip')
            page.wait_for_selector('#xf-reason')
            dlg_btn(page, '確定跳過')        # 沒寫原因：前端擋、不送請求（對話框關不關兩版都記在 dialogs 裡比對）
            if page.locator('#xf-reason').count() == 0:
                act(page, row(page, '12 月電費'), 'skip')
                page.wait_for_selector('#xf-reason')
            page.fill('#xf-reason', '這個月不付')
            dlg_btn(page, '確定跳過')
        step('skip_recur_item', skip)

        def delete():
            act(page, row(page, '比對用的臨時款'), 'delete')
            page.wait_for_selector('#xf-reason')
            dlg_btn(page, '不要')
            act(page, row(page, '比對用的臨時款'), 'delete')
            page.wait_for_selector('#xf-reason')
            page.fill('#xf-reason', '輸入錯誤')
            dlg_btn(page, '確定刪除')
        step('delete_manual', delete)

        # 瓦斯行前面已經標記成已匯款了：先取消再設定帳戶（用同一個流程）
        state_tab(page, 'paid')
        step('unmark_gas', lambda: (act(page, row(page, '範例瓦斯行'), 'unmark'), page.wait_for_selector('#remit-reason'), page.fill('#remit-reason', '重來'), dlg_btn(page, '確定取消')))
        state_tab(page, 'pending')

        def set_bank_flow():
            act(page, row(page, '範例瓦斯行'), 'set-bank')
            page.wait_for_selector('.dialog #vd-name')
            page.fill('#vd-code', '000')
            page.fill('#vd-bank', '範例銀行')
            page.fill('#vd-an', '範例戶名')
            page.fill('#vd-no', '0001000200030009')
            dlg_btn(page, '儲存')
        step('set_bank', set_bank_flow)

        # 換單位後匯出
        pick_unit(page, 'demo-ck')
        csv, fn = export_csv(page)
        res['export_ck_pending'] = {'csv': csv, 'filename': fn}
        state_tab(page, 'all')
        csv, fn = export_csv(page)
        res['export_ck_all'] = {'csv': csv, 'filename': fn}
        pick_unit(page, 'demo-gf')
        csv, fn = export_csv(page)
        res['export_gf_all_after'] = {'csv': csv, 'filename': fn}

        # ══ 例行款 ══
        goto(page, base, 'recur')

        def recur_add():
            page.locator(SC + ' [data-act="add"]').click()
            page.wait_for_selector('.dialog [data-role="rule-form"]')
            dlg_btn(page, '儲存')            # 空白：前端擋
            page.select_option('#xf-vendor', 'V102')
            page.select_option('#xf-unit', 'demo-gf')
            page.select_option('#xf-cat', 'water')
            page.check('#xf-mode-monthly')
            page.fill('#xf-day', '15')
            page.fill('#xf-start', '2026-12')
            page.fill('#xf-desc', '比對用水費')
            dlg_btn(page, '儲存')
        step('recur_add', recur_add)

        def rrow(text):
            return page.locator(SC + ' [data-role="recur-row"]', has_text=text)

        def recur_edit_first():
            if NEW:
                rrow('範例房東').locator('td.c-date').click()        # 點一列編輯
            else:
                rrow('範例房東').locator('[data-act="edit"]').click()
            page.wait_for_selector('.dialog [data-role="rule-form"]')
            page.fill('#xf-amount', '5700')
            dlg_btn(page, '儲存')
        step('recur_edit', recur_edit_first)

        def menu_act(r, name):
            r.locator('[data-role="dots"]').click()
            r.locator('.rmx-menu [data-act="%s"]' % name).click()

        def recur_edit_menu():
            if NEW:
                menu_act(rrow('範例電力公司'), 'edit')
            else:
                rrow('範例電力公司').locator('[data-act="edit"]').click()
            page.wait_for_selector('.dialog [data-role="rule-form"]')
            page.fill('#xf-day', '26')
            dlg_btn(page, '儲存')
        step('recur_edit_via_menu_or_button', recur_edit_menu)

        def recur_skip():
            if NEW:
                menu_act(rrow('範例房東'), 'skip')
            else:
                rrow('範例房東').locator('[data-act="skip"]').click()
            page.wait_for_selector('#xf-reason')
            page.fill('#xf-reason', '本月不付')
            dlg_btn(page, '確定跳過')
        step('recur_skip', recur_skip)

        def recur_log():
            if NEW:
                menu_act(rrow('範例房東'), 'log')
            else:
                rrow('範例房東').locator('[data-act="log"]').click()
            page.wait_for_selector('.dialog .remit-log')
            dlg_btn(page, '關閉')
        step('recur_log', recur_log)

        def recur_disable():
            if NEW:
                menu_act(rrow('範例電力公司'), 'toggle')
            else:
                rrow('範例電力公司').locator('[data-act="toggle"]').click()
            page.wait_for_selector('.dialog')
            dlg_btn(page, '取消')            # 先按取消：不送
            if NEW:
                menu_act(rrow('範例電力公司'), 'toggle')
            else:
                rrow('範例電力公司').locator('[data-act="toggle"]').click()
            page.wait_for_selector('.dialog')
            dlg_btn(page, '停用')
        step('recur_disable', recur_disable)

        def recur_enable():
            page.locator(SC + ' [data-tab="off"]').click()
            page.wait_for_timeout(300)
            if NEW:
                menu_act(rrow('範例電力公司'), 'toggle')
            else:
                rrow('範例電力公司').locator('[data-act="toggle"]').click()
            page.wait_for_selector('.dialog')
            dlg_btn(page, '重新啟用')
        step('recur_enable', recur_enable)

        # ══ 廠商帳戶 ══
        goto(page, base, 'vendors')

        def vendor_add():
            page.locator(SC + ' [data-act="add"]').click()
            page.wait_for_selector('.dialog #vd-name')
            dlg_btn(page, '儲存')            # 沒填名稱：前端擋
            page.fill('#vd-name', '範例比對行')
            page.fill('#vd-code', '000')
            page.fill('#vd-bank', '範例銀行')
            page.fill('#vd-an', '範例戶名')
            page.fill('#vd-no', '0001000200030005')
            dlg_btn(page, '儲存')
        step('vendor_add', vendor_add)

        def vrow(text):
            return page.locator(SC + ' [data-role="vendor-row"]', has_text=text)

        def vendor_edit():
            if NEW:
                vrow('範例電力公司').locator('td.c-main').click()
            else:
                vrow('範例電力公司').locator('[data-act="edit"]').click()
            page.wait_for_selector('.dialog #vd-name')
            page.fill('#vd-note', '改過備註')
            dlg_btn(page, '儲存')
        step('vendor_edit', vendor_edit)

        def vendor_toggle(text, label):
            if NEW:
                menu_act(vrow(text), 'toggle')
            else:
                vrow(text).locator('[data-act="toggle"]').click()
            page.wait_for_selector('.dialog')
            dlg_btn(page, label)
        step('vendor_disable', lambda: vendor_toggle('範例比對行', '停用'))
        step('vendor_enable', lambda: vendor_toggle('範例舊倉庫行', '重新啟用'))

        res['leaked'] = mock.leaked
        browser.close()
    httpd.shutdown()
    open(out, 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False, indent=1, sort_keys=True))
    n_req = sum(len(v['requests']) for v in res.values() if isinstance(v, dict) and 'requests' in v)
    n_dlg = sum(len(v['dialogs']) for v in res.values() if isinstance(v, dict) and 'dialogs' in v)
    print('步驟 %d 個、請求 %d 筆、對話框 %d 個、匯出 CSV %d 份 → %s' % (sum(1 for v in res.values() if isinstance(v, dict) and 'requests' in v), n_req, n_dlg, sum(1 for k in res if k.startswith('export_')), out))


main()
