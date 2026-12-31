#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：待我簽多一區「所有人待簽的單」（2026-12-31，只給系統管理員、只能看）。全部假名、全程 mock、零真實網路。

① 1280：自己的單之後多一區、不重複列；點別人的單只看得到明細與進度，沒有任何動作；一鍵核定與張數合計不含這一區；核准後兩區一起更新。
② apvList 失敗：只壞這一區、按重試回來；自己的一鍵核定照常。
③ 手機 390＋特大字級：清單與整頁明細不橫向捲動、沒有動作鈕。
④ 店長（非 admin）：沒有這一區、不發 apvList。
截圖存 APV_ALL_SHOTS（預設系統暫存資料夾的 shots-apv-sign-all，不進 repo）。
"""
import os
import random
import re
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import check, finish, login, open_module, start_server
from apv_list_helpers import open_row, close_panel, wait_list
from e2e_apv_sign_oneclick import OneClickMock, sign_form, calls, decided, new_page, open_sign, overflow, dlg, BTN, ROWS, TOTAL, RESULT

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_ALL_SHOTS') or os.path.join(tempfile.gettempdir(), 'shots-apv-sign-all')
PEEK = '[data-role="apv-peek"]'
PEEK_ROWS = PEEK + ' [data-role="apv-card"]'
MINE_ROWS = '[data-role="apv-list"] [data-role="apv-card"]'
OTHERS = ['APV-261230-951', 'APV-261230-952']


class AllMock(OneClickMock):
    """apvTodo 只回「輪到管理員的」；另外兩張是別人在簽的（apvList 才有），後端照樣回 can.decide＝true 當壞例子"""

    def __init__(self, base):
        own = [sign_form('APV-261230-911', 'advance', 1200)]
        others = [sign_form('APV-261230-951', 'purchase', 88000, body={'purpose': '測試採購冰箱', 'items': [{'name': '冰箱', 'qty': 1, 'unit': '台', 'price': 88000}]}),
                  sign_form('APV-261230-952', 'advance', 640, sender={'emp': 'DZY905', 'name': '測試很長姓名的同仁', 'unit_name': '測試名稱特別長的門市一號店'})]
        super().__init__(base, own + others)
        self.apv_state['forms'] = own + others
        self.fail_list = 0

    def apv_action(self, action, payload, token=''):
        if action == 'apvList' and self.fail_list:
            self.fail_list -= 1
            self.apv_state['calls'].append((action, dict(payload), 'admin'))
            return {'ok': False, 'error': 'busy'}
        r = super().apv_action(action, payload, token)
        if action == 'apvTodo' and r.get('ok'):
            r['data']['sign'] = [f for f in r['data']['sign'] if f['id'] not in OTHERS]
        return r


def shot(page, name, full=True):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=full)


def ids(page, sel):
    return page.locator(sel).evaluate_all('els => els.map(e => e.dataset.id)')


def acts(page):
    return page.locator('[data-role="apv-panel"] [data-act]').count()


def main():
    httpd, base = start_server(PORT)
    ext = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── ① 1280 ─────────────────────────────────────
            mock = AllMock(base)
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            open_sign(page, base)
            page.wait_for_selector(PEEK_ROWS, timeout=10000)
            check(ids(page, MINE_ROWS) == ['APV-261230-911'] and sorted(ids(page, PEEK_ROWS)) == OTHERS, '★兩區不重複：%s／%s' % (ids(page, MINE_ROWS), ids(page, PEEK_ROWS)))
            head = page.inner_text(PEEK + ' .apl-peek-hd')
            check('所有人待簽的單' in head and '只能看，不能代簽' in head and '2 張' in head, '★標題與張數：%s' % head)
            page.wait_for_function("() => document.querySelector('[data-role=\"apv-peek\"]').innerText.includes('測試採購冰箱')", timeout=8000)
            text = page.inner_text(PEEK)
            check('APV-261230-951' in text and 'NT$ 88,000' in text and '卡在：' in text and ('已等' in text or '未滿 1 天' in text), '★列上有單號、金額、現在在誰那裡、等多久')
            check(page.locator(PEEK + ' button').count() == 0, '★這一區沒有任何按鈕')
            box = lambda s: page.locator(s).bounding_box()
            check(box(PEEK)['y'] > box('[data-role="apv-list"]')['y'], '排在自己的清單之後')
            summary = page.inner_text('[data-role="apv-summary"]')
            check(summary == '1 張等你簽・共 1,200 元', '★張數與金額不含這一區：%s' % summary)
            shot(page, 'sign-all-1280')

            open_row(page, 'APV-261230-951')
            panel = page.inner_text('[data-role="apv-panel"]')
            check('簽核進度' in panel and '冰箱' in panel, '點開看得到明細與簽核進度')
            check(acts(page) == 0 and page.locator('[data-role="apv-foot"]').count() == 0, '★面板沒有任何動作')
            shot(page, 'panel-other-1280', full=False)
            open_row(page, 'APV-261230-911')
            check(page.locator('[data-role="apv-foot"] [data-act="approve"]').count() == 1, '自己的單照舊有核准')
            close_panel(page)

            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            oc = page.locator(ROWS).evaluate_all('els => els.map(e => e.dataset.id)')
            check(oc == ['APV-261230-911'] and page.inner_text(TOTAL) == '已選 1 張・金額合計 NT$ 1,200', '★確認清單只有自己的單：%s' % oc)
            before = len(calls(mock, 'apvList'))
            dlg(page, '確認核定 1 張')
            page.wait_for_selector(RESULT, timeout=10000)
            check([d['id'] for d in decided(mock)] == ['APV-261230-911'], '★送出只有自己的單：%s' % decided(mock))
            dlg(page, '知道了')
            page.wait_for_selector('.dialog', state='detached')
            page.wait_for_selector('[data-role="apv-card"][data-id="APV-261230-911"]', state='detached', timeout=8000)
            check(len(calls(mock, 'apvList')) > before and sorted(ids(page, PEEK_ROWS)) == OTHERS and page.locator(BTN).is_hidden(), '★核准後兩區一起更新、按鈕收起')
            page.fill('#apl-q', '冰箱')
            page.wait_for_function("() => document.querySelectorAll('[data-role=\"apv-peek\"] [data-role=\"apv-card\"]').length === 1", timeout=8000)
            check(ids(page, PEEK_ROWS) == ['APV-261230-951'], '搜尋對這一區生效')
            ctx.close()

            # ── ② 讀取失敗與重試 ────────────────────────────
            mock = AllMock(base)
            mock.fail_list = 1
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            open_sign(page, base)
            page.wait_for_selector('[data-role="apv-peek-error"]', timeout=8000)
            check(ids(page, MINE_ROWS) == ['APV-261230-911'] and page.locator(BTN).is_visible(), '★這一區失敗不影響自己的清單與一鍵核定')
            shot(page, 'peek-error-1280')
            page.click('[data-role="apv-peek-retry"]')
            page.wait_for_selector(PEEK_ROWS, timeout=8000)
            check(sorted(ids(page, PEEK_ROWS)) == OTHERS, '★重試後讀到')
            ctx.close()

            # ── ③ 手機 390＋特大字級 ────────────────────────
            for fz in ('1', '3'):
                mock = AllMock(base)
                ctx, m = new_page(browser, mock, 390, 844, ext)
                open_sign(m, base)
                m.wait_for_selector(PEEK_ROWS, timeout=10000)
                # 登入會套帳號存的字級、蓋掉本機 dzy.fz，所以登入後才切；量新區文字真的放大，不只看屬性
                px = "parseFloat(getComputedStyle(document.querySelector('[data-role=\"apv-peek\"] .apl-peek-hd')).fontSize)"
                std = m.evaluate(px)
                m.evaluate("v => document.documentElement.setAttribute('data-fz', v)", fz)
                ratio = m.evaluate(px) / std
                want = {'1': 1.0, '3': 1.3}[fz]
                check(abs(ratio - want) < 0.02, '字級 %s 已套用：新區文字是標準的 %.2f 倍' % (fz, ratio))
                m.mouse.move(0, 0)   # 不讓滑鼠停在列上，截圖才沒有反白底色
                check(overflow(m) <= 390, '★390 寬（字級 %s）清單不橫向捲動：%s' % (fz, overflow(m)))
                wide = m.locator(PEEK + ' *').evaluate_all('els => els.filter(e => e.getBoundingClientRect().right > 390.5).map(e => e.className)')
                check(wide == [], '這一區沒有超出畫面的元件：%s' % wide[:5])
                shot(m, 'sign-all-390-fz%s' % fz)
                open_row(m, 'APV-261230-951')
                check(acts(m) == 0 and overflow(m) <= 390, '★手機整頁明細（字級 %s）沒有動作、不橫向捲動' % fz)
                shot(m, 'panel-other-390-fz%s' % fz, full=False)
                check(m.evaluate("document.documentElement.getAttribute('data-fz')") == fz, '字級 %s 到最後都沒被改掉' % fz)
                ctx.close()

            # ── ④ 非 admin ──────────────────────────────────
            mock = AllMock(base)
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            login(page, base, 'lead')
            page.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            open_module(page, 'approvals')
            page.wait_for_selector('[data-role="view-nav"] .nav-item')
            page.evaluate("location.hash = '#/approvals/sign'")
            wait_list(page, 'sign')
            page.wait_for_timeout(800)
            check(page.locator(PEEK).count() == 0 and calls(mock, 'apvList') == [], '★非 admin：沒有這一區、不發 apvList')
            ctx.close()

            check(ext == [], '沒有外網請求（只准 127.0.0.1）：%s' % ext)
            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
