#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""小幫手管理改外觀：同一組假資料、同一串操作，量「送給後端的寫入類請求＋會呼叫 AI 的請求（action＋payload＋順序）」與確認對話框文字，改版前後逐筆比對。

用法：
  python3 test/e2e/aihelp_req_compare.py old <改版前的程式樹根目錄> <輸出.json>   # 舊畫面的選擇器（每題三顆按鈕攤在外面、暫停／匯入在頁頂）
  python3 test/e2e/aihelp_req_compare.py new <改版後的程式樹根目錄> <輸出.json>   # 新畫面（左清單右面板、列上的「⋯」、狀態列的「⋯」）
  兩個輸出檔 diff 應該完全相同。
操作：待回答——略過一題；另一題按一次「AI 擬答」→ 改答案 → 上架；再一題不擬答、自己寫 → 上架；
  知識庫——編輯存檔、下架、上架、看歷史→「回到這個版本」→ 存檔、新增一題（存成草稿、直接上架）；
  狀態——暫停（確認取消一次、確認一次）、恢復、匯入初始知識庫（確認取消一次、確認一次）。
記錄：aihKbSave／aihPendingSet／aihPauseSet／aihKbImport／aihSetup 的 payload 與順序、svc 的 draft／ask（會呼叫 AI 的 op）、aihKbHist（看歷史）、每個確認對話框的文字。
全程 mock、只連 127.0.0.1；時間固定。
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

mode, tree, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
common.ROOT = tree   # 要服務哪一棵程式樹

import shots_aihelp_ui as S  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

NEW = mode == 'new'
WRITES = ('aihKbSave', 'aihPendingSet', 'aihPauseSet', 'aihKbImport', 'aihSetup', 'aihKbHist')


class Rec(S.M):
    """把寫入類 platform action 與 AI 相關 svc op 依序記成一條時間線"""

    def __init__(self, base):
        super().__init__(base, 'normal')
        self.timeline = []

    def platform_action(self, action, body):
        if action in WRITES:
            self.timeline.append({'k': 'platform', 'action': action, 'payload': (body.get('payload') or {})})
        return super().platform_action(action, body)

    def aih_dispatch(self, body):
        if body.get('op') in S.AI_OPS:
            self.timeline.append({'k': 'svc', 'op': body.get('op'), 'pending_id': body.get('pending_id'), 'q': body.get('q')})
        return super().aih_dispatch(body)


def sel_item(kind, i):
    return '[data-role=%s][data-id="%s"]' % (kind, i)


