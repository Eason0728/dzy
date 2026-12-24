#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ⑱c：績效評核「題目設定」鎖品牌（2026-12-25）。全程 mock、假資料、零真實網路。

後端 evBankGet 回 access（Eval.gs evAdminBrands_）時，畫面：
① 只有自己品牌（墨竹亭店長）：品牌下拉只有一個且鎖住；題目、KPI 範本可存；時薪級距、等第表唯讀（沒有儲存鈕）；沒有匯入、沒有搬題目；
   網址要 mala → 送 auto:true，後端改回 mzt，存檔帶的也是 mzt。
② 全部品牌管理者：四個品牌、全部可改、有匯入；小辛辣有「從舊網站搬題目」。
③ 總部非人資部門（沒有題庫品牌）：一張卡片寫「你的單位目前沒有可設定的題目」，沒有品牌下拉、沒有錯誤代碼。
④ 舊後端（沒有 access）：照舊四品牌全部可改（上線時前端先上也不壞）。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8776
ALL = ['mzt', 'mala', 'yiwu', 'ck']
LV = ['五', '四', '三', '二', '一']
BANK = {'pt_att': [{'key': 'a1', 'ord': 1, 'label': '準時', 'levels': LV}], 'pt_perf': [{'key': 'p1', 'ord': 1, 'label': '出餐', 'levels': LV}],
        'ft_att': [{'key': 'f1', 'ord': 1, 'label': '帶人', 'levels': LV}]}
TPLS = {'ft': [{'key': 'k1', 'ord': 1, 'type': '技能', 'label': '營業額', 'target': '', 'a': '', 'b': '', 'c': '', 'd': '', 'weight': 70}]}
WAGE = [['90 分以上', '300'], ['89 分以下', '法定時薪']]
GRADE = [{'grade': 'A', 'min': 90, 'base': 1.2}, {'grade': 'B', 'min': 0, 'base': 1}]
OWN = {'all': False, 'brands': ['mzt'], 'bank': True, 'tpl': True, 'wage': False, 'grade': False, 'manage': False}
FULL = {'all': True, 'brands': ALL, 'bank': True, 'tpl': True, 'wage': True, 'grade': True, 'manage': True}


class M(MockBackend):
    mode = 'own'

    def platform_action(self, action, body):
        p = body.get('payload') or {}
        self.ev_calls = getattr(self, 'ev_calls', [])
        if action.startswith('ev'):
            self.ev_calls.append((action, p))
        if action == 'evBankGet':
            if self.mode == 'none':
                return {'ok': False, 'error': 'forbidden', 'message': '你的單位目前沒有可設定的題目（題目由各品牌的主管設定）', 'reason': 'no_brand'}
            b = p.get('brand')
            if self.mode == 'own' and b != 'mzt':
                if p.get('auto') is True:
                    b = 'mzt'
                else:
                    return {'ok': False, 'error': 'forbidden', 'message': '你只能看、改自己品牌（墨竹亭）的題目設定'}
            data = {'brand': b, 'bank': BANK, 'tpls': TPLS, 'wage': WAGE, 'grade': GRADE}
            if self.mode == 'own':
                data['access'] = OWN
            elif self.mode == 'full':
                data['access'] = FULL
            return {'ok': True, 'data': data}
        if action in ('evBankSave', 'evTplSave', 'evWageSave', 'evGradeSave'):
            return {'ok': True, 'data': {'count': 1, 'total': 70}}
        if action == 'evMe':
            return {'ok': True, 'data': {'evaluable': False, 'quarter': '2026-Q4', 'windowOpen': False, 'perms': {'admin': True}}}
        if action == 'evNewbieList':
            return {'ok': True, 'data': {'items': []}}
        return super().platform_action(action, body)


def open_settings(page, base, query=''):
    page.goto(base + '/index.html#/eval/settings' + query)
    page.wait_for_selector('#ev-brand, [data-role="no-brand"]', timeout=15000)
    page.wait_for_timeout(300)


def click_confirm(page):
    page.locator('.dialog button', has_text='確定').dispatch_event('click')


