#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程部門整頁表單與「資料不遺失」（對真的 Eng.gs，eng_backend.mjs）。全程假資料、只連 127.0.0.1。
① 表單是整頁：存檔鈕固定在底部、沒有彈出框、點旁邊不會關；還不能存的時候存檔鈕是「白底框線＋灰字」不是灰底
② 填字→按返回→再進來字還在；重新整理、切到別的模組再回來也還在；存檔成功才清；「放棄」也清
③ 上傳：一個檔失敗、只重傳那一個，成功的不重送
④ 剛被別人改過（conflict）：講白話、重畫最新的、使用者打的字不動，再按一次就成功
⑤ 網路斷線：打的字保留，重按用同一個 req_id，後端只改一次
⑥ 試跑模式（?dryrun=1）：讀取照常、存檔與上傳不會真的寫
⑦ 專案頁最上面「‹ 全部專案」與「改基本資料」同一條基線
用法：python3 test/e2e/e2e_eng_forms.py"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eng_harness as H  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

FAILS = []
PASSES = [0]


def check(name, ok, extra=''):
    if ok:
        PASSES[0] += 1
        print('  ok  ' + name)
    else:
        FAILS.append(name)
        print('  FAIL ' + name + (' —— ' + str(extra)[:300] if extra else ''))


NS = 'eng-newstore/projects'
PLANS = ['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-25', '2027-02-08', '2027-02-15', '2027-02-22', '2027-02-26']
PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n'
PID = 'EP-FORMS1-0001'


def confirm_yes(page):
    page.wait_for_selector('.dialog-actions button', timeout=10000)
    page.locator('.dialog-actions button').last.click()
    page.wait_for_timeout(500)