def main():
    httpd, base = common.start_server(S.free_port(9367))
    dialogs = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = ctx.new_page()
        mock = Rec(base)
        S.prepare(ctx, page, mock)
        S.login(page, base, 'admin', '?ui=new')
        page.wait_for_timeout(3500)

        def goto(view, wait):
            page.goto('about:blank')
            page.goto(base + '/index.html?ui=new#/ai-help/' + view)
            page.wait_for_selector(wait, timeout=15000)
            page.wait_for_timeout(400)

        def dialog(action):
            """記下確認對話框的文字，再按「確定」或「取消」"""
            page.wait_for_selector('.dialog', timeout=5000)
            dialogs.append(page.locator('.dialog').inner_text())
            page.locator('.dialog button', has_text='取消' if action == 'cancel' else '確定').click() if action == 'cancel' else page.click('.dialog .btn-primary')
            page.wait_for_timeout(400)

        def pend(i):
            """待回答某一題的欄位與按鈕（舊：卡片裡；新：點左邊那題，右邊面板）"""
            if NEW:
                page.locator(sel_item('pending-item', i)).click()
                page.wait_for_selector('[data-role=pending-panel][data-id="%s"]' % i)
                return page.locator('[data-role=pending-panel]')
            return page.locator(sel_item('pending-item', i))

        def pend_wait_gone(i):
            page.wait_for_function("(id) => !document.querySelector('[data-role=pending-item][data-id=\"' + id + '\"]')", arg=i, timeout=8000)
            page.wait_for_timeout(300)

        # ── 待回答 ──
        goto('pending', '[data-role=pending-item]')
        pend('aip_01').locator('[data-act=ignore]').click()                       # 略過
        pend_wait_gone('aip_01')
        box = pend('aip_02')                                                       # AI 擬答（按一次）→ 改答案 → 上架
        box.locator('[data-act=draft]').click()
        page.wait_for_function("() => (document.querySelector('[data-role=ed-a]') || {}).value", timeout=8000)
        box = pend('aip_02')
        box.locator('[data-role=ed-a]').fill('改過的答案（示範）')
        box.locator('[data-act=publish]').click()
        pend_wait_gone('aip_02')
        if not NEW:
            box = pend('aip_03')                                                   # 自己寫 → 上架
            box.locator('[data-act=write]').click()
        else:
            box = pend('aip_03')
        page.locator('[data-role=ed-a]').fill('自己寫的答案（示範）')
        box.locator('[data-act=publish]').click()
        pend_wait_gone('aip_03')

        # ── 知識庫 ──
        goto('kb', '[data-role=kb-item]')
        if NEW:
            page.click('[data-role=kb-status] [data-s=all]')
            page.wait_for_timeout(200)

        def kb_act(i, act):
            row = page.locator(sel_item('kb-item', i))
            if NEW:
                row.locator('[data-role=dots]').click()
                row.locator('.aim-menu [data-act=%s]' % act).click()
            else:
                row.locator('[data-act=%s]' % act).click()
            return row

        kb_act('kb001', 'edit')                                                    # 編輯存檔
        page.locator('[data-role=ed-a]').fill('改過的知識庫答案（示範）')
        page.locator('[data-act=save]').click()
        page.wait_for_function("() => !document.querySelector('[data-role=ed-a]')", timeout=8000)
        page.wait_for_timeout(300)
        kb_act('kb002', 'off')                                                     # 下架
        page.wait_for_function("() => document.querySelector('[data-role=kb-item][data-id=\"kb002\"]').getAttribute('data-status') === 'off'", timeout=8000)
        kb_act('kb013', 'on')                                                      # 上架
        page.wait_for_function("() => document.querySelector('[data-role=kb-item][data-id=\"kb013\"]').getAttribute('data-status') === 'live'", timeout=8000)
        kb_act('kb003', 'hist')                                                    # 看歷史 → 回到這個版本 → 存檔
        page.wait_for_selector('[data-role=kb-hist-row]')
        page.locator('[data-role=kb-hist-row]').last.locator('[data-act=restore]').click()
        page.wait_for_selector('[data-role=ed-a]')
        page.locator('[data-act=save]').click()
        page.wait_for_function("() => !document.querySelector('[data-role=ed-a]')", timeout=8000)
        page.wait_for_timeout(300)
        page.click('[data-act=kb-new]')                                            # 新增一題：存成草稿、直接上架
        page.wait_for_selector('[data-role=kb-new-host] [data-role=ed-q]')
        page.fill('[data-role=kb-new-host] [data-role=ed-q]', '新增的題目一（示範）')
        page.fill('[data-role=kb-new-host] [data-role=ed-a]', '新增的答案一（示範）')
        page.click('[data-act=new-draft]')
        page.wait_for_function("() => !document.querySelector('[data-role=kb-new-host] [data-role=ed-q]')", timeout=8000)
        page.click('[data-act=kb-new]')
        page.wait_for_selector('[data-role=kb-new-host] [data-role=ed-q]')
        page.fill('[data-role=kb-new-host] [data-role=ed-q]', '新增的題目二（示範）')
        page.fill('[data-role=kb-new-host] [data-role=ed-a]', '新增的答案二（示範）')
        page.click('[data-act=new-live]')
        page.wait_for_function("() => !document.querySelector('[data-role=kb-new-host] [data-role=ed-q]')", timeout=8000)
        page.wait_for_timeout(300)

        # ── 暫停／恢復／匯入（第一個分頁） ──
        goto('pending', '[data-role=top-state]')

        def top(act):
            if NEW:
                page.click('[data-role=ai-top] [data-role=dots]')
                page.click('[data-role=ai-top] .aim-menu [data-act=%s]' % act)
            else:
                page.click('[data-act=%s]' % act)

        top('pause'); dialog('cancel')                                             # 暫停：確認取消
        top('pause'); dialog('ok')                                                 # 暫停：確認
        page.wait_for_function("() => document.querySelector('[data-role=top-state]').textContent === '小幫手已暫停'", timeout=8000)
        top('pause'); dialog('ok')                                                 # 恢復
        page.wait_for_function("() => document.querySelector('[data-role=top-state]').textContent === '小幫手運作中'", timeout=8000)
        top('import'); dialog('cancel')                                            # 匯入：確認取消
        top('import'); dialog('ok')                                                # 匯入：確認
        page.wait_for_selector('.toast:has-text("匯入 3 題，略過 1 題")', timeout=8000)
        res = {'timeline': mock.timeline, 'dialogs': dialogs, 'leaked': mock.leaked,
               'ai_ops': [e for e in mock.timeline if e['k'] == 'svc'], 'tally': dict(S.TALLY)}
        browser.close()
    httpd.shutdown()
    open(out, 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False, indent=1, sort_keys=True))
    kinds = {}
    for e in res['timeline']:
        k = e.get('action') or e.get('op')
        kinds[k] = kinds.get(k, 0) + 1
    print('時間線 %d 筆 %s；確認對話框 %d 個；AI 相關 svc 呼叫 %d 次 → %s' % (len(res['timeline']), kinds, len(dialogs), len(res['ai_ops']), out))


main()
