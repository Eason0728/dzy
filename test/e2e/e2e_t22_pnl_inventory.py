#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e T22：損益試算「庫存盤點」（2026-12-07）。

後端是本機真的損益後端（pnl_backend.mjs），全部假資料假金鑰。逐顆按鈕實按：
  ① 四個分頁；總部新增分類（下拉選一組，不列「（新建一組庫存盤點）」）、新增品項（表單選分類；表格空白列＝單位、單價、小數數量、備註）、離開一列就存、刪除品項；期初
  ② 本月損益那一組變成「自動 庫存盤點」只能看、點名稱回庫存盤點；中項叫「庫存盤點」
  ③ 匯出 Excel、列印按鈕；定稿後整頁鎖住
  ④ 下個月沿用品項、數量空白、上月帶入；差超過 30% 標黃
  ⑤ 只能看的人；設定 → 門市盤點分類對照（管理者）；390 寬無橫向捲動
  ⑥（第二輪）新增分類沒選組、新增品項沒選分類擋下；別人改過同一品項 → 已被他人更新；門市沒有上月資料 → 門市分頁可填期初、淨利扣減
分支測試時用環境變數 PNL_AUTO_DIR、DZY_KIT_DIR 指到要測的後端；PNL_SHOTS 指定資料夾就留截圖。
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, check, finish, start_server, pick_port

from playwright.sync_api import sync_playwright

PORT = pick_port(8836)
BPORT = pick_port(18926)
KEY = 'test-dzy-key-0123456789abcdef'
K = '[data-keep="pnl"] '
PICK = K + '[data-role="pv-root"] > .pv-pick'
SHOTS = os.environ.get('PNL_SHOTS', '')


def backend(action, payload, level='admin'):
    body = {'action': 'dzyProxy', 'key': KEY, 'level': level, 'account': 'E2EPREP', 'operator': 'prep', 'inner': action, 'payload': payload}
    req = urllib.request.Request('http://127.0.0.1:%d/pnl/api' % BPORT, data=json.dumps(body).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=60).read().decode())


