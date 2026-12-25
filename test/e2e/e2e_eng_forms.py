#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程部門（新店工程＋文件圖面）整頁表單與流程。全程假資料、只連 127.0.0.1。
① 三張表單（開變更單、寫日誌、新增專案）是整頁：存檔鈕固定在底部（手機在底部四格上面）、沒有彈出框、點旁邊不會關
② 填字→按返回→再進來，字還在；切到別的模組再回來、重新整理也還在；存檔成功才清；按「放棄」也清
③ 簽回流程：上傳（含一個故意失敗、只重傳那一個）→存檔→通知廠商→廠商完工
④ 圖面檔名點得開、上傳新版舊版保留
⑤ 營運部／財務部：畫面上沒有加盟主電話、營運部沒有金額；表單網址打進去也不給填
用法：python3 test/e2e/e2e_eng_forms.py"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import MockBackend, check, finish, login, start_server  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

common.USERS.update({
    'eng': {'password': 'pv-eng', 'user': {'id': 'u-eng', 'name': '示範工程師甲', 'role': 'manager', 'node': ''}, 'perms': ['platform.eng-edit']},
    'engops': {'password': 'pv-ops', 'user': {'id': 'u-ops', 'name': '示範營運同仁', 'role': 'manager', 'node': ''}, 'perms': ['platform.eng-ops']},
    'engfin': {'password': 'pv-fin', 'user': {'id': 'u-fin', 'name': '示範會計', 'role': 'manager', 'node': ''}, 'perms': ['platform.eng-fin']},
})
P = 'eng-newstore/projects'


class Mock(MockBackend):
    def platform_action(self, action, body):
        if action == 'evMe':
            return {'ok': True, 'data': {'evaluable': False}}
        return MockBackend.platform_action(self, action, body)


def go(page, base, h):
    page.evaluate("document.querySelectorAll('.eng-root').forEach(function (e) { e.setAttribute('data-old', '1'); })")
    page.goto(base + '/index.html#/' + h)
    page.wait_for_selector('.eng-root:not([data-old])', timeout=20000)
    page.wait_for_timeout(300)


def up(page, names):
    page.locator('.eng-up-file').first.set_input_files([{'name': n, 'mimeType': 'image/jpeg', 'buffer': b'x'} for n in names])
    page.wait_for_timeout(700)


def confirm_ok(page):
    page.wait_for_selector('.dialog-actions button')
    page.locator('.dialog-actions button').last.click()
    page.wait_for_timeout(500)


def new_page(browser, base, user, w=390, h=844):
    ctx = browser.new_context(viewport={'width': w, 'height': h}, locale='zh-TW', timezone_id='Asia/Taipei')
    ctx.route(re.compile(r'^https?://(?!127\.0\.0\.1)'), lambda r: r.abort())
    page = ctx.new_page()
    page.set_default_timeout(20000)
    Mock(base).install(page)
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    login(page, base, user)
    return ctx, page, errs


