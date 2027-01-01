#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：匯款清單「例行款＋手動新增匯款」（2026-12-08，docs/remit/progress.md）。全部假名、零真實網路。
2026-12-08 起清單頂端有「單位」下拉選單（一次只看一個單位），各情境先選好單位再驗；⑤ 專驗下拉選單本身。
匯款清單相關的後端動作交給 remit_gas_bridge.mjs（真的 Approvals.gs 放在 node vm 裡、記憶體假資料），其餘照 common.MockBackend。

① 光復會計（手機 400px）：清單有「例行／手動」標籤、＋新增匯款；別單位（央廚）的那筆沒有修改／填金額；標記已匯款；
   新增一筆單次匯款 → 刪除（寫原因）；例行款分頁、新增例行款（每月填金額）；每個畫面不撐出橫向捲軸。
② 一般有匯款清單權限、不是會計（手機 400px）：看不到「新增」與修改類按鈕。
③ admin（電腦 1280）：央廚電費「填金額」→ 標記已匯款。
截圖存 REMIT_SHOTS（預設系統暫存資料夾 remit-recur-shots，不進 repo）。
"""
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
from common import MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8831
SHOT_DIR = os.environ.get('REMIT_SHOTS') or os.path.join(__import__('tempfile').gettempdir(), 'remit-recur-shots')
BRIDGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'remit_gas_bridge.mjs')
REMIT_ACTIONS = ('apvRemit', 'apvRecur', 'apvVendor', 'apvAcct')

common.USERS['remitacct'] = {'password': 'e2e-remitacct', 'user': {'id': 'u909', 'name': '王會計', 'role': 'remit', 'node': ''}, 'perms': ['platform.self', 'platform.remit']}
common.USERS['remitone'] = {'password': 'e2e-remitone', 'user': {'id': 'u921', 'name': '測試戌', 'role': 'remit', 'node': ''}, 'perms': ['platform.self', 'platform.remit']}
common.USERS['remitview'] = {'password': 'e2e-remitview', 'user': {'id': 'u921', 'name': '測試戌', 'role': 'remit', 'node': ''}, 'perms': ['platform.self', 'platform.remit']}


class Bridge:
    def __init__(self):
        self.p = subprocess.Popen(['node', BRIDGE], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        assert json.loads(self.p.stdout.readline()).get('ready')
        self.calls = []

    def call(self, who, action, payload):
        self.calls.append((who, action))
        self.p.stdin.write(json.dumps({'who': who, 'action': action, 'payload': payload}, ensure_ascii=False) + '\n')
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def seed_pnl(self):
        self.p.stdin.write(json.dumps({'bridge': 'seedPnl'}) + '\n')
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


class RemitMock(MockBackend):
    def __init__(self, base, bridge):
        super().__init__(base)
        self.bridge = bridge

    def apv_action(self, action, payload, token=''):
        if action.startswith(REMIT_ACTIONS):
            who = (token or '').replace('e2e-token-', '')
            if who == 'remitone':   # 只看得到光復一個單位的人：後端只回光復的列，前端不能多露出別的單位
                res = self.bridge.call('remitview', action, payload)
                if action == 'apvRemitList' and res.get('ok'):
                    res['data']['rows'] = [r for r in res['data']['rows'] if r.get('unit') == 'mala-gf']
                return res
            return self.bridge.call(who, action, payload)
        return super().apv_action(action, payload, token)


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=True)


def no_hscroll(page, label):
    w = page.evaluate('[document.documentElement.scrollWidth, window.innerWidth]')
    check(w[0] <= w[1], '%s：沒有橫向捲軸（%d ≤ %d）' % (label, w[0], w[1]))


def go(page, hash_):
    page.evaluate("location.hash = '%s'" % hash_)
    page.wait_for_timeout(300)


def wait_rows(page, sel, n=None):
    page.wait_for_selector(sel, state='attached', timeout=10000)
    if n is not None:
        page.wait_for_function("([s, n]) => document.querySelectorAll(s).length === n", arg=[sel, n], timeout=10000)


def row(page, text):
    return page.locator('[data-role="remit-row"]', has_text=text)


def pick_unit(page, unit):
    page.select_option('#remit-unit', unit)
    page.wait_for_timeout(200)


def unit_opts(page):
    return page.eval_on_selector_all('#remit-unit option', 'els => els.map((e) => [e.value, e.textContent.trim()])')


def dialog_click(page, label):
    page.locator('.dialog-actions button', has_text=label).click()


# 2026-12-23 改外觀：每列只留一顆主按鈕，其餘動作收進「⋯」；手機（≤860px）一列不放按鈕，點進去（底部面板）才有動作。
ACT_LABEL = {'mark': '標記已匯款', 'fill': '填金額', 'set-bank': '設定帳戶', 'detail': '明細', 'edit': '修改', 'skip': '本月跳過', 'delete': '刪除', 'unmark': '取消已匯款'}


def do_act(page, rowloc, act):
    """在匯款清單某一列做某個動作：電腦＝主按鈕直接點、其餘先開「⋯」再點選單項目；手機＝點那一列開面板、按面板上的按鈕。每一步都用真的滑鼠點（元素被擋住會點不到）"""
    if page.viewport_size['width'] <= 860:
        rowloc.locator('td.c-main').first.click()
        page.wait_for_selector('.dialog [data-role="remit-panel"]', timeout=5000)
        page.locator('.dialog .dialog-actions button', has_text=ACT_LABEL[act]).click()
        return
    btn = rowloc.locator('.rmx-main[data-act="%s"]' % act)
    if btn.count():
        btn.click()
        return
    rowloc.locator('[data-role="dots"]').click()
    rowloc.locator('.rmx-menu [data-act="%s"]' % act).click()


def main():
    httpd, base = start_server(PORT)
    bridge = Bridge()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            mock = RemitMock(base, bridge)

            # ① 光復會計，手機 400
            ctx = browser.new_context(viewport={'width': 400, 'height': 860})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'remitacct')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]')
            opts = unit_opts(page)
            check(sorted(o[0] for o in opts) == ['ck', 'mala-gf'], '① 單位下拉選單：只有清單裡有款項的兩個單位 ' + str(opts))
            gf_name = [o[1] for o in opts if o[0] == 'mala-gf'][0].split('｜')[0]
            ck_name = [o[1] for o in opts if o[0] == 'ck'][0].split('｜')[0]
            check('全部' not in ' '.join(o[1] for o in opts), '① 單位下拉選單沒有「全部」這一項')
            shot(page, 'm400-list-default-unit')
            check(gf_name == '小辛辣・新竹光復' and ck_name == '中央工廠（央廚）', '① 同名的光復前面帶品牌、央廚名稱不變：%s／%s' % (gf_name, ck_name))
            pick_unit(page, 'ck')
            wait_rows(page, '[data-role="remit-row"]', 1)
            check(page.locator('[data-role="remit-row"]', has_text='電費').count() == 1 and row(page, '店面租金').count() == 0, '① 選 %s：只看到自己的電費，沒有光復的任何一筆' % ck_name)
            check('合計 0 元' in page.inner_text('[data-role="sum"]') and '97,100' not in page.inner_text('[data-role="sum"]'), '① 選 %s：合計只算自己的（待填金額不算）' % ck_name)
            shot(page, 'm400-list-unit-ck')
            pick_unit(page, 'mala-gf')
            wait_rows(page, '[data-role="remit-row"]', 3)
            check('97,100' in page.inner_text('[data-role="sum"]') and row(page, '電費').count() == 0, '① 選 %s：3 筆、合計 97,100，沒有央廚的電費' % gf_name)
            check(page.locator('[data-role="kind"]', has_text='例行').count() == 1 and page.locator('[data-role="kind"]', has_text='手動').count() == 1, '① 清單：例行 1 筆、手動 1 筆標籤（光復）')
            check(page.locator('[data-act="add"]', has_text='新增匯款').count() == 1, '① 會計看得到「＋ 新增匯款」')
            rent = row(page, '店面租金')
            check(rent.locator('[data-act="skip"]').count() == 1 and rent.locator('[data-act="edit"]').count() == 1 and row(page, '臨時清運費').locator('[data-act="delete"]').count() == 1, '① 光復的例行款有本月跳過、手動款有刪除')
            check(row(page, '11 月貨款').locator('[data-act="mark"]').count() == 1, '① 原本的單位請款照舊有「標記已匯款」')
            shot(page, 'm400-list')
            no_hscroll(page, '① 匯款清單 400px')
            # 標記已匯款（例行款虛擬列）
            do_act(page, rent, 'mark')
            page.wait_for_selector('.dialog', timeout=5000)
            dialog_click(page, '確定已匯款')
            wait_rows(page, '[data-role="remit-row"]', 2)
            check(row(page, '店面租金').count() == 0, '① 租金標記已匯款後離開待出帳')
            check(('remitacct', 'apvRemitMark') in bridge.calls, '① 前端送 apvRemitMark（虛擬列代號）')
            # 新增一筆單次匯款
            page.locator('[data-act="add"]', has_text='新增匯款').click()
            page.wait_for_selector('[data-role="manual-form"]', timeout=5000)
            shot(page, 'm400-add-manual')
            no_hscroll(page, '① 新增匯款表單 400px')
            page.select_option('#xf-vendor', label='範例冷凍行')
            check(page.input_value('#xf-unit') == 'mala-gf', '① 只負責一個單位 → 單位自動選好')
            page.select_option('#xf-cat', 'misc')
            page.fill('#xf-amount', '1,200')
            page.fill('#xf-desc', 'e2e 臨時繳費')
            dialog_click(page, '儲存')
            wait_rows(page, '[data-role="remit-row"]', 3)
            check(row(page, 'e2e 臨時繳費').count() == 1 and '1,200' in row(page, 'e2e 臨時繳費').inner_text(), '① 新增的單次匯款出現在待出帳、金額 1,200')
            # 刪除（寫原因）
            do_act(page, row(page, 'e2e 臨時繳費'), 'delete')
            page.wait_for_selector('#xf-reason', timeout=5000)
            page.fill('#xf-reason', '輸入錯誤')
            dialog_click(page, '確定刪除')
            wait_rows(page, '[data-role="remit-row"]', 2)
            check(row(page, 'e2e 臨時繳費').count() == 0, '① 刪除後不在清單')
            # 例行款分頁
            go(page, '#/remit/recur')
            wait_rows(page, '[data-role="recur-row"]', 2)
            r_rent = page.locator('[data-role="recur-row"]', has_text='店面租金')
            r_elec = page.locator('[data-role="recur-row"]', has_text='電費')
            check(r_rent.locator('.c-unit').text_content().strip() == '小辛辣・新竹光復', '① 例行款清單的光復單位帶品牌')
            check(r_rent.locator('[data-act="edit"]').count() == 1 and r_elec.locator('[data-act="edit"]').count() == 0, '① 例行款：自己單位的可編輯、央廚的不行')
            check('已匯款' in r_rent.inner_text() and '每月填' in r_elec.inner_text(), '① 例行款：本月狀態（租金已匯款）、電費金額「每月填」')
            shot(page, 'm400-recur')
            no_hscroll(page, '① 例行款分頁 400px')
            page.locator('[data-act="add"]', has_text='新增例行款').click()
            page.wait_for_selector('[data-role="rule-form"]', timeout=5000)
            shot(page, 'm400-add-recur')
            no_hscroll(page, '① 新增例行款表單 400px')
            page.select_option('#xf-vendor', label='範例電力公司')
            cat_labels = page.eval_on_selector_all('#xf-cat option', 'els => els.map((e) => e.textContent.trim())')
            check(all(x in cat_labels for x in ['店舖租金', '水費', '電費', '天然氣(扣繳)']) and '瓦斯(現金)' not in cat_labels, '① 例行款科目多店舖租金、水費、電費、天然氣(扣繳)（名稱同損益）')
            page.select_option('#xf-cat', 'ngas')
            page.check('#xf-mode-monthly')
            page.fill('#xf-day', '31')
            page.fill('#xf-desc', '瓦斯費')
            dialog_click(page, '儲存')
            wait_rows(page, '[data-role="recur-row"]', 3)
            check(page.locator('[data-role="recur-row"]', has_text='瓦斯費').locator('[data-act="edit"]').count() == 1, '① 新增的例行款出現、可編輯')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]', 3)
            check(page.input_value('#remit-unit') == 'mala-gf', '① 重新進清單：記住上次選的單位（%s）' % gf_name)
            gas = row(page, '瓦斯費')
            check(gas.locator('[data-act="fill"]').count() == 1 and gas.locator('[data-act="mark"]').count() == 0, '① 新例行款（每月填）本月出現、要先填金額、沒有標記按鈕')
            do_act(page, gas, 'fill')
            page.wait_for_selector('#xf-fill', timeout=5000)
            page.fill('#xf-fill', '2345')
            dialog_click(page, '儲存')
            page.wait_for_function("() => { const r = [...document.querySelectorAll('[data-role=remit-row]')].find((x) => x.textContent.includes('瓦斯費')); return r && r.querySelector('[data-act=mark]'); }", timeout=10000)
            check('2,345' in row(page, '瓦斯費').inner_text() and '天然氣(扣繳)' in row(page, '瓦斯費').text_content(), '① 填好金額後出現「標記已匯款」、金額 2,345、科目天然氣(扣繳)（手機列只顯示對象與金額，科目在面板與電腦版）')
            ctx.close()

            # ⑤ 單位下拉選單（2026-12-08 主管：每個單位的匯款清單不混在一起）
            # ⑤a 兩個單位都看得到的人（手機 400）：預設、切換、已匯款分頁各自合計、記住上次選的
            ctx = browser.new_context(viewport={'width': 400, 'height': 860})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'remitacct')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]')
            opts = unit_opts(page)
            # 此時央廚有 1 筆待出帳（電費，待填金額）、光復 2～3 筆；單位名稱排序「中央工廠（央廚）」在「新竹光復」前，兩個都有待出帳 → 預設央廚
            check(page.input_value('#remit-unit') == 'ck' and len(opts) == 2, '⑤a 預設選第一個有待出帳的單位（央廚）；選單 %s' % [o[1] for o in opts])
            check(all('｜待出帳 ' in o[1] for o in opts), '⑤a 每個單位旁邊標待出帳筆數')
            pick_unit(page, 'mala-gf')
            wait_rows(page, '[data-role="remit-row"]')
            gf_rows = page.locator('[data-role="remit-row"]').count()
            page.locator('.rmx-segb[data-state="paid"]').click()
            page.wait_for_function("() => [...document.querySelectorAll('[data-role=remit-row]')].some((x) => x.dataset.state === 'paid')", timeout=10000)
            paid_gf = page.locator('[data-role="remit-row"]').count()
            check(page.locator('[data-role="remit-row"][data-state="pending"]').count() == 0 and '已匯款 %d 筆' % paid_gf in page.inner_text('[data-role="sum"]'), '⑤a 已匯款分頁（光復）：%d 筆都是已匯款，合計只算光復' % paid_gf)
            pick_unit(page, 'ck')
            check(page.locator('[data-role="remit-row"]').count() == 0 and '央廚' in page.inner_text('[data-role="empty"]'), '⑤a 已匯款分頁切到央廚：這個月央廚沒有已匯款，空訊息帶單位名稱')
            shot(page, 'm400-paid-unit-ck-empty')
            page.locator('.rmx-segb[data-state="all"]').click()
            page.wait_for_selector('[data-role="remit-row"]', timeout=10000)
            check(page.locator('[data-role="remit-row"]', has_text='電費').count() == 1 and page.locator('[data-role="remit-row"]').count() == 1, '⑤a 「全部」分頁選央廚：只有央廚那 1 筆')
            no_hscroll(page, '⑤a 單位選單＋清單 400px')
            page.reload()
            wait_rows(page, '[data-role="remit-row"]')
            check(page.input_value('#remit-unit') == 'ck', '⑤a 重新整理後記住上次選的單位（央廚）')
            ctx.close()

            # ⑤b 只看得到光復一個單位的人（手機 400）：選單只有一項、看不到央廚、行為照舊
            ctx = browser.new_context(viewport={'width': 400, 'height': 860})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'remitone')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]')
            opts = unit_opts(page)
            check(len(opts) == 1 and opts[0][0] == 'mala-gf', '⑤b 只看得到光復的人：下拉選單只有一項 ' + str(opts))
            body = page.inner_text('body')
            check('電費' not in body and row(page, '11 月貨款').count() == 1, '⑤b 看不到央廚的款項，光復的照常列出')
            check(page.locator('[data-act="mark"]').count() >= 1, '⑤b 光復的標記已匯款照舊')
            shot(page, 'm400-list-single-unit')
            no_hscroll(page, '⑤b 單一單位 400px')
            ctx.close()

            # ⑤c 電腦 1280：選單位後「＋ 新增匯款」預設帶目前單位；匯出檔名帶單位
            ctx = browser.new_context(viewport={'width': 1280, 'height': 860})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'admin')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]')
            pick_unit(page, 'ck')
            page.locator('[data-act="add"]', has_text='新增匯款').click()
            page.wait_for_selector('[data-role="manual-form"]', timeout=5000)
            check(page.input_value('#xf-unit') == 'ck', '⑤c 目前選央廚 → 新增匯款的單位預設央廚')
            shot(page, 'd1280-add-default-unit')
            dialog_click(page, '取消')
            pick_unit(page, 'mala-gf')
            page.locator('[data-act="add"]', has_text='新增匯款').click()
            page.wait_for_selector('[data-role="manual-form"]', timeout=5000)
            check(page.input_value('#xf-unit') == 'mala-gf', '⑤c 切到光復 → 新增匯款的單位預設光復')
            form_opts = page.locator('#xf-unit option').all_inner_texts()
            check('小辛辣・新竹光復' in form_opts and '墨竹亭・新竹光復' in form_opts, '⑤c 新增匯款的單位選單：兩家光復都帶品牌（墨竹亭光復沒有款項也一樣） ' + str(form_opts))
            check([t for t in form_opts if '新竹金山' in t] == ['新竹金山', '新竹金山'], '⑤c 兩家新竹金山不帶品牌')
            form_vals = [v for v in page.eval_on_selector_all('#xf-unit option', 'els => els.map((e) => e.value)') if v]
            want = ['ck', 'mzt-gf', 'mzt-js', 'mala-gf', 'yiwu-js']
            check([v for v in form_vals if v in want] == want, '⑤c 單位選單照共用順序（央廚、墨竹亭、小辛辣、一悟） ' + str(form_vals))
            shot(page, 'd1280-add-unit-brand')
            dialog_click(page, '取消')
            with page.expect_download() as dl:
                page.locator('[data-act="export"]').click()
            fname = dl.value.suggested_filename
            check(gf_name in fname, '⑤c 匯出檔名帶單位名稱：' + fname)
            csv_text = open(dl.value.path(), encoding='utf-8-sig').read()
            check('電費' not in csv_text and '臨時清運費' in csv_text, '⑤c 匯出內容只有目前單位（光復）的款項')
            check('小辛辣・新竹光復' in csv_text, '⑤c 匯出 CSV 單位欄帶品牌')
            ctx.close()

            # ② 一般 platform.remit（不是會計）
            ctx = browser.new_context(viewport={'width': 400, 'height': 860})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'remitview')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]')
            pick_unit(page, 'mala-gf')
            check(page.locator('[data-act="add"]').count() == 0 and page.locator('[data-act="edit"],[data-act="skip"],[data-act="delete"],[data-act="fill"]').count() == 0, '② 一般匯款清單權限：沒有新增、修改、跳過、刪除、填金額')
            check(page.locator('[data-act="mark"]').count() >= 1, '② 一般匯款清單權限：仍可標記已匯款')
            go(page, '#/remit/recur')
            wait_rows(page, '[data-role="recur-row"]')
            check(page.locator('[data-act="add"]').count() == 0 and page.locator('[data-act="edit"],[data-act="toggle"]').count() == 0, '② 例行款分頁只能看')
            shot(page, 'm400-recur-viewonly')
            ctx.close()

            # ③ admin 電腦版：央廚電費填金額 → 標記已匯款
            ctx = browser.new_context(viewport={'width': 1280, 'height': 860})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'admin')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]')
            shot(page, 'd1280-list-default')
            pick_unit(page, 'ck')
            wait_rows(page, '[data-role="remit-row"]', 1)
            shot(page, 'd1280-list')
            do_act(page, row(page, '電費'), 'fill')
            page.wait_for_selector('#xf-fill', timeout=5000)
            page.fill('#xf-fill', '4321')
            dialog_click(page, '儲存')
            page.wait_for_function("() => { const r = [...document.querySelectorAll('[data-role=remit-row]')].find((x) => x.textContent.includes('電費') && !x.textContent.includes('瓦斯')); return r && r.querySelector('[data-act=mark]'); }", timeout=10000)
            n = page.locator('[data-role="remit-row"]').count()
            do_act(page, row(page, '月電費'), 'mark')
            page.wait_for_selector('.dialog', timeout=5000)
            dialog_click(page, '確定已匯款')
            wait_rows(page, '[data-role="remit-row"]', n - 1)
            check(row(page, '月電費').count() == 0, '③ admin 填金額後標記已匯款 → 離開待出帳')
            no_hscroll(page, '③ 電腦版 1280')
            ctx.close()

            # ④ 自動讓位：已匯款列與例行款分頁的字照主管確認頁（手機 400）
            sd = bridge.seed_pnl()
            check(sd.get('ok'), '④ 準備：房租、水費例行款＋電費、天然氣手動款已匯款，假裝損益回了結果')
            mm = '%d 月' % int(sd['month'][5:7])
            pm = '%d 月' % int(sd['prev'][5:7])
            ctx = browser.new_context(viewport={'width': 400, 'height': 860})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'remitacct')
            go(page, '#/remit/list')
            wait_rows(page, '[data-role="remit-row"]')
            pick_unit(page, 'mala-gf')
            page.locator('.rmx-segb[data-state="paid"]').click()
            page.wait_for_function("() => [...document.querySelectorAll('[data-role=remit-row]')].some((x) => x.textContent.includes('光復店租'))", timeout=10000)
            pnl = lambda t: row(page, t).locator('[data-role="pnl"]').text_content().strip()   # 手機列只放對象與金額，損益句在面板與電腦版；DOM 裡一直都在
            want = {
                '光復店租': '已入損益：新竹光復 %s店舖租金 85,000（取代每月固定 85,000）' % mm,
                '本月電費': '已入損益：新竹光復 %s電費 6,420' % mm,
                '自來水': '沒有重複入帳：損益已有自己填的 %s水費 1,900，沿用那筆' % mm,
                '天然氣': '等待入損益（每 15 分鐘自動送）',
                '上月電費': '沒有入損益：%s損益已定稿，請會計決定要不要記到本月' % pm,
            }
            for k, v in want.items():
                got = pnl(k)
                check(got == v, '④ 已匯款列「%s」：%s' % (k, v) + ('' if got == v else ' ← 實際：' + got))
            check(row(page, '上月電費').locator('.remit-pnl-bad').count() == 1 and row(page, '光復店租').locator('.remit-pnl-bad').count() == 0, '④ 沒入損益的那筆標紅，其他不標紅')
            body = page.inner_text('body')
            check(not any(c in body for c in ['ACC_CONFLICT', 'MONTH_FINALIZED', 'A084', 'A065', 'A066', 'A068', 'HUMAN']), '④ 畫面沒有代碼（ACC_CONFLICT、MONTH_FINALIZED、A084…）')
            shot(page, 'm400-paid-pnl')
            no_hscroll(page, '④ 已匯款＋損益狀況 400px')
            do_act(page, row(page, '光復店租'), 'detail')
            page.wait_for_selector('.dialog [data-role="pnl"]', timeout=5000)
            check(page.locator('.dialog [data-role="pnl"]').inner_text().strip() == want['光復店租'], '④ 明細視窗也有同一句')
            shot(page, 'm400-paid-detail')
            dialog_click(page, '關閉')
            go(page, '#/remit/recur')
            wait_rows(page, '[data-role="recur-row"]')
            lines = lambda t: [page.locator('[data-role="recur-row"]', has_text=t).locator(k).text_content().strip() for k in ('[data-role="pnl-rule"]', '[data-role="month-text"]')]
            check(lines('光復店租') == ['推損益：店舖租金，付款當月取代損益的每月固定', '本月：已匯款、已入損益'], '④ 例行款分頁房租兩行 ' + '／'.join(lines('光復店租')))
            check(lines('自來水') == ['推損益：水費，若損益已有自己填或上傳的金額就沿用那筆', '本月：已匯款、沿用損益自己填的金額'], '④ 例行款分頁水費兩行 ' + '／'.join(lines('自來水')))
            shot(page, 'm400-recur-pnl')
            no_hscroll(page, '④ 例行款分頁（兩行）400px')
            ctx.close()

            browser.close()
            check(mock.leaked == [], '全程沒有請求流出到真後端')
    finally:
        bridge.close()
        httpd.shutdown()
    print('截圖：' + SHOT_DIR)
    finish()


if __name__ == '__main__':
    main()