def main():
    proc = subprocess.Popen(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pnl_backend.mjs'), str(BPORT)],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=dict(os.environ, PNL_E2E_STORE_INV='1'))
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
    THIS = '%04d-%02d' % (tw.tm_year, tw.tm_mon)
    shift = lambda m, d: ('%04d-%02d' % ((int(m[:4]) * 12 + int(m[5:]) - 1 + d) // 12, (int(m[:4]) * 12 + int(m[5:]) - 1 + d) % 12 + 1))
    M1, M2 = shift(THIS, -2), shift(THIS, -1)   # 過去的月份：不混當月預估

    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    mk = lambda name, perms: {'password': 'e2e-pw', 'perms': perms, 'user': {'id': 'u-' + name, 'name': name, 'role': 'staff', 'node': ''}}
    USERS['pnladm'] = mk('損益管理', ['platform.self', 'pnl.admin'])
    USERS['pnlrd'] = mk('損益檢視', ['platform.self', 'pnl.read'])

    st = backend('getSettings', {})['data']
    rows = [dict(x, name='鼎兆元總部', unit_type='總部') if x['store_id'] == 'S02' else dict(x, unit_type='門市') if x['store_id'] == 'S01' else x for x in st['stores']]
    r = backend('saveSettings', {'table': 'stores', 'rows': rows, 'base_version': (st.get('versions') or {}).get('stores')})
    check(r['ok'], '準備：S02 設成總部、S01 門市：%s' % r.get('error'))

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

            def settle(pg, body='pv-body'):
                pg.wait_for_function("(b) => { const x = document.querySelector('[data-keep=pnl] [data-role=' + b + ']'); return x && x.children.length && !x.querySelector('[data-role=pnl-loading]'); }", arg=body, timeout=20000)
                pg.wait_for_timeout(150)

            def go(pg, store, m, view='inventory'):
                pg.evaluate("(h) => { location.hash = h; }", '#/pnl/%s?store=%s&month=%s' % (view, store, m))
                pg.wait_for_function("(a) => { const s = document.querySelector('[data-keep=pnl] [data-role=pnl-store]'), m = document.querySelector('[data-keep=pnl] [data-role=pnl-month]'); return s && m && s.value === a[0] && m.value === a[1]; }", arg=[store, m], timeout=20000)
                settle(pg, 'pv-body' if view == 'inventory' else 'pm-body')

            def saved(pg, text='已存'):
                pg.wait_for_function("(t) => { const l = document.querySelector('[data-keep=pnl] [data-role=pv-live]'); return l && l.textContent === t; }", arg=text, timeout=30000)
                pg.wait_for_timeout(100)

            def wide(pg):
                return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")

            def shot(pg, name, full=True):
                if SHOTS:
                    pg.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=full)

            cat = lambda name: K + '[data-role="pv-cat"]:has(input[value="%s"])' % name
            new_row = lambda name: cat(name) + ' [data-role="pv-item"][data-item=""]'

            def add_cat(pg, name, opt):
                pg.fill(K + '[data-role="pv-new-name"]', name)
                pg.select_option(K + '[data-role="pv-new-acc"]', label=opt)
                pg.click(K + '[data-role="pv-add-cat"] [type=submit]')
                pg.wait_for_selector(cat(name))

            def add_item(pg, c, name, unit, price, qty, note=''):
                r = new_row(c)
                pg.fill(r + ' [data-f="name"]', name)
                pg.fill(r + ' [data-f="unit"]', unit)
                pg.fill(r + ' [data-f="price"]', price)
                pg.fill(r + ' [data-f="qty"]', qty)
                pg.fill(r + ' [data-f="note"]', note)
                pg.click(PICK, position={'x': 2, 'y': 2})   # 點別的地方＝離開這一列
                pg.wait_for_selector(cat(c) + ' [data-role="pv-item"]:has(input[value="%s"])' % name)
                saved(pg)

            # ---------- ① 分頁、新增分類與品項 ----------
            pg = new_page('pnladm')
            pg.click('[data-nav="pnl"]')
            pg.wait_for_selector('[data-role="view-nav"] .nav-item')
            tabs = [x.replace('\n', '') for x in pg.locator('[data-role="view-nav"] .nav-item').all_inner_texts()]
            check(tabs == ['本月損益', '庫存盤點', '比較走勢', '設定'], '四個分頁：%s' % tabs)
            go(pg, 'S02', M1)
            check(pg.locator(K + '[data-role="pv-empty"]').count() == 1, '還沒有分類：提示先新增分類')
            opts = pg.locator(K + '[data-role="pv-new-acc"] option').all_inner_texts()
            check(pg.locator(K + '[data-role="pv-new-acc"]').input_value() == '' and opts[0] == '請選擇算到哪一組', '新增分類：算到哪一組預設空白「請選擇算到哪一組」')
            pg.fill(K + '[data-role="pv-new-name"]', '沒選科目')
            pg.click(K + '[data-role="pv-add-cat"] [type=submit]')
            pg.wait_for_selector('.toast:has-text("請選擇這個分類要算到哪一組")', timeout=10000)
            check(pg.locator(K + '[data-role="pv-cat"]').count() == 0 and pg.locator(K + '[data-role="pv-new-acc"].bad').count() == 1, '沒選組不能存（紅框、沒有新增）')
            check('食材庫存盤點' in opts and '包材庫存盤點' in opts, '下拉選單：已有的兩組：%s' % opts[:4])
            body = pg.locator(K + '[data-role="pv-body"]').inner_text()
            check(not any('新建一組庫存盤點' in o or '（' in o for o in opts) and '新建一組庫存盤點' not in body and '請選擇算到哪個科目' not in body, '總部畫面沒有「（新建一組庫存盤點）」字樣、沒有「請選擇算到哪個科目」')
            raw = backend('getInventory', {'store_id': 'S02', 'month': M1})['data']['options']
            check(any(o['kind'] == 'new' for o in raw) and sum(1 for o in raw if o['kind'] == 'pair') == len(opts) - 1, '後端選項仍含 kind=new（%d 個），前端只列 kind=pair（%d 個）' % (sum(1 for o in raw if o['kind'] == 'new'), len(opts) - 1))
            check(pg.locator(K + '[data-role="pv-add-cat"] h3').inner_text() == '新增分類' and pg.locator(K + '[data-role="pv-add-cat"] [type=submit]').inner_text() == '新增分類'
                  and pg.locator(K + '[data-role="pv-add-item"] h3').inner_text() == '新增品項' and pg.locator(K + '[data-role="pv-add-item"] [type=submit]').inner_text() == '新增品項', '有「新增品項」「新增分類」兩列')
            check(pg.locator(K + '[data-role="pv-item-cat"] option').all_inner_texts() == ['請選擇分類'], '還沒有分類：新增品項的下拉只有「請選擇分類」')
            pg.fill(K + '[data-role="pv-item-name"]', '沒分類的品項')
            pg.click(K + '[data-role="pv-add-item"] [type=submit]')
            pg.wait_for_selector('.toast:has-text("還沒有分類，請先在下面新增分類")', timeout=10000)
            check(pg.locator(K + '[data-role="pv-item-cat"].bad').count() == 1, '還沒有分類：新增品項擋下（紅框）')
            add_cat(pg, '食材', '食材庫存盤點')
            # 新增品項（表單）：選分類、填品名／單位／單價 → 存進該分類
            check(pg.locator(K + '[data-role="pv-item-cat"] option').all_inner_texts() == ['請選擇分類', '食材'], '新增分類後：新增品項的下拉出現「食材」')
            hdr = pg.locator(K + '[data-cat-acc]').first.locator('option').all_inner_texts()
            check(not any('新建一組庫存盤點' in o or '（' in o for o in hdr), '分類卡片上的下拉也沒有（新建一組庫存盤點）：%s' % hdr[:4])
            pg.fill(K + '[data-role="pv-item-name"]', '表單新增品項')
            pg.click(K + '[data-role="pv-add-item"] [type=submit]')
            pg.wait_for_selector('.toast:has-text("請選擇這個品項屬於哪個分類")', timeout=10000)
            check(pg.locator(cat('食材') + ' [data-role="pv-item"]:has(input[value="表單新增品項"])').count() == 0, '新增品項沒選分類：擋下、沒有新增')
            pg.select_option(K + '[data-role="pv-item-cat"]', label='食材')
            pg.fill(K + '[data-role="pv-item-unit"]', '包')
            pg.fill(K + '[data-role="pv-item-price"]', '12.5')
            pg.click(K + '[data-role="pv-add-item"] [type=submit]')
            pg.wait_for_selector(cat('食材') + ' [data-role="pv-item"]:has(input[value="表單新增品項"])')
            saved(pg, '已新增品項')
            fr = cat('食材') + ' [data-role="pv-item"]:has(input[value="表單新增品項"])'
            check(pg.locator(fr + ' [data-f="unit"]').input_value() == '包' and pg.locator(fr + ' [data-f="price"]').input_value() == '12.5' and pg.locator(fr + ' [data-f="qty"]').input_value() == '', '表單新增的品項：單位包、單價 12.5、數量空白')
            inv0 = backend('getInventory', {'store_id': 'S02', 'month': M1})['data']
            check([i['name'] for c in inv0['cats'] for i in c['items']] == ['表單新增品項'], '後端：品項存進食材分類')
            pg.click(fr + ' [data-act="del-item"]')
            pg.click('.dialog button:has-text("刪除")')
            pg.wait_for_selector(fr, state='detached')

            # 新增品項／新增分類防重複：同一瞬間送出兩次只能有一筆；失敗後按鈕恢復、內容保留、可再送
            names = lambda nm: [i['name'] for c in backend('getInventory', {'store_id': 'S02', 'month': M1})['data']['cats'] for i in c['items'] if i['name'] == nm]
            cats_of = lambda nm: [c for c in backend('getInventory', {'store_id': 'S02', 'month': M1})['data']['cats'] if c['name'] == nm]
            dbl = "(f) => { const b = f.querySelector('[type=submit]'); f.requestSubmit(); const a = b.disabled; f.requestSubmit(); return a; }"
            pg.fill(K + '[data-role="pv-item-name"]', '連點品項')
            pg.select_option(K + '[data-role="pv-item-cat"]', label='食材')
            pg.fill(K + '[data-role="pv-item-price"]', '7')
            off = pg.locator(K + '[data-role="pv-add-item"]').evaluate(dbl)
            pg.wait_for_selector(cat('食材') + ' [data-role="pv-item"]:has(input[value="連點品項"])')
            saved(pg, '已新增品項')
            check(off is True, '新增品項：第一次送出後按鈕立刻停用')
            check(len(names('連點品項')) == 1 and pg.locator(cat('食材') + ' [data-role="pv-item"]:has(input[value="連點品項"])').count() == 1, '新增品項：同一瞬間送出兩次，後端只有一筆：%s' % names('連點品項'))
            check(pg.locator(K + '[data-role="pv-add-item"] [type=submit]').is_enabled() and pg.locator(K + '[data-role="pv-item-name"]').input_value() == '', '新增品項：成功後按鈕恢復、表單清空')
            pg.click(cat('食材') + ' [data-role="pv-item"]:has(input[value="連點品項"]) [data-act="del-item"]')
            pg.click('.dialog button:has-text("刪除")')
            pg.wait_for_selector(cat('食材') + ' [data-role="pv-item"]:has(input[value="連點品項"])', state='detached')

            pg.fill(K + '[data-role="pv-new-name"]', '連點分類')
            pg.select_option(K + '[data-role="pv-new-acc"]', label='包材庫存盤點')
            off = pg.locator(K + '[data-role="pv-add-cat"]').evaluate(dbl)
            pg.wait_for_selector(cat('連點分類'))
            saved(pg, '已新增分類')
            pg.wait_for_timeout(800)
            check(off is True, '新增分類：第一次送出後按鈕立刻停用')
            check(len(cats_of('連點分類')) == 1 and pg.locator(K + '.toast:has-text("已經有")').count() == 0 and pg.locator('.toast:has-text("已經有")').count() == 0, '新增分類：同一瞬間送出兩次，後端只有一個、第二次沒送出（沒有「已經有」錯誤）')
            pg.click(cat('連點分類') + ' [data-act="del-cat"]')
            pg.click('.dialog button:has-text("刪除")')
            pg.wait_for_selector(cat('連點分類'), state='detached')

            # 失敗（分類同名被擋）：按鈕恢復、剛填的內容還在、改名後可以再送
            pg.fill(K + '[data-role="pv-new-name"]', '食材')
            pg.select_option(K + '[data-role="pv-new-acc"]', label='包材庫存盤點')
            acc0 = pg.locator(K + '[data-role="pv-new-acc"]').input_value()
            pg.click(K + '[data-role="pv-add-cat"] [type=submit]')
            pg.wait_for_selector('.toast:has-text("已經有「食材」這個分類")', timeout=15000)
            pg.wait_for_function("() => { const b = document.querySelector('[data-keep=pnl] [data-role=pv-add-cat] [type=submit]'); return b && !b.disabled; }", timeout=15000)
            check(pg.locator(K + '[data-role="pv-new-name"]').input_value() == '食材' and pg.locator(K + '[data-role="pv-new-acc"]').input_value() == acc0 != '', '新增分類失敗（同名被擋）：按鈕恢復、名稱與所選組別保留')
            pg.fill(K + '[data-role="pv-new-name"]', '失敗後再送')
            pg.click(K + '[data-role="pv-add-cat"] [type=submit]')
            pg.wait_for_selector(cat('失敗後再送'))
            saved(pg, '已新增分類')
            check(len(cats_of('失敗後再送')) == 1, '新增分類：失敗後改名再送成功，後端一個')
            pg.click(cat('失敗後再送') + ' [data-act="del-cat"]')
            pg.click('.dialog button:has-text("刪除")')
            pg.wait_for_selector(cat('失敗後再送'), state='detached')

            # 失敗（品項要放的分類已被別人刪掉）：按鈕恢復、品名單位單價保留、改選分類可再送
            inv_t = backend('getInventory', {'store_id': 'S02', 'month': M1})['data']
            acc_ok = [c['acc_id'] for c in inv_t['cats'] if c['name'] == '食材'][0]
            tmp = backend('saveInventory', {'store_id': 'S02', 'month': M1, 'op': 'saveCat', 'name': '暫存分類', 'acc_id': acc_ok})
            check(tmp['ok'], '準備：暫存分類：%s' % tmp.get('error'))
            go(pg, 'S02', M2)   # 換月再換回來＝重新載入，才看得到剛由後端建的分類
            go(pg, 'S02', M1)
            pg.wait_for_selector(cat('暫存分類'))
            pg.select_option(K + '[data-role="pv-item-cat"]', label='暫存分類')
            pg.fill(K + '[data-role="pv-item-name"]', '失敗再送品項')
            pg.fill(K + '[data-role="pv-item-unit"]', '箱')
            pg.fill(K + '[data-role="pv-item-price"]', '9')
            tmp_id = [c['cat_id'] for c in backend('getInventory', {'store_id': 'S02', 'month': M1})['data']['cats'] if c['name'] == '暫存分類'][0]
            check(backend('saveInventory', {'store_id': 'S02', 'month': M1, 'op': 'deleteCat', 'cat_id': tmp_id})['ok'], '準備：別人把暫存分類刪掉')
            pg.click(K + '[data-role="pv-add-item"] [type=submit]')
            pg.wait_for_selector('.toast:has-text("找不到這個分類")', timeout=15000)
            pg.wait_for_function("() => { const b = document.querySelector('[data-keep=pnl] [data-role=pv-add-item] [type=submit]'); return b && !b.disabled; }", timeout=15000)
            check([pg.locator(K + '[data-role="%s"]' % r).input_value() for r in ('pv-item-name', 'pv-item-unit', 'pv-item-price')] == ['失敗再送品項', '箱', '9'], '新增品項失敗（分類已被刪）：按鈕恢復、品名單位單價保留')
            pg.select_option(K + '[data-role="pv-item-cat"]', label='食材')
            pg.click(K + '[data-role="pv-add-item"] [type=submit]')
            pg.wait_for_selector(cat('食材') + ' [data-role="pv-item"]:has(input[value="失敗再送品項"])')
            saved(pg, '已新增品項')
            check(len(names('失敗再送品項')) == 1, '新增品項：失敗後改選分類再送成功，後端一筆')
            pg.click(cat('食材') + ' [data-role="pv-item"]:has(input[value="失敗再送品項"]) [data-act="del-item"]')
            pg.click('.dialog button:has-text("刪除")')
            pg.wait_for_selector(cat('食材') + ' [data-role="pv-item"]:has(input[value="失敗再送品項"])', state='detached')

            add_item(pg, '食材', '牛肉', '公斤', '250', '3.5', '冷凍庫')
            add_item(pg, '食材', '高麗菜', '顆', '40', '10')
            add_item(pg, '食材', '試算刪除', '包', '1', '1')
            amt = pg.locator(cat('食材') + ' [data-role="pv-item"]:has(input[value="牛肉"]) td.n').inner_text()
            check(amt == '875', '牛肉 250×3.5＝875：%s' % amt)
            pg.click(cat('食材') + ' [data-role="pv-item"]:has(input[value="試算刪除"]) [data-act="del-item"]')
            pg.click('.dialog button:has-text("刪除")')
            pg.wait_for_selector(cat('食材') + ' [data-role="pv-item"]:has(input[value="試算刪除"])', state='detached')
            total = pg.locator(cat('食材') + ' .pv-ch b').inner_text()
            check(total == '1,275', '刪掉一項後食材合計 1,275：%s' % total)
            add_cat(pg, '包材', '包材庫存盤點')
            add_item(pg, '包材', '外帶盒', '個', '2.5', '120')
            add_item(pg, '包材', '筷子', '雙', '0.35', '1000')
            # 數量打錯：擋下、紅框
            r = new_row('包材')
            pg.fill(r + ' [data-f="name"]', '吸管')
            pg.fill(r + ' [data-f="qty"]', '0.33333')
            pg.click(PICK, position={'x': 2, 'y': 2})
            pg.wait_for_selector('.toast:has-text("最多 4 位小數")', timeout=10000)
            check(pg.locator(r + ' [data-f="qty"].bad').count() == 1, '數量 5 位小數：擋下、紅框')
            pg.fill(r + ' [data-f="name"]', '')
            pg.fill(r + ' [data-f="qty"]', '')
            # 期初
            g = K + '[data-role="pv-group"][data-now="A021"]'
            check(pg.locator(g + ' [data-open]').count() == 1, '第一次使用：可以填食材期初')
            pg.fill(g + ' [data-open]', '2000')
            pg.keyboard.press('Tab')
            saved(pg, '期初已存')
            sums = pg.locator(K + '[data-role="pv-groups"] .pv-ch b').inner_text()
            check(sums == '1,925', '寫進本月損益合計 1,925：%s' % sums)
            res = backend('getMonth', {'store_id': 'S02', 'month': M1})['data']['result']['accounts']
            check(res.get('A020') == 2000 and res.get('A021') == -1275, '後端：食材上月 2,000、本月 −1,275：%s %s' % (res.get('A020'), res.get('A021')))
            shot(pg, '41-庫存盤點-總部')

            # ---------- ② 本月損益只能看、點名稱回來 ----------
            go(pg, 'S02', M1, 'month')
            rw = K + '#pm-A021'
            check(pg.locator(rw).get_attribute('data-kind') == 'inv', '本月損益：食材那一組由庫存盤點帶入')
            txt = pg.locator(rw).inner_text()
            check('食材庫存盤點' in txt and '1,275' in txt and '庫存盤點' in txt and pg.locator(rw + ' input').count() == 0, '名稱「食材庫存盤點」、金額 1,275、沒有輸入格：%s' % txt.replace('\n', ' '))
            check(pg.locator(K + '[data-role="pm-group"][data-group="食材"] [data-role="pm-sub"][data-sub="庫存"]').inner_text().startswith('庫存盤點'), '中項顯示「庫存盤點」')
            shot(pg, '42-本月損益-庫存盤點列', False)
            pg.click(rw + ' [data-act="inv"]')
            pg.wait_for_function("() => location.hash.indexOf('#/pnl/inventory') === 0")
            settle(pg)
            check(pg.locator(cat('食材')).count() == 1, '點名稱回到庫存盤點')

            # ---------- ③ 匯出、列印、定稿鎖住 ----------
            with pg.expect_download() as dl:
                pg.click(K + '[data-act="xlsx"]')
            check(dl.value.suggested_filename == '庫存盤點_鼎兆元總部_%s.xlsx' % M1, '匯出 Excel：%s' % dl.value.suggested_filename)
            check(pg.locator(K + '[data-act="print"]').count() == 1, '有列印按鈕')
            pend = backend('getMonth', {'store_id': 'S02', 'month': M1})['data']['result']['pending']
            check(backend('finalize', {'store_id': 'S02', 'month': M1, 'zero_confirm': pend})['ok'], '準備：定稿 ' + M1)
            go(pg, 'S02', M2)
            go(pg, 'S02', M1)
            check('已定稿' in pg.locator(K + '[data-role="pv-note"]').inner_text() and pg.locator(K + '[data-role="pv-cat"] input:not([disabled])').count() == 0
                  and pg.locator(K + '[data-role="pv-add-cat"]').count() == 0, '定稿後整頁鎖住')

            # ---------- ④ 下個月 ----------
            go(pg, 'S02', M2)
            note = pg.locator(K + '[data-role="pv-note"]').inner_text()
            check(('沿用 %s' % M1) in note and '數量空白' in note, '下個月沿用上月品項：%s' % note)
            q = pg.locator(cat('食材') + ' [data-role="pv-item"]:has(input[value="牛肉"]) [data-f="qty"]')
            check(q.input_value() == '' and pg.locator(cat('食材') + ' [data-role="pv-item"]:has(input[value="牛肉"]) [data-f="price"]').input_value() == '250', '數量空白、單價帶入')
            last = pg.locator(K + '[data-role="pv-group"][data-now="A021"] td.n').first.inner_text()
            check(last.startswith('1,275'), '上月庫存盤點＝1,275：%s' % last)
            q.fill('2')
            pg.click(PICK, position={'x': 2, 'y': 2})
            saved(pg)
            d = pg.locator(cat('食材') + ' [data-role="pv-diff"]')
            check(d.count() == 1 and 'warn' in (d.get_attribute('class') or '') and '-61%' in d.inner_text(), '比上月差超過 30%% 標黃：%s' % (d.inner_text() if d.count() else ''))
            res = backend('getMonth', {'store_id': 'S02', 'month': M2})['data']['result']['accounts']
            check(res.get('A020') == 1275 and res.get('A021') == -500, '後端：%s 食材 1,275−500：%s %s' % (M2, res.get('A020'), res.get('A021')))
            shot(pg, '43-庫存盤點-下個月')

            # ---------- ⑥-1 別人改過同一品項 → 不靜默覆蓋 ----------
            inv = backend('getInventory', {'store_id': 'S02', 'month': M2})['data']
            beef = [i for i in inv['cats'][0]['items'] if i['name'] == '牛肉'][0]
            r = backend('saveInventory', {'store_id': 'S02', 'month': M2, 'op': 'saveItem', 'item_id': beef['item_id'], 'base_ver': beef['ver'], 'cat_id': inv['cats'][0]['cat_id'],
                                          'name': '牛肉', 'unit': '公斤', 'price': 250, 'qty': 4, 'note': '冷凍庫'})
            check(r['ok'], '準備：別人把牛肉改成 4')
            q.fill('3')
            pg.click(PICK, position={'x': 2, 'y': 2})
            pg.wait_for_selector('.toast:has-text("已被他人更新，請重新整理")', timeout=15000)
            pg.wait_for_function("() => { const x = document.querySelector('[data-keep=pnl] [data-role=pv-cat] [data-role=pv-item] [data-f=qty]'); return x && x.value === '4'; }", timeout=15000)
            res = backend('getMonth', {'store_id': 'S02', 'month': M2})['data']['result']['accounts']
            check(res.get('A021') == -1000, '別人改的 4 沒被蓋掉（−1,000），畫面重新載入成 4：%s' % res.get('A021'))

            # ---------- ⑤ 設定對照表、只能看的人、手機 ----------
            pg.evaluate("() => { location.hash = '#/pnl/settings?tab=invmap'; }")
            pg.wait_for_selector(K + '[data-role="pnl-invmap-row"]', timeout=20000)
            rows = pg.locator(K + '[data-role="pnl-invmap-row"]')
            check(rows.count() >= 8, '對照表列出門市營運的商品類別：%d' % rows.count())
            clean = K + '[data-role="pnl-invmap-row"]:has-text("清潔用品") select'
            check(pg.locator(clean).input_value() == '', '清潔用品預設不計入')
            pg.select_option(clean, label='包材庫存盤點')
            pg.click(K + '[data-role="pnl-invmap-save"]')
            pg.click('.dialog button:has-text("確認存檔")')
            pg.wait_for_selector('.toast:has-text("已存檔")', timeout=15000)
            m = backend('getInventory', {'map': True})['data']['rows']
            check([x['acc_id'] for x in m if x['cat'] == '清潔用品'] == ['A030'], '後端對照表：清潔用品 → 包材')

            rd = new_page('pnlrd')
            rd.click('[data-nav="pnl"]')
            go(rd, 'S02', M2)
            check(rd.locator(K + 'input.in:not([disabled])').count() == 0 and rd.locator(K + '[data-role="pv-add-cat"]').count() == 0, '只能看的人：沒有可以打字的格子')
            check(rd.locator(K + '[data-act="xlsx"]').count() == 1, '只能看的人：可以匯出')

            mb = new_page('pnladm', 390, 844)
            mb.evaluate("() => { location.hash = '#/pnl/inventory?store=S02&month=%s'; }" % M2)
            mb.wait_for_selector(K + '[data-role="pv-cat"]', timeout=20000)
            mb.wait_for_timeout(300)
            check(wide(mb) <= 0, '手機庫存盤點：沒有橫向捲動（%s）' % wide(mb))
            shot(mb, '44-庫存盤點-手機')

            # ---------- ⑥-2 門市：沒有上月資料 → 門市分頁填期初 ----------
            SM = max(M2, '2026-12')   # 門市 2026-12 起才自動帶入
            go(pg, 'S01', SM)
            pg.click(K + '[data-act="sync"]')
            pg.wait_for_selector(K + '[data-role="pv-store-cats"]', timeout=40000)
            settle(pg)
            gs = K + '[data-role="pv-group"]:has([data-open])'
            check(pg.locator(gs).count() >= 1, '門市沒有上月資料：有期初輸入格')
            now_id = pg.locator(gs).first.get_attribute('data-now')
            m0 = backend('getMonth', {'store_id': 'S01', 'month': SM})['data']
            last_id = [k for k, v in m0['inventory']['last_of'].items() if v == now_id][0]
            before = m0['result']
            pg.fill(gs + ' [data-open]', '3000')
            pg.keyboard.press('Tab')
            saved(pg, '期初已存')
            after = backend('getMonth', {'store_id': 'S01', 'month': SM})['data']['result']
            check(after['accounts'].get(last_id) == 3000, '門市期初寫進上月格：%s' % after['accounts'].get(last_id))
            check(after['net_profit'] < before['net_profit'], '門市填期初後淨利有扣減：%s → %s' % (before['net_profit'], after['net_profit']))
            shot(pg, '45-庫存盤點-門市期初')

            check(not errors, '沒有程式錯誤：%s' % errors[:3])
            check(not mock.leaked, '沒有送出不該送的欄位：%s' % mock.leaked[:3])
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    main()