def main():
    httpd, base = start_server(int(os.environ.get('ENG_E2E_PORT', '8782')))
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx, page, errs = new_page(browser, base, 'eng')

        # ① 整頁、存檔固定底部
        for form, extra in (('chg-new', '&tab=changes'), ('diary-new', '&tab=diary'), ('proj-new', '')):
            go(page, base, P + ('?id=P1' if form != 'proj-new' else '?') + extra + '&form=' + form)
            info = page.evaluate("""() => { const f = document.querySelector('.eng-root .eng-foot'); const tabs = document.querySelector('.m-tabs');
              const cs = getComputedStyle(f); const r = f.getBoundingClientRect();
              return { pos: cs.position, bottom: r.bottom, tabsTop: tabs ? tabs.getBoundingClientRect().top : null, vh: innerHeight,
                       dialogs: document.querySelectorAll('.dialog-overlay, .eng-panel, .eng-panel-w').length, scrim: document.querySelectorAll('.eng-panel-scrim').length }; }""")
            check(info['pos'] == 'fixed', '%s 存檔列固定在底部（position=%s）' % (form, info['pos']))
            check(info['tabsTop'] is None or info['bottom'] <= info['tabsTop'] + 1, '%s 存檔列在底部四格上面（%s ≤ %s）' % (form, info['bottom'], info['tabsTop']))
            check(info['dialogs'] == 0 and info['scrim'] == 0, '%s 不是彈出框（沒有 dialog／panel／scrim）' % form)
            page.mouse.click(5, 300)          # 點旁邊
            check(page.locator('.eng-fbody').count() == 1, '%s 點旁邊不會關' % form)

        # ② 草稿：填字→返回→再進來
        go(page, base, P + '?id=P1&tab=changes&form=chg-new')
        page.fill('[name=title]', '加一組示範插座')
        page.fill('[name=amt]', '12000')
        page.locator('.eng-chip:has-text("示範木作行")').click()
        page.locator('.eng-seg-b:has-text("減錢")').click()
        page.locator('.eng-back').first.click()      # 返回
        page.wait_for_selector('.eng-cg, .eng-kp')
        check(page.locator('[name=title]').count() == 0, '按返回離開了表單')
        go(page, base, P + '?id=P1&tab=changes&form=chg-new')
        check(page.input_value('[name=title]') == '加一組示範插座', '返回再進來：改什麼還在')
        check(page.input_value('[name=amt]') == '12000', '返回再進來：金額還在')
        check(page.locator('.eng-chip.is-on:has-text("示範木作行")').count() == 1, '返回再進來：廠商還在')
        check(page.locator('.eng-seg-b.is-on:has-text("減錢")').count() == 1, '返回再進來：減錢還在')
        # 切到別的模組再回來
        go(page, base, 'eng-docs/stores')
        go(page, base, P + '?id=P1&tab=changes&form=chg-new')
        check(page.input_value('[name=title]') == '加一組示範插座', '切到文件圖面再回來：字還在')
        # 重新整理
        page.reload()
        page.wait_for_selector('.eng-fbody')
        page.wait_for_timeout(500)
        check(page.input_value('[name=title]') == '加一組示範插座', '重新整理：字還在')
        # 缺欄位按存檔：不給過、講還缺什麼
        page.fill('[name=title]', '')
        page.locator('[data-act="form-ok"]').click()
        check('還沒寫改什麼' in page.locator('.eng-foot-n').inner_text(), '缺欄位按存檔：底部寫還缺什麼')
        page.fill('[name=title]', '加一組示範插座')
        page.locator('[data-act="form-ok"]').click()
        page.wait_for_selector('.eng-kp')
        check('變更單 05' in page.inner_text('.eng-root'), '存檔後回到變更單頁、看得到新單 05')
        go(page, base, P + '?id=P1&tab=changes&form=chg-new')
        check(page.input_value('[name=title]') == '', '存檔成功後草稿清掉了')
        page.fill('[name=title]', '要放棄的')
        page.locator('[data-act="form-discard"]').click()
        confirm_ok(page)
        go(page, base, P + '?id=P1&tab=changes&form=chg-new')
        check(page.input_value('[name=title]') == '', '按「放棄，不存了」也清掉草稿')

        # ③ 簽回流程
        go(page, base, P + '?id=P1&tab=changes&form=chg-signed&no=04')
        page.locator('[data-act="form-ok"]').click()
        check('還沒上傳簽回的報價單' in page.locator('.eng-foot-n').inner_text(), '沒有簽回檔案不能存')
        up(page, ['quote-1.jpg', 'fail-quote-2.jpg'])
        check(page.locator('.eng-up-row.is-fail').count() == 1 and '第 2 個' in page.locator('.eng-up-row.is-fail').inner_text(), '失敗的是第 2 個，畫面講清楚哪一個')
        check('沒傳上去' in page.locator('.eng-foot-n').inner_text(), '底部那句說有檔案沒傳上去')
        page.locator('[data-up-retry]').click()
        page.wait_for_timeout(700)
        check(page.locator('.eng-up-row.is-ok').count() == 2 and page.locator('.eng-up-row.is-fail').count() == 0, '只重傳那一個，兩個都上去了')
        page.locator('[data-act="form-ok"]').click()
        page.wait_for_selector('[data-act="chg-notify"]')
        page.locator('[data-act="chg-notify"][data-no="04"]').click()
        confirm_ok(page)
        check(page.locator('[data-act="chg-notify"][data-no="04"]').count() == 0, '通知廠商後按鈕變了')
        check(page.locator('[data-act="chg-finish"][data-no="04"]').count() == 1, '出現「廠商完工了」')
        page.locator('[data-act="chg-finish"][data-no="04"]').click()
        confirm_ok(page)
        check('已完工 3 張' in page.inner_text('.eng-root'), '廠商完工後收進已完工')
        page.locator('[data-act="chg-file"]').first.click()
        page.wait_for_selector('.eng-prev')
        check('簽回的報價單' in page.inner_text('.eng-root'), '簽回的報價單點得開')

        # 點交：缺失→修好→複查通過
        go(page, base, P + '?id=P3&tab=handover')
        page.locator('[data-act="ho-fixed"]').first.click()
        page.wait_for_timeout(500)
        check(page.locator('[data-act="ho-pass"]').count() >= 1, '修好了之後出現「複查通過」')
        page.locator('[data-act="ho-pass"]').first.click()
        confirm_ok(page)
        check('複查通過' in page.inner_text('.eng-root'), '複查通過後缺失結案')

        # ④ 圖面
        go(page, base, P + '?id=P1&tab=docs')
        page.locator('.eng-row:has-text("平面配置圖")').first.click()
        page.wait_for_selector('.eng-prev')
        check('第 3 版' in page.inner_text('.eng-root') and '每一版' in page.inner_text('.eng-root'), '圖面檔名點得開、看得到每一版')
        page.locator('[data-act="doc-upload"]').first.click()
        page.wait_for_selector('.eng-fbody')
        up(page, ['v4.pdf'])
        page.locator('[data-act="form-ok"]').click()
        check('改了什麼' in page.locator('.eng-foot-n').inner_text(), '上傳新版要寫改了什麼')
        page.fill('[name=why]', '加一面牆')
        page.locator('[data-act="form-ok"]').click()
        page.wait_for_selector('.eng-prev')
        check('第 4 版' in page.inner_text('.eng-root') and '第 1 版' in page.inner_text('.eng-root'), '上傳新版後有第 4 版、舊版還在')

        check(not errs, '工程師身分沒有 JS 錯誤：%s' % errs[:2])
        ctx.close()

        # ⑤ 營運部、財務部
        for user, nomoney in (('engops', True), ('engfin', False)):
            ctx, page, errs = new_page(browser, base, user)
            for h in (P, P + '?id=P1', P + '?id=P1&tab=todo', P + '?id=P1&tab=changes', P + '?id=P1&tab=progress', 'eng-newstore/todo'):
                try:
                    go(page, base, h)
                except Exception:
                    continue
                txt = page.inner_text('.eng-root')
                check('0900' not in txt and '示範加盟主' not in txt, '%s %s：沒有加盟主與電話' % (user, h))
                if nomoney:
                    check(not re.search(r'\d{1,3},\d{3}', txt) and '示範水電行' not in txt, '營運部 %s：沒有金額與廠商' % h)
            go(page, base, P + '?id=P1&tab=changes&form=chg-new') if user == 'engfin' else go(page, base, P + '?id=P1&form=proj-edit')
            check(page.locator('[name=title], [name=store]').count() == 0, '%s 打表單網址進去：不給填' % user)
            check(not errs, '%s 沒有 JS 錯誤：%s' % (user, errs[:2]))
            ctx.close()
        browser.close()
    httpd.shutdown()
    finish()


main()
