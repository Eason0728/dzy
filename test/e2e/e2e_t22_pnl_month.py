#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e T22：損益試算「本月損益」（2026-12-04 新畫面）。

後端是本機真的損益後端（pnl_backend.mjs），全部假資料假金鑰。逐顆按鈕實按：
  ① 設定頁換成小辛辣總部的科目（先看再確認）；② 打字即存、Enter 換格、重新整理仍在、清空、存檔失敗留著數字再試；
  ③ 庫存兩格、使用別單位的數字、沿用；④ 點名稱：第二筆、備註、分攤、附件、作廢；
  ⑤ 大項與中項的「＋新增項目」「＋新增分組」、改名、停用、移除、重名擋下、別的單位看不到；
  ⑥ 定稿、解除定稿、匯入、下載、跳到還缺的項目、舊網址；⑦ 只能看的人、可看單位受限的人；⑧ 1280 與 390 無橫向捲動、按鈕夠大。
分支測試時用環境變數 PNL_AUTO_DIR、DZY_KIT_DIR 指到要測的後端；PNL_SHOTS 指定資料夾就留截圖。
"""
import base64
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, check, finish, start_server, pick_port

from playwright.sync_api import sync_playwright

PORT = pick_port(8832)
BPORT = pick_port(18922)
KEY = 'test-dzy-key-0123456789abcdef'
K = '[data-keep="pnl"] '
DOWN = os.path.join(tempfile.mkdtemp(), 'pay-down')   # 建這個檔＝假薪資端壞掉
SHOTS = os.environ.get('PNL_SHOTS', '')
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')


def backend(action, payload, level='admin'):
    body = {'action': 'dzyProxy', 'key': KEY, 'level': level, 'account': 'E2EPREP', 'operator': 'prep', 'inner': action, 'payload': payload}
    req = urllib.request.Request('http://127.0.0.1:%d/pnl/api' % BPORT, data=json.dumps(body).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=60).read().decode())


def main():
    env = dict(os.environ, PNL_E2E_HQ='1', PNL_E2E_PAY_DOWN=DOWN)
    proc = subprocess.Popen(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pnl_backend.mjs'), str(BPORT)],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
    try:
        seen = []
        for line in proc.stdout:
            seen.append(line)
            if line.startswith('READY'):
                break
        else:
            raise SystemExit('損益後端沒有起來：' + ''.join(seen)[-800:])
        os.environ['PNL_RUNNER'] = 'http://127.0.0.1:%d/pnl/api' % BPORT
        run()
    finally:
        proc.terminate()
    finish()


def run():
    tw = time.gmtime(time.time() + 8 * 3600)
    M = '%04d-%02d' % (tw.tm_year, tw.tm_mon)
    shift = lambda m, d: ('%04d-%02d' % ((int(m[:4]) * 12 + int(m[5:]) - 1 + d) // 12, (int(m[:4]) * 12 + int(m[5:]) - 1 + d) % 12 + 1))
    PREV, NEXT = shift(M, -1), shift(M, 1)

    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    mk = lambda name, perms: {'password': 'e2e-pw', 'perms': perms, 'user': {'id': 'u-' + name, 'name': name, 'role': 'staff', 'node': ''}}
    USERS['pnladm'] = mk('損益管理', ['platform.self', 'pnl.admin'])
    USERS['pnlwr'] = mk('損益填寫', ['platform.self', 'pnl.write'])
    USERS['pnlrd'] = mk('損益檢視', ['platform.self', 'pnl.read'])
    png = pathlib.Path(tempfile.mkdtemp(prefix='pnl-month-')) / 'a.png'
    png.write_bytes(PNG)

    # 準備：單位名稱；上個月填過的東西（沿用）、光復這個月填了總公司帳單
    st = backend('getSettings', {})['data']
    names = {'S01': '新竹光復店', 'S30': '小辛辣總部'}
    rows = [dict(x, name=names.get(x['store_id'], x['name'])) for x in st['stores']]
    r = backend('saveSettings', {'table': 'stores', 'rows': rows, 'base_version': (st.get('versions') or {}).get('stores')})
    check(r['ok'], '準備：單位名稱')
    put = lambda s, m, a, n: backend('addEntry', {'entry': {'store_id': s, 'month': m, 'acc_id': a, 'amount': n, 'split_months': 1}})
    for a, n in [('A065', 900), ('A066', 15000), ('A014', 6000)]:
        check(put('S01', PREV, a, n)['ok'], '準備：光復上個月 ' + a)
    check(put('S01', M, 'A023', 20000)['ok'], '準備：光復總公司帳單')

    def month(store, m=M):
        return backend('getMonth', {'store_id': store, 'month': m})['data']

    def live(store, acc, m=M):
        return [e for e in month(store, m)['entries'] if e['acc_id'] == acc and not e['void']]

    def wait_for(f, sec=20):
        for _ in range(sec * 5):
            if f():
                return True
            time.sleep(0.2)
        return False

    backend('refreshConnectors', {'store_id': 'S30', 'month': M})
    check(wait_for(lambda: live('S30', 'A031') and live('S30', 'A031', PREV)), '準備：總部先有薪資帶入')
    st = backend('getSettings', {})['data']
    r = backend('saveSettings', {'table': 'templates', 'base_version': (st.get('versions') or {}).get('templates'), 'rows': st['templates'] + [
        {'tpl_id': 'T90', 'name': '科目代號', 'file_type': 'csv', 'header_row': 1, 'date_col': '', 'amount_col': '金額', 'group_col': '代號', 'mapping': {'@ACC_ID': '@ACC_ID'}}]})
    check(r['ok'], '準備：匯入範本 %s' % r)

    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def new_page(user, w=1280, h=900):
                ctx = browser.new_context(viewport={'width': w, 'height': h}, accept_downloads=True, has_touch=w < 500, is_mobile=w < 500)
                pg = ctx.new_page()
                pg.on('pageerror', lambda e: errors.append(str(e)))
                mock.install(pg)
                pg.goto(base + '/index.html')
                pg.fill('#login-username', user)
                pg.fill('#login-password', USERS[user]['password'])
                pg.click('[data-role="submit"]')
                pg.wait_for_selector('[data-role="module-card"],[data-role="m-tabs"]', state='attached', timeout=15000)
                return pg

            def settle(pg):
                pg.wait_for_function("() => { const b = document.querySelector('[data-keep=pnl] [data-role=pm-body]'); return b && b.children.length && !b.querySelector('[data-role=pnl-loading]'); }", timeout=20000)
                pg.wait_for_timeout(120)

            def go(pg, store, m=M, view='month'):
                pg.evaluate("(h) => { location.hash = h; }", '#/pnl/%s?store=%s&month=%s' % (view, store, m))
                pg.wait_for_function("(a) => { const s = document.querySelector('[data-keep=pnl] [data-role=pnl-store]'), m = document.querySelector('[data-keep=pnl] [data-role=pnl-month]'); return s && m && s.value === a[0] && m.value === a[1]; }", arg=[store, m], timeout=20000)
                settle(pg)

            def saved(pg, n=1):
                pg.wait_for_timeout(60)
                pg.wait_for_function("() => document.querySelector('[data-keep=pnl] [data-role=pm-root]').getAttribute('aria-busy') !== 'true'", timeout=70000)
                pg.wait_for_timeout(60)

            cell = lambda a: K + '[data-cell="%s"]' % a
            row = lambda a: K + '#pm-' + a
            tile = lambda pg, k: pg.locator(K + '[data-role="pm-sum"] [data-k="%s"] b' % k).inner_text()
            toast = lambda pg, t: pg.wait_for_selector('.toast:has-text("%s")' % t, timeout=10000)
            group = lambda g: K + '[data-role="pm-group"][data-group="%s"] ' % g

            def type_in(pg, acc, text):
                pg.fill(cell(acc), text)
                pg.keyboard.press('Tab')
                saved(pg)

            def wide(pg):
                return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")

            def shot(pg, name, full=True):
                if SHOTS:
                    pg.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=full)

            # ---------- ① 設定頁換科目 ----------
            pg = new_page('pnladm')
            pg.click('[data-nav="pnl"]')
            settle(pg)
            tabs = [x.replace('\n', '') for x in pg.locator('[data-role="view-nav"] .nav-item').all_inner_texts()]
            check(tabs == ['本月損益', '庫存盤點', '比較走勢', '設定'], '四個分頁：%s' % tabs)
            # 自己填過的共用科目原樣帶過去。總部清單 2026-12-07 起沒有「專案津貼」A223（損益 docs/spec.md），
            # 所以達標獎金（A036）自己填過不用先擋，原樣留在 A036
            for a, n in [('A036', 14200), ('A097', 500), ('A065', 300)]:
                check(put('S30', M, a, n)['ok'], '準備：總部自己填了 ' + a)

            def void(*accs):
                for a in accs:
                    for e in live('S30', a):
                        check(backend('voidEntry', {'row_id': e['row_id'], 'reason': '換清單'})['ok'], '作廢 ' + a)

            pv = backend('loadUnitAccounts', {'store_id': 'S30'})
            check(pv['ok'] and pv['data']['conflicts'] == [] and not month('S30').get('own_accounts'), '只預覽：沒有要先作廢的，也沒有換：%s' % pv.get('data', pv))
            gone = backend('loadUnitAccounts', {'store_id': 'S30', 'apply': True, 'restore': True})
            check(gone['error'] == 'BAD_INPUT' and 'restore' in gone['message'], '已經拿掉的參數直接報錯：%s' % gone)
            pg.evaluate("() => { location.hash = '#/pnl/settings'; }")
            pg.click(K + '[data-act="unit-accounts"]')
            # 44 ＝ 總部清單 43 項（損益 gas/unitAccounts.js 的 S30）＋自己填過、清單裡沒有的水費 A065
            pg.wait_for_selector('.dialog:has-text("換成這 44 項")')
            shot(pg, '01-設定-換成總部的項目', False)
            txt = pg.inner_text('.dialog')
            check(not month('S30').get('own_accounts') and '不能自己換回來' in txt, '只看還沒換，寫明不能換回來')
            check('水費' in txt and not [x for x in ['員旅費用', '中秋禮金', '專案津貼'] if x in txt], '填過的水費帶進清單，拿掉的三項不在清單：%s' % txt)
            before = month('S30')['result']
            open(DOWN, 'w').close()
            pg.click('.dialog .btn-primary')
            pg.wait_for_selector('.dialog:has-text("數字都沒變")', timeout=30000)
            shot(pg, '30-設定-薪資連不上', False)
            check(month('S30')['result'] == before and not month('S30').get('own_accounts'), '薪資連不上：沒有換，數字不變')
            os.remove(DOWN)
            pg.click('.dialog button:has-text("再試一次")')
            pg.wait_for_selector('.toast:has-text("換好了")', timeout=30000)
            got = [[e['amount'] for e in live('S30', a, m)] for a, m in [('A036', M), ('A036', PREV), ('A223', M), ('A223', PREV)]]
            check(got == [[14200], [12000], [], []], '再試一次：換好；自己填的達標獎金原樣留著、上個月薪資補回、專案津貼不進任何科目：%s' % got)
            n = len(month('S30')['entries']) + len(month('S30', PREV)['entries'])
            pg.click(K + '[data-act="unit-accounts"]')
            pg.wait_for_selector('.toast:has-text("已經換好了")')
            check(pg.locator('.dialog').count() == 0 and n == len(month('S30')['entries']) + len(month('S30', PREV)['entries']), '再按一次：什麼都不動')
            check(month('S30').get('own_accounts') is True and not month('S01').get('own_accounts'), '只有小辛辣總部換了')

            kept = month('S30')['result']
            check([kept['accounts'].get('A036'), kept['accounts'].get('A097'), kept['accounts'].get('A065'), kept['blocks']['可控']] == [14200, 500, 300, before['blocks']['可控']], '填過的達標獎金、其他津貼、水費原樣留著，可控小計不變')
            go(pg, 'S30')
            shot(pg, '33-總部-填過的原樣留著')
            check('水費' in pg.inner_text(group('雜項支出')) and '其他津貼' in pg.inner_text(group('人事')), '畫面看得到帶過來的項目')
            void('A036', 'A097', 'A065')
            backend('refreshConnectors', {'store_id': 'S30', 'month': M})
            # 假薪資端業績獎金 12,000、專案津貼 2,000（pnl_backend.mjs）：帶回來只有業績獎金
            check(wait_for(lambda: [e['amount'] for e in live('S30', 'A036')] == [12000]), '自己填的作廢後薪資帶回來，不含專案津貼')

            # ---------- ② 打字即存 ----------
            pg.reload()
            pg.wait_for_timeout(1500)
            if pg.locator('#login-username').count():
                pg.fill('#login-username', 'pnladm'); pg.fill('#login-password', 'e2e-pw'); pg.click('[data-role="submit"]')
            go(pg, 'S30')
            shot(pg, '02-總部-電腦-剛開始')
            check('12,000' in pg.locator(row('A036')).inner_text() and [pg.locator(row(a)).count() for a in ['A221', 'A222', 'A223', 'A032']] == [0, 0, 0, 0], '業績獎金只有 12,000；拿掉的三項不在畫面；加班費沒金額不顯示')
            vis = pg.locator(K + '[data-role="pm-row"]').count()
            # 25 ＝ 43 項 － 沒金額不顯示的 14 項 － 庫存 8 格併成 4 列少掉的 4（填過又作廢的項目沒金額，也不顯示）
            check(vis == 25, '檔案的項目全部列出（庫存兩格一列）：%d' % vis)
            heads = pg.locator(K + '.pm-gh h3').all_inner_texts()
            check(heads == ['營業收入', '雜項支出', '人事', '庫存盤點'], '大項照檔案：%s' % heads)
            subs = pg.locator(group('人事') + '[data-role="pm-sub"]').all_inner_texts()
            check([x.split('\n')[0] for x in subs] == ['薪資', '保險費用', '其他費用'], '人事的中項：%s' % subs)
            filled = pg.locator(K + '[data-cell]').evaluate_all("els => els.filter(e => e.value).length")
            check(filled == 0, '沒填過的都是空白')
            pg.click(cell('A202'))
            pg.keyboard.type('6000')
            pg.keyboard.press('Enter')
            check(pg.evaluate("() => document.activeElement.dataset.cell") == 'A203', 'Enter 換到下一格')
            pg.keyboard.type('8,000')
            pg.keyboard.press('Enter')
            saved(pg)
            check([e['amount'] for e in live('S30', 'A202') + live('S30', 'A203')] == [6000, 8000], '兩格都存了（連著打不會漏）')
            check(pg.evaluate("() => document.activeElement.dataset.cell") == 'A204', '存檔重畫後游標還在下一格')
            check(tile(pg, 'income') == '14,000', '收入馬上更新：%s' % tile(pg, 'income'))
            type_in(pg, 'A208', '150000')
            type_in(pg, 'A209', '50000')
            check('10,000' in pg.locator(row('A207')).inner_text(), '央廚退佣自動算 5%')
            type_in(pg, 'A202', '6,500')
            check([e['amount'] for e in live('S30', 'A202')] == [6500], '改數字只留一筆')
            # 沒金額不顯示的薪資項目，叫得出來也填得進去
            pg.click(group('人事') + '[data-act="add-item"][data-sub="薪資"]')
            pg.click(K + '[data-act="show"][data-acc="A032"]')
            pg.wait_for_selector(K + '[data-role="pm-form"]')
            shot(pg, '32-總部-叫出正職加班', False)
            pg.fill(K + '[data-role="pm-amount"]', '500')
            pg.click(K + '[data-role="pm-form"] [type=submit]')
            check(wait_for(lambda: [e['amount'] for e in live('S30', 'A032')] == [500]), '正職加班叫得出來、填得進去')
            check(backend('voidEntry', {'row_id': live('S30', 'A032')[0]['row_id'], 'reason': 'x'})['ok'], '作廢正職加班')
            pg.reload()
            pg.wait_for_timeout(1500)
            if pg.locator('#login-username').count():
                pg.fill('#login-username', 'pnladm'); pg.fill('#login-password', 'e2e-pw'); pg.click('[data-role="submit"]')
            go(pg, 'S30')
            check(pg.input_value(cell('A202')) == '6,500', '重新整理後還在')
            type_in(pg, 'A202', '')
            check(live('S30', 'A202') == [] and '還沒填' == pg.get_attribute(cell('A202'), 'placeholder'), '清空就回到還沒填')
            type_in(pg, 'A202', '0')
            check([e['amount'] for e in live('S30', 'A202')] == [0] and pg.locator(row('A202') + '.miss').count() == 0, '打 0＝這個月是 0，不算還缺')
            type_in(pg, 'A204', 'abc')
            check('只能填數字，請拿掉「a」' in pg.locator(row('A204')).inner_text() and pg.input_value(cell('A204')) == 'abc', '打錯字：有提示、字還在')
            shot(pg, '03-總部-打錯字', False)
            for bad in ['1,5', '12,34', '1,0000']:
                type_in(pg, 'A204', bad)
                check('每三位一組' in pg.locator(row('A204')).inner_text() and pg.input_value(cell('A204')) == bad and live('S30', 'A204') == [], '逗號位置不對（%s）：擋下並說明、字還在、不存成別的數字' % bad)
            type_in(pg, 'A204', '1,234')
            check([e['amount'] for e in live('S30', 'A204')] == [1234], '正確的千分位 1,234 照存')
            type_in(pg, 'A204', '')

            type_in(pg, 'A205', '20,395.0666')
            check([e['amount'] for e in live('S30', 'A205')] == [20395.0666] and pg.input_value(cell('A205')) == '20,395.07', '多位小數照原樣存，畫面取兩位')
            pg.click(cell('A205')); pg.keyboard.press('Tab'); saved(pg)
            check([e['amount'] for e in live('S30', 'A205')] == [20395.0666], '點進去又離開，不會變成兩位小數')
            type_in(pg, 'A205', '')

            # 存檔失敗 → 留著 → 再試
            pg.fill(cell('A204'), '1000')
            real_proxy = mock.proxy
            mock.proxy = lambda body: (502, {'ok': False, 'error': '主機暫時沒有回應'})
            pg.keyboard.press('Tab')
            pg.wait_for_selector(row('A204') + ' .msg.bad:not(:has-text("只能填數字"))', timeout=70000)
            check(pg.input_value(cell('A204')) == '1000', '存失敗：數字留在格子裡：%s' % pg.locator(row('A204') + ' .msg').inner_text())
            shot(pg, '04-總部-存檔失敗', False)
            mock.proxy = real_proxy
            pg.click(row('A204') + ' [data-act="retry"]')
            saved(pg)
            check([e['amount'] for e in live('S30', 'A204')] == [1000], '再試一次：存好，只有一筆')

            # ---------- ③ 使用、庫存、沿用 ----------
            check(pg.locator(row('A201') + ' [data-act="use"]').inner_text() == '使用 20,000' and live('S30', 'A201') == [], '光復帳單只提示，不算')
            pg.click(row('A201') + ' [data-act="use"]')
            saved(pg)
            check([e['amount'] for e in live('S30', 'A201')] == [20000], '按「使用」才算')
            net0 = tile(pg, 'net')
            type_in(pg, 'A231', '10000')
            check(tile(pg, 'net') == net0 and month('S30')['result']['accounts']['A231'] == 0, '庫存只填上個月：先不算')
            type_in(pg, 'A232', '9000')
            check('1,000' in pg.locator(group('庫存') + '.pm-gh b').inner_text(), '兩格都填：用掉 1,000')
            n2i = lambda x: int(x.replace(',', '').replace('−', '-'))
            card_t = pg.locator(K + '[data-k="net"] span').inner_text()
            card_s = pg.locator(K + '[data-k="net"] small').inner_text()
            check(card_t == '耗用淨利' and n2i(tile(pg, 'net')) == n2i(net0) - 1000 and card_s.startswith('淨利 ') and n2i(card_s[3:].split('，')[0]) == n2i(net0), '預設大字是耗用淨利（算進庫存後），小字才是淨利：%s / %s / %s' % (card_t, tile(pg, 'net'), card_s))
            check('薪酬計算' in pg.locator(row('A031')).inner_text() and '36,000' in pg.locator(row('A031')).inner_text(), '底薪自動帶入')

            # ---------- ④ 點名稱 ----------
            pg.click(row('A213') + ' [data-act="open"]')
            panel = K + '[data-role="pm-panel"] '
            pg.wait_for_selector(panel)
            pg.click(panel + '[type=submit]')
            check('請輸入金額' in pg.locator(panel + '[data-role="pm-err"]').inner_text(), '沒金額：擋下')
            pg.fill(panel + '[data-role="pm-amount"]', '1200')
            pg.fill(panel + '[data-role="pm-split"]', '3')
            check('400' in pg.locator(panel + '[data-role="pm-split-hint"]').inner_text(), '分 3 個月：這個月算 400')
            pg.fill(panel + '[data-role="pm-note"]', '買餐具')
            pg.set_input_files(panel + '[data-role="pm-file"]', str(png))
            pg.click(panel + '[type=submit]')
            pg.wait_for_selector(panel + '[data-role="pm-entry"]')
            e = live('S30', 'A213')[0]
            check((e['amount'], e['split_months'], e['note'], e['attach_url'][:8]) == (1200, 3, '買餐具', 'pnlfile:'), '金額、分攤、備註、附件都存了')
            pg.fill(panel + '[data-role="pm-amount"]', '800')
            pg.click(panel + '[type=submit]')
            pg.wait_for_function("() => document.querySelectorAll('[data-keep=pnl] [data-role=pm-entry]').length === 2")
            check('1,200' in pg.locator(row('A213') + ' button.v').inner_text() and '2 筆' in pg.locator(row('A213') + ' button.v').inner_text(), '兩筆：400＋800＝1,200')
            pg.click(panel + '[data-act="attach"]')
            pg.wait_for_selector(panel + 'img')
            check(pg.get_attribute(panel + 'img', 'src').startswith('blob:'), '附件看得到')
            shot(pg, '05-總部-點項目名稱', False)
            pg.locator(panel + '[data-act="void"]').last.click()
            pg.wait_for_selector('.dialog [data-role="pnl-reason"]')
            pg.click('.dialog .btn-danger')
            toast(pg, '請填原因')
            pg.fill('.dialog [data-role="pnl-reason"]', '重複')
            pg.click('.dialog .btn-danger')
            toast(pg, '已作廢')
            check(len(live('S30', 'A213')) == 1, '作廢一筆')
            pg.click(panel + '[data-act="close"]')
            check(pg.locator(panel).count() == 0 and pg.evaluate("() => document.activeElement.dataset.act") == 'open', '關閉後游標回到項目名稱')

            # ---------- ⑤ 新增項目、分組 ----------
            def add(pg, g, sub, name, kind='add-item'):
                sel = group(g) + '[data-act="%s"]' % kind + ('[data-sub="%s"]' % sub if kind == 'add-item' else '')
                pg.click(sel)
                pg.wait_for_selector(K + '[data-role="pm-new-name"]')
                pg.keyboard.type(name)
                pg.keyboard.press('Enter')

            for g, sub in [('營業收入', ''), ('雜項支出', ''), ('人事', '薪資'), ('人事', '保險費用'), ('人事', '其他費用'), ('人事', ''), ('庫存', '')]:
                check(pg.locator(group(g) + '[data-act="add-item"][data-sub="%s"]' % sub).count() == 1, '有「＋新增項目」：%s %s' % (g, sub))
            check(pg.locator(K + '[data-act="add-sub"]').count() == 4, '四個大項都有「＋新增分組」')
            add(pg, '人事', '', '教育訓練', 'add-sub')
            pg.wait_for_selector(group('人事') + '[data-role="pm-sub"]:has-text("教育訓練")')
            gid = pg.locator(group('人事') + '[data-role="pm-sub"]:has-text("教育訓練")').get_attribute('data-sub')
            base_people = int(pg.locator(group('人事') + '.pm-gh b').inner_text().split('\n')[-1].replace(',', ''))
            net1 = int(tile(pg, 'net').replace(',', '').replace('−', '-'))
            add(pg, '人事', gid, '外部課程')
            pg.wait_for_function("() => (document.activeElement.dataset.cell || '').startsWith('U')", timeout=15000)
            uid = pg.evaluate("() => document.activeElement.dataset.cell")
            pg.keyboard.type('500')
            pg.keyboard.press('Tab')
            saved(pg)
            check(int(pg.locator(group('人事') + '.pm-gh b').inner_text().split('\n')[-1].replace(',', '')) == base_people + 500, '新項目算進人事合計')
            check('500' in pg.locator(group('人事') + '[data-sub="%s"][data-role="pm-sub"]' % gid).inner_text(), '新項目算進教育訓練合計')
            check(int(tile(pg, 'net').replace(',', '').replace('−', '-')) == net1 - 500, '淨利少 500')
            add(pg, '庫存', '', '酒精膏')
            pg.wait_for_function("() => (document.activeElement.dataset.cell || '').startsWith('U')", timeout=15000)
            sid = pg.evaluate("() => document.activeElement.dataset.cell")
            check(pg.locator(K + '.pm-r:has([data-cell="%s"]) [data-cell]' % sid).count() == 2, '庫存新項目有上個月、這個月兩格')
            add(pg, '人事', gid, '外部課程')
            pg.wait_for_function("() => { const e = document.querySelector('[data-keep=pnl] [data-role=pm-add-form] [data-role=pm-err]'); return e && e.textContent; }")
            check('已經有「外部課程」' in pg.locator(K + '[data-role="pm-add-form"] [data-role="pm-err"]').inner_text(), '同一組不能重名')
            shot(pg, '06-總部-新增項目-電腦', False)
            pg.keyboard.press('Escape')
            check(pg.locator(K + '[data-role="pm-add-form"]').count() == 0, 'Esc 關掉新增')
            shot(pg, '07-總部-電腦-填了一些')

            # 改名、移除（有金額擋）、停用
            pg.click(row(uid) + ' [data-act="open"]')
            pg.fill(panel + '[data-role="pm-rename"]', '外部課程費')
            pg.click(panel + '[data-act="rename"]')
            toast(pg, '已改名')
            pg.wait_for_selector(row(uid) + ':has-text("外部課程費")')
            check(True, '改名')
            pg.click(panel + '[data-act="remove"]')
            pg.click('.dialog .btn-primary, .dialog .btn-danger')
            toast(pg, '只能停用')
            pg.click(panel + '[data-act="stop"]')
            pg.click('.dialog button:has-text("%d 年 %d 月")' % (int(NEXT[:4]), int(NEXT[5:])))
            toast(pg, '已停用')
            check(any(a['acc_id'] == uid for a in month('S30')['accounts']) and not any(a['acc_id'] == uid for a in month('S30', NEXT)['accounts']), '停用：這個月還在，下個月起不見')
            srow = pg.locator(K + '.pm-r:has([data-cell="%s"])' % sid).get_attribute('data-acc')
            pg.click(row(srow) + ' .nm [data-act="open"]')
            pg.click(panel + '[data-act="remove"]')
            pg.click('.dialog .btn-primary, .dialog .btn-danger')
            toast(pg, '已移除')
            pg.wait_for_function("(a) => !document.querySelector('#pm-' + a)", arg=srow)
            check(True, '沒有金額的可以移除')
            pg.click(group('人事') + '[data-act="open-sub"]')
            pg.fill(panel + '[data-role="pm-rename"]', '進修')
            pg.click(panel + '[data-act="rename"]')
            pg.wait_for_selector(group('人事') + '[data-role="pm-sub"]:has-text("進修")')
            check(True, '分組可以改名')
            pg.click(panel + '[data-act="close"]')

            # 新竹光復：共用科目照舊，加自己的
            go(pg, 'S01')
            shot(pg, '08-光復-電腦')
            check('教育訓練' not in pg.inner_text(K) and '進修' not in pg.inner_text(K) and '外部課程' not in pg.inner_text(K), '總部的項目光復看不到')
            check(pg.locator(row('A065') + ' [data-act="use"]').inner_text().startswith('沿用'), '沿用按鈕：%s' % pg.locator(row('A065') + ' [data-act="use"]').inner_text())
            check(live('S01', 'A065') == [], '不按沿用就不算')
            pg.click(row('A065') + ' [data-act="use"]')
            saved(pg)
            check([e['amount'] for e in live('S01', 'A065')] == [900], '按沿用才算')
            add(pg, '可控', '', '活動費', 'add-sub')
            pg.wait_for_selector(group('可控') + '[data-role="pm-sub"]:has-text("活動費")')
            g1 = pg.locator(group('可控') + '[data-role="pm-sub"]:has-text("活動費")').get_attribute('data-sub')
            n1 = month('S01')['result']['net_profit']
            add(pg, '可控', g1, '開幕花籃')
            pg.wait_for_function("() => (document.activeElement.dataset.cell || '').startsWith('U')", timeout=15000)
            pg.keyboard.type('300')
            pg.keyboard.press('Tab')
            saved(pg)
            check(round(n1 - month('S01')['result']['net_profit'], 2) == 300, '光復淨利少 300')
            check('開幕花籃' not in json.dumps(month('S30'), ensure_ascii=False), '光復的項目總部看不到')
            pg.click(group('食材') + '[data-act="add-item"][data-sub=""]')
            chips = pg.locator(K + '.pm-chips button').count()
            if chips:
                first = pg.locator(K + '.pm-chips button').first
                hid = first.get_attribute('data-acc')
                first.click()
                pg.wait_for_selector(row(hid))
                check(True, '沒用到的現成項目可以叫出來：%s' % hid)
            go(pg, 'S02')
            check('開幕花籃' not in pg.inner_text(K) and pg.locator(K + '[data-cell]').count() > 20, '第一次用的單位：手動項目都列出來')

            # ---------- ⑥ 跳到還缺、匯入、下載、定稿、舊網址 ----------
            go(pg, 'S30')
            n = int(tile(pg, 'missing').split()[0])
            check(n == pg.locator(K + '[data-role="pm-missing"] [data-act="jump"]').count() == pg.locator(K + '.pm-r.miss').count(), '還缺 %d 項：數字、清單、底色一致' % n)
            pg.click(K + '[data-k="missing"] [data-act="jump"]')
            check(bool(pg.evaluate("() => document.activeElement.dataset.cell")), '「從第一項開始填」跳到那一格')
            with pg.expect_download() as dl:
                pg.click(K + '[data-act="download"]')
            txt = pathlib.Path(dl.value.path()).read_text('utf-8-sig')
            check('益誠代墊' in txt and '外部課程費' in txt, '下載明細有總部自己的項目名稱')
            pg.click(K + '[data-act="import"]')
            pg.wait_for_selector(K + '[data-role="pnl-import"]')
            pg.select_option(K + '[data-role="pnl-import-tpl"]', 'T90')
            csv = os.path.join(tempfile.mkdtemp(), '總部.csv')
            pathlib.Path(csv).write_text('代號,名稱,金額\nA206,直營店獲利,3210\n', 'utf-8-sig')
            pg.set_input_files(K + '[data-role="pnl-import-file"]', csv)
            pg.wait_for_selector(K + '[data-role="pnl-import-row"]:has-text("直營店獲利")')
            shot(pg, '31-總部-匯入', False)
            pg.click(K + '[data-act="import-confirm"]')
            if pg.locator('.dialog').count():
                pg.click('.dialog .btn-primary')
            toast(pg, '匯入完成')
            check([e['amount'] for e in live('S30', 'A206')] == [3210], '小辛辣總部可以匯入檔案')
            go(pg, 'S01')
            pg.click(K + '[data-act="import"]')
            pg.wait_for_selector(K + '[data-role="pnl-import"]')
            shot(pg, '09-匯入', False)
            pg.click(K + '[data-role="pnl-back"]')
            settle(pg)
            for old in ['pending', 'food', 'revenue']:
                pg.evaluate("(h) => { location.hash = h; }", '#/pnl/%s?store=S02' % old)
                pg.wait_for_function("() => location.hash.startsWith('#/pnl/month')")
                settle(pg)
                check(pg.input_value(K + '[data-role="pnl-store"]') == 'S02', '舊網址 %s 轉到本月損益、單位照舊' % old)
            pg.evaluate("() => { location.hash = '#/pnl/import'; }")
            pg.wait_for_selector(K + '[data-role="pnl-import"]')
            check(True, '舊網址 import 轉到匯入')
            go(pg, 'S30')
            pg.click(K + '[data-act="finalize"]')
            pg.wait_for_selector('.dialog')
            shot(pg, '10-定稿確認', False)
            pg.click('.dialog .btn-danger')
            toast(pg, '沒勾')
            cbs = pg.locator('.dialog [data-role="pnl-zero-cb"]')
            cnt = lambda: pg.locator('.dialog [data-role="pnl-zero-count"]').inner_text()
            check(cnt() == '已選 0／%d 項' % cbs.count(), '定稿：顯示已選幾項：%s' % cnt())
            cbs.first.check()
            check(cnt().startswith('已選 1／'), '勾一項就更新')
            pg.check('.dialog [data-role="pnl-zero-all"]')
            check(cnt() == '已選 %d／%d 項' % (cbs.count(), cbs.count()) and month('S30')['status'] != '定稿', '全選：還沒按確認不算')
            shot(pg, '32-定稿全選', False)
            pg.click('.dialog .btn-danger')
            toast(pg, '已定稿')
            pg.wait_for_function("() => document.querySelector('[data-keep=pnl] [data-role=pnl-month-status]').textContent === '已定稿'")
            check(pg.locator(K + '[data-cell]:not([disabled])').count() == 0 and pg.locator(K + '[data-act="add-item"]').count() == 0, '定稿後不能改、不能新增')
            shot(pg, '11-總部-已定稿')
            pg.click(K + '[data-act="unlock"]')
            pg.fill('.dialog [data-role="pnl-reason"]', '改一筆')
            pg.click('.dialog .btn-danger')
            toast(pg, '已解除定稿')
            pg.wait_for_selector(K + '[data-cell]:not([disabled])')
            pg.evaluate("() => { location.hash = '#/pnl/dashboard?store=S30'; }")
            pg.wait_for_selector(K + '[data-role="pnl-metric"]')
            shot(pg, '12-比較走勢', False)
            check(pg.locator(K + '[data-role="pnl-pending-link"]').count() <= 1, '比較走勢打得開')
            check(wide(pg) <= 0, '電腦版沒有橫向捲動')

            # ---------- ⑦ 權限 ----------
            rd = new_page('pnlrd')
            rd.click('[data-nav="pnl"]')
            settle(rd)
            # 所有欄位元件（含停用、唯讀、看不見的）只准是換單位、換月份那幾個；多任何一個都不過
            fields = rd.locator(', '.join(K + x for x in ['input', 'select', 'textarea', '[contenteditable]:not([contenteditable="false"])'])).evaluate_all(
                "els => els.map(e => [e.tagName.toLowerCase(), e.type === 'hidden' ? 'hidden' : '', e.dataset.role || e.dataset.mp || e.dataset.cell || ''].filter(Boolean).join(':'))")
            check(fields == ['select:pnl-store', 'input:hidden:pnl-month', 'select:y', 'select:m'] and rd.locator(K + '[data-act="add-item"]').count() == 0 and rd.locator(K + '[data-role="pm-row"]').count() == 0, '只能看的人：沒有輸入格、沒有新增、沒有逐項：%s' % fields)
            check(rd.locator(K + '[data-k]').count() == 3, '只能看的人：收入、支出、淨利')
            shot(rd, '13-只能看的人', False)
            wr = new_page('pnlwr')
            wr.click('[data-nav="pnl"]')
            settle(wr)
            check(wr.locator(K + '[data-act="finalize"]').count() == 0 and wr.locator(K + '[data-act="add-item"]').count() > 5, '填寫的人：能新增、不能定稿')
            wr.context.close()

            # 主管在設定頁把「損益檢視」「損益填寫」改成看不到小辛辣總部
            pg.evaluate("() => { location.hash = '#/pnl/settings?tab=users'; }")
            pg.wait_for_selector(K + '[data-role="pnl-settings"]')
            pg.click(K + '[data-tab="users"]')
            for who in ['PNLRD', 'PNLWR']:
                tr = K + '[data-role="pnl-set-row"][data-id="管理系統:%s"] ' % who
                pg.wait_for_selector(tr)
                pg.locator(tr + '[data-f="uall"]').uncheck()
                for s in ['S01', 'S02']:
                    pg.locator(tr + '[data-v="%s"]' % s).check()
            shot(pg, '14-設定-可看單位', False)
            check('小辛辣總部' in pg.locator(K + '[data-role="pnl-set-users"]').inner_text(), '設定頁看得到單位名稱')
            pg.click(K + '[data-act="user-save"]')
            pg.wait_for_selector('.dialog')
            pg.click('.dialog .btn-primary')
            toast(pg, '使用者已存檔')
            rd.reload()
            if rd.locator('#login-username').count():
                rd.fill('#login-username', 'pnlrd'); rd.fill('#login-password', 'e2e-pw'); rd.click('[data-role="submit"]')
            rd.wait_for_selector('[data-nav="pnl"]', state='attached')
            rd.click('[data-nav="pnl"]')
            settle(rd)
            opts = rd.locator(K + '[data-role="pnl-store"] option').all_inner_texts()
            check('小辛辣總部' not in opts and '新竹光復店' in opts, '看不到的單位不在選單：%s' % opts)
            rd.evaluate("() => { location.hash = '#/pnl/month?store=S30'; }")
            settle(rd)
            check(rd.input_value(K + '[data-role="pnl-store"]') != 'S30', '直接打網址也進不去')
            rd.evaluate("() => { location.hash = '#/pnl/dashboard'; }")
            rd.wait_for_selector(K + '[data-role="pnl-metric"]')
            check('全部門市' not in rd.locator(K + '[data-role="pnl-store"]').inner_text(), '沒有「全部門市」合計')
            for a, pl in [('getMonth', {'store_id': 'S30', 'month': M}), ('getMonth', {'store_id': 'ALL', 'month': M}), ('getTrend', {'store_id': 'S30', 'month': M, 'n': 3}), ('getTrend', {'store_id': 'ALL', 'month': M, 'n': 3}),
                          ('getTrendMulti', {'store_ids': ['S01', 'S30'], 'month': M, 'n': 3}), ('exportEntries', {'store_id': 'S30', 'month': M})]:
                body = {'action': 'dzyProxy', 'key': KEY, 'level': 'read', 'account': 'PNLRD', 'operator': 'x', 'inner': a, 'payload': pl}
                req = urllib.request.Request('http://127.0.0.1:%d/pnl/api' % BPORT, data=json.dumps(body).encode())
                res = json.loads(urllib.request.urlopen(req, timeout=60).read().decode())
                check(res['ok'] is False, '後端也擋：%s %s → %s' % (a, pl.get('store_id') or pl.get('store_ids'), res.get('error')))
            rd.context.close()

            # ---------- ⑧ 手機 ----------
            mb = new_page('pnladm', 390, 844)
            mb.evaluate("() => { location.hash = '#/pnl/month'; }")
            settle(mb)
            for s, nm in [('S30', '總部'), ('S01', '光復')]:
                go(mb, s)
                check(wide(mb) <= 0, '手機 %s：沒有橫向捲動（%s）' % (nm, wide(mb)))
                cut = mb.locator(K + '[data-cell]').evaluate_all("""els => { const c = document.createElement('canvas').getContext('2d'); return els.filter(e => {
                  const s = getComputedStyle(e); c.font = s.font; return c.measureText(e.value || e.placeholder).width > e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); }).map(e => (e.value || e.placeholder) + ' ' + e.clientWidth).slice(0, 3); }""")
                check(not cut, '手機 %s：格子裡的字沒有被截斷：%s' % (nm, cut))
                small = mb.locator(K + '.pm button, ' + K + '.pm select, ' + K + '.pm input').evaluate_all("els => els.filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.textContent || e.dataset.cell).slice(0,5)")
                check(not small, '手機 %s：按鈕與格子都夠高：%s' % (nm, small))
                shot(mb, '2%d-%s-手機' % (0 if s == 'S30' else 1, nm))
                if s == 'S01':   # 包材：總公司帳單標不計入小計、總公司-包材照列，兩列的字不撐破版面
                    check('不計入小計' in mb.locator(row('A023')).inner_text() and '總公司帳單扣管理費、POS 費' in mb.locator(row('A024')).inner_text(), '手機光復：總公司帳單、總公司-包材兩列的字')
                    over = mb.locator(row('A023') + ', ' + row('A024')).evaluate_all("els => els.filter(e => e.scrollWidth > e.clientWidth).map(e => e.id)")
                    check(not over, '手機光復：這兩列沒有撐破：%s' % over)
            go(mb, 'S30')
            mb.tap(group('雜項支出') + '[data-act="add-item"]')
            mb.wait_for_selector(K + '[data-role="pm-new-name"]')
            mb.fill(K + '[data-role="pm-new-name"]', '文宣印刷')
            check(wide(mb) <= 0, '手機新增項目：沒有橫向捲動')
            shot(mb, '22-總部-新增項目-手機', False)
            mb.tap(K + '[data-role="pm-add-form"] [type=submit]')
            mb.wait_for_selector(K + '.pm-r:has-text("文宣印刷")')
            mb.tap(row('A213') + ' .nm [data-act="open"]')
            mb.wait_for_selector(K + '[data-role="pm-panel"]')
            check(wide(mb) <= 0, '手機點項目名稱：沒有橫向捲動')
            shot(mb, '23-總部-點項目名稱-手機', False)
            mb.evaluate("() => { location.hash = '#/pnl/dashboard'; }")
            mb.wait_for_selector(K + '[data-role="pnl-metric"]')
            check(wide(mb) <= 0, '手機比較走勢：沒有橫向捲動')

            check(not errors, '沒有程式錯誤：%s' % errors[:3])
            check(not mock.leaked, '沒有送出不該送的欄位：%s' % mock.leaked[:3])
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    main()