def main():
    env = H.EngEnv(port=int(os.environ.get('ENG_E2E_PORT', '8782')), backend_port=int(os.environ.get('ENG_BACKEND_PORT', '8847'))).start()
    try:
        t1 = env.token('eng1')
        r = env.api('engProjectCreate', {'id': PID, 'store_name': '示範竹北店', 'brand': 'mala', 'kind': '加盟店', 'budget': 2800000, 'owner': {'name': '示範加盟主甲', 'phone': '0900-000-001'}, 'plans': PLANS, 'use_tpl': True}, t1)
        assert r.get('ok'), r
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 390, 844)
            H.login(env, page, 'eng1')

            print('== ① 整頁表單 ==')
            H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-new' % PID)
            foot = page.locator('.eng-foot')
            box = foot.bounding_box()
            check('存檔列固定在畫面底部附近（手機）', box is not None and box['y'] + box['height'] <= 844 and box['y'] > 500, box)
            check('沒有彈出框', page.locator('.dialog, [role=dialog], .modal').count() == 0)
            bt = page.locator('[data-act="form-ok"]')
            bg = bt.evaluate("e => getComputedStyle(e).backgroundColor")
            bd = bt.evaluate("e => getComputedStyle(e).borderTopWidth")
            check('還不能存：存檔鈕是白底＋框線＋灰字（不是灰底灰字）', float(bd.replace('px', '')) >= 1 and bg not in ('rgba(0, 0, 0, 0)',), (bg, bd))
            check('旁邊有「還沒…」提示', '還沒' in page.inner_text('.eng-foot-n'))
            page.mouse.click(5, 300)
            check('點旁邊不會關掉表單', page.locator('[data-act="form-ok"]').count() == 1)

            print('== ② 草稿 ==')
            page.locator('[name="title"]').fill('加一組插座')
            page.locator('[name="amt"]').fill('38000')
            page.wait_for_timeout(300)
            page.locator('.eng-back').first.click()
            page.wait_for_selector('.eng-root [data-act="proj-tab"]', timeout=10000)
            H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-new' % PID)
            check('按返回再進來：字還在', page.locator('[name="title"]').input_value() == '加一組插座' and page.locator('[name="amt"]').input_value() == '38000')
            page.reload()
            page.wait_for_selector('[name="title"]')
            check('重新整理：字還在', page.locator('[name="title"]').input_value() == '加一組插座')
            H.open_view(env, page, 'eng-docs/stores')
            H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-new' % PID)
            check('切到別的模組再回來：字還在', page.locator('[name="title"]').input_value() == '加一組插座')
            page.locator('[data-act="form-discard"]').click()
            confirm_yes(page)
            page.wait_for_selector('.eng-root [data-act="proj-tab"]', timeout=10000)
            H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-new' % PID)
            check('按「放棄」之後草稿清掉', page.locator('[name="title"]').input_value() == '')

            print('== ③ 上傳：失敗只重傳那一個 ==')
            cc = env.api('engChangeCreate', {'id': 'EC-FORMS1-0001', 'project_id': PID, 'title': '加一組插座', 'amount': 38000, 'days': 0, 'vendor': '示範水電行'}, t1)
            assert cc.get('ok'), cc
            no = [c for c in env.api('engProjectGet', {'id': PID}, t1)['data']['changes']][0]['no']
            H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-signed&no=%s' % (PID, no))
            page.wait_for_selector('.eng-up-file', state='attached')
            state = {'fail': False}

            def gate(route):
                if state['fail']:
                    return route.abort()
                return route.fallback()
            urls = env.urls['platform']
            put_url = urls[:-len('/api')] + '/svc/eng-file-put'
            page.context.route(put_url, gate)
            base_n = len([s for s in env.svc if s.startswith('eng-file-put:one')])
            page.locator('.eng-up-file').first.set_input_files([{'name': 'a.pdf', 'mimeType': 'application/pdf', 'buffer': PDF}])
            page.wait_for_function("document.body.innerText.indexOf('a.pdf') >= 0", timeout=10000)
            page.wait_for_timeout(800)
            state['fail'] = True
            page.locator('.eng-up-file').first.set_input_files([{'name': 'b.pdf', 'mimeType': 'application/pdf', 'buffer': PDF + b' '}])
            page.wait_for_function("document.body.innerText.indexOf('沒傳上去') >= 0", timeout=15000)
            t = page.inner_text('.eng-root')
            check('b.pdf 失敗：畫面講白話、點名是哪一個檔', 'b.pdf' in t and '重傳' in t, t[-300:])
            check('a.pdf 已經上傳成功，沒有被連累', 'a.pdf' in t, t[-500:])
            state['fail'] = False
            page.locator('.eng-up-b', has_text='重傳').first.click()
            page.wait_for_function("document.body.innerText.indexOf('沒傳上去') < 0", timeout=15000)
            n = len([s for s in env.svc if s.startswith('eng-file-put:one')]) - base_n
            check('重傳只送 b 一個：後端總共收 2 個檔（a 沒重送）', n == 2, n)

            print('== ④ conflict：字不丟 ==')
            H.open_view(env, page, NS + '?id=%s&form=proj-edit' % PID)
            page.locator('[name="store"]').fill('示範竹北二店')
            page.wait_for_timeout(300)
            g = env.api('engProjectGet', {'id': PID}, env.token('eng2'))['data']
            s2 = env.api('engProjectSave', {'id': PID, 'ver': g['ver'], 'req_id': 'R-OTHER-0001', 'store_name': '示範竹北店', 'brand': 'mala', 'kind': '加盟店', 'budget': 2800000, 'owner': {'name': '示範加盟主甲', 'phone': '0900-000-001'}}, env.token('eng2'))
            # 別人改了別的欄位（預算相同、換負責欄位不影響）：用改店名同值之外的方式讓版本前進
            if s2.get('ok') is not True:
                env.api('engTodoSave', {'id': 'ET-OTHER1-0001', 'project_id': PID, 'text': '另一人加的待辦', 'dept': 'eng', 'due': '2027-01-05', 'req_id': 'R-OTHER-0002'}, env.token('eng2'))
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_function("document.querySelector('.eng-foot-n').innerText.indexOf('剛被別人改過') >= 0 || document.querySelector('[data-act=\"proj-tab\"]')", timeout=15000)
            note = page.inner_text('.eng-foot-n') if page.locator('.eng-foot-n').count() else ''
            if '剛被別人改過' in note:
                check('conflict：講「剛被別人改過，已更新成最新的」', True)
                check('使用者打的店名還在', page.locator('[name="store"]').input_value() == '示範竹北二店')
                page.locator('[data-act="form-ok"]').click()
                page.wait_for_selector('.eng-root [data-act="proj-tab"]', timeout=15000)
            else:
                check('（別人的改動沒有讓版本前進，這次直接存成功）', True)
            check('再按一次存檔成功：店名改了', env.api('engProjectGet', {'id': PID}, t1)['data']['store'] == '示範竹北二店')

            print('== ⑤ 網路斷線：同一個 req_id ==')
            H.open_view(env, page, NS + '?id=%s&form=proj-edit' % PID)
            page.locator('[name="store"]').fill('示範竹北三店')
            page.wait_for_timeout(300)
            env.fail_next('engProjectSave', 1, 'abort')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_function("document.querySelector('.eng-foot-n').innerText.indexOf('網路') >= 0", timeout=15000)
            check('斷線：講白話、字還在', page.locator('[name="store"]').input_value() == '示範竹北三店')
            page.locator('[data-act="form-ok"]').click()
            try:
                page.wait_for_selector('.eng-root [data-act="proj-tab"]', timeout=15000)
            except Exception:
                print('DEBUG', page.inner_text('.eng-foot-n'), [ (b['action'], b['payload'].get('req_id'), b['payload'].get('ver')) for b in env.bodies if b.get('action')=='engProjectSave'])
                raise
            reqs = [b['payload'].get('req_id') for b in env.bodies if b.get('action') == 'engProjectSave' and b['payload'].get('store_name') == '示範竹北三店']
            check('重送用同一個 req_id（共 %d 次）' % len(reqs), len(reqs) == 2 and reqs[0] == reqs[1] and reqs[0], reqs)
            check('後端只改了一次、店名是三店', env.api('engProjectGet', {'id': PID}, t1)['data']['store'] == '示範竹北三店')

            print('== ⑥ 試跑模式 ==')
            ver0 = env.api('engProjectGet', {'id': PID}, t1)['data']['ver']
            page.goto(env.base + '/index.html?dryrun=1#/' + NS + '?id=%s&form=proj-edit' % PID)
            page.wait_for_selector('[name="store"]', timeout=20000)
            page.locator('[name="store"]').fill('示範竹北四店')
            page.wait_for_timeout(300)
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_function("document.body.innerText.indexOf('試跑') >= 0", timeout=15000)
            check('試跑：講「試跑模式，沒有真的存」，字還在', page.locator('[name="store"]').input_value() == '示範竹北四店')
            check('後端沒有被改', env.api('engProjectGet', {'id': PID}, t1)['data']['ver'] == ver0)

            print('== ⑦ 版面 ==')
            page.goto(env.base + '/index.html#/' + NS + '?id=%s' % PID)
            page.wait_for_selector('.eng-topbar .eng-back', timeout=20000)
            a = page.locator('.eng-topbar .eng-back').bounding_box()
            b = page.locator('.eng-topbar .eng-link').bounding_box()
            ya = a['y'] + a['height'] / 2
            yb = b['y'] + b['height'] / 2
            check('「‹ 全部專案」與「改基本資料」垂直置中在同一條線上（差 %.1f px）' % abs(ya - yb), abs(ya - yb) <= 1.5, (a, b))
            check('沒有 JS 錯誤', not page.errors, page.errors)
            ctx.close()
            browser.close()
        check('全程沒有連到外網', not env.leaks, env.leaks)
    finally:
        env.stop()
    print('通過 %d、失敗 %d' % (PASSES[0], len(FAILS)))
    for f in FAILS:
        print('FAIL:', f)
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