def main():
    httpd, base = start_server(PORT)
    leaked = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()

            def fresh(mode):
                ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
                page = ctx.new_page()
                mock = M(base)
                mock.mode = mode
                mock.install(page)
                login(page, base, 'admin')
                return ctx, page, mock

            # ① 只有自己品牌
            ctx, page, mock = fresh('own')
            open_settings(page, base, '?brand=mala')
            gets = [p for a, p in mock.ev_calls if a == 'evBankGet']
            check(bool(gets) and gets[-1].get('auto') is True and gets[-1].get('brand') == 'mala', '① 讀設定帶 auto:true（網址要 mala）')
            opts = page.locator('#ev-brand option').evaluate_all('(l) => l.map((o) => o.value)')
            check(opts == ['mzt'], '① 品牌下拉只有自己品牌：%s' % opts)
            check(page.locator('#ev-brand').is_disabled(), '① 品牌下拉鎖住')
            check(page.locator('[data-role="own-note"]').count() == 1, '① 有「只能設定自己品牌」說明')
            check(page.locator('[data-role="bank"] [data-act="save"]').count() == 3, '① 三組題目都有儲存鈕')
            check(page.locator('[data-role="tpl"] [data-act="save"]').count() == 1, '① KPI 範本有儲存鈕')
            check(page.locator('[data-role="wage"] [data-act="save"]').count() == 0 and page.locator('[data-role="wage"] input').count() == 0, '① 時薪級距沒有儲存鈕、沒有輸入框')
            check(page.locator('[data-role="grade"] [data-act="save"]').count() == 0 and page.locator('[data-role="grade"] input').count() == 0, '① 等第表沒有儲存鈕、沒有輸入框')
            check(page.locator('[data-role="wage"] [data-role="ro"]').count() == 1 and '300' in page.locator('[data-role="wage"]').inner_text(), '① 時薪級距唯讀顯示內容')
            check(page.locator('[data-role="grade"] [data-role="ro"]').count() == 1 and '1.2' in page.locator('[data-role="grade"]').inner_text(), '① 等第表唯讀顯示內容')
            check(page.locator('[data-role="import"]').count() == 0 and page.locator('#ev-imp').count() == 0, '① 沒有匯入舊成績')
            check(page.locator('[data-act="seed"]').count() == 0, '① 沒有搬題目')
            page.locator('[data-role="bank"][data-set="pt_att"] [data-act="save"]').click()
            click_confirm(page)
            page.wait_for_function("() => /已儲存|失敗/.test(document.querySelector('[data-role=\"bank\"][data-set=\"pt_att\"] [data-role=\"msg\"]').textContent)", timeout=10000)
            saves = [p for a, p in mock.ev_calls if a == 'evBankSave']
            check(len(saves) == 1 and saves[0].get('brand') == 'mzt', '① 存題目帶的是後端改回的 mzt：%s' % [s.get('brand') for s in saves])
            page.locator('[data-role="tpl"] [data-act="save"]').click()
            page.wait_for_function("() => /已儲存|失敗/.test(document.querySelector('[data-role=\"tpl\"] [data-role=\"msg\"]').textContent)", timeout=10000)
            tsaves = [p for a, p in mock.ev_calls if a == 'evTplSave']
            check(len(tsaves) == 1 and tsaves[0].get('brand') == 'mzt', '① 存範本帶 mzt')
            check(not any(a in ('evWageSave', 'evGradeSave', 'evImportPreview', 'evImportCommit') for a, _ in mock.ev_calls), '① 沒有送出時薪、等第、匯入')
            leaked += mock.leaked
            ctx.close()

            # ② 全部品牌管理者
            ctx, page, mock = fresh('full')
            open_settings(page, base, '?brand=mala')
            opts = page.locator('#ev-brand option').evaluate_all('(l) => l.map((o) => o.value)')
            check(sorted(opts) == sorted(ALL) and not page.locator('#ev-brand').is_disabled(), '② 四個品牌可切：%s' % opts)
            check(page.locator('[data-role="own-note"]').count() == 0, '② 沒有「只能自己品牌」說明')
            check(page.locator('[data-role="wage"] [data-act="save"]').count() == 1 and page.locator('[data-role="grade"] [data-act="save"]').count() == 1, '② 時薪、等第可存')
            check(page.locator('#ev-imp').count() == 1, '② 有匯入舊成績')
            check(page.locator('[data-act="seed"]').count() == 1, '② 小辛辣有搬題目')
            leaked += mock.leaked
            ctx.close()

            # ③ 沒有題庫品牌
            ctx, page, mock = fresh('none')
            open_settings(page, base)
            nb = page.locator('[data-role="no-brand"]')
            check(nb.count() == 1 and '沒有可設定的題目' in nb.inner_text(), '③ 顯示「你的單位目前沒有可設定的題目」')
            body = page.locator('.ev-wrap').inner_text()
            check(page.locator('#ev-brand').count() == 0 and 'forbidden' not in body and 'no_brand' not in body, '③ 沒有品牌下拉、沒有錯誤代碼')
            leaked += mock.leaked
            ctx.close()

            # ④ 舊後端（沒有 access）
            ctx, page, mock = fresh('legacy')
            open_settings(page, base, '?brand=yiwu')
            opts = page.locator('#ev-brand option').evaluate_all('(l) => l.map((o) => o.value)')
            check(sorted(opts) == sorted(ALL) and page.locator('#ev-brand').input_value() == 'yiwu', '④ 舊後端：四個品牌、停在 yiwu')
            check(page.locator('[data-role="wage"] [data-act="save"]').count() == 1 and page.locator('[data-role="grade"] [data-act="save"]').count() == 1 and page.locator('#ev-imp').count() == 1, '④ 舊後端：時薪、等第、匯入照舊可用')
            leaked += mock.leaked
            ctx.close()
            browser.close()
    finally:
        httpd.shutdown()
    check(not leaked, '沒有請求流到真實網路：%s' % leaked[:3])
    finish()


if __name__ == '__main__':
    main()
