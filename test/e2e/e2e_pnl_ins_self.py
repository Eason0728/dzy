#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：自己加的項目「不計入費用」（2026-12-08，同仁自負額代扣代繳不是公司成本）。

後端是本機真的損益後端（pnl_backend.mjs），全部假資料假金鑰。小辛辣總部換成自己的清單後，在「人事／保險費用」按「＋新增項目」：
  勾「不計入費用」新增 → 打 1,228：保險費用小計、人事合計、淨利都不動；項目還在、還能填、標「不計入費用」；
  不勾新增 → 打 1,228 → 小計、人事合計加 1,228、淨利少 1,228；點名稱按「不計入費用」→ 確認 → 數字回到不含 1,228；再「改回計入費用」。
  上個月的數字全程不變；庫存項目與分組沒有這個選項。
分支測試時用環境變數 PNL_AUTO_DIR、DZY_KIT_DIR 指到要測的後端。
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
    PREV = shift(M, -1)

    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    USERS['pnladm'] = {'password': 'e2e-pw', 'perms': ['platform.self', 'pnl.admin'], 'user': {'id': 'u-pnladm', 'name': '損益管理', 'role': 'staff', 'node': ''}}

    st = backend('getSettings', {})['data']
    rows = [dict(x, name={'S30': '小辛辣總部'}.get(x['store_id'], x['name'])) for x in st['stores']]
    check(backend('saveSettings', {'table': 'stores', 'rows': rows, 'base_version': (st.get('versions') or {}).get('stores')})['ok'], '準備：單位名稱')
    def wait_for(f, sec=20):
        for _ in range(sec * 5):
            if f():
                return True
            time.sleep(0.2)
        return False

    backend('refreshConnectors', {'store_id': 'S30', 'month': M})
    check(wait_for(lambda: any(e['acc_id'] == 'A031' and not e['void'] for e in backend('getMonth', {'store_id': 'S30', 'month': M})['data']['entries'])), '準備：總部先有薪資帶入')
    r = backend('loadUnitAccounts', {'store_id': 'S30', 'apply': True})
    check(r['ok'], '準備：送出換清單 %s' % str(r)[:200])
    done = False
    for _ in range(30):
        time.sleep(2)
        if backend('getMonth', {'store_id': 'S30', 'month': M})['data'].get('own_accounts') is True:
            done = True
            break
    check(done, '準備：總部換成自己的清單（排隊做完）')
    for a, n in [('A041', 2651), ('A042', 1466), ('A043', 1818)]:
        check(backend('addEntry', {'entry': {'store_id': 'S30', 'month': M, 'acc_id': a, 'amount': n, 'split_months': 1}})['ok'], '準備：' + a)

    month = lambda m=M: backend('getMonth', {'store_id': 'S30', 'month': m})['data']
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            pg = ctx.new_page()
            pg.on('pageerror', lambda e: errors.append(str(e)))
            mock.install(pg)
            pg.goto(base + '/index.html')
            pg.fill('#login-username', 'pnladm')
            pg.fill('#login-password', USERS['pnladm']['password'])
            pg.click('[data-role="submit"]')
            pg.wait_for_selector('[data-role="module-card"],[data-role="m-tabs"]', state='attached', timeout=15000)
            pg.evaluate("(h) => { location.hash = h; }", '#/pnl/month?store=S30&month=%s' % M)
            pg.wait_for_function("() => { const b = document.querySelector('[data-keep=pnl] [data-role=pm-body]'); return b && b.children.length && !b.querySelector('[data-role=pnl-loading]'); }", timeout=20000)
            pg.wait_for_timeout(150)

            row = lambda a: K + '#pm-' + a
            group = lambda g: K + '[data-role="pm-group"][data-group="%s"] ' % g
            num = lambda t: int(t.split('\n')[-1].replace(',', '').replace('−', '-'))
            tile = lambda k: num(pg.locator(K + '[data-role="pm-sum"] [data-k="%s"] b' % k).inner_text())
            people = lambda: num(pg.locator(group('人事') + '.pm-gh b').inner_text())
            ins = lambda: num(pg.locator(group('人事') + '[data-role="pm-sub"][data-sub="保險費用"] span:last-child').inner_text())
            toast = lambda t: pg.wait_for_selector('.toast:has-text("%s")' % t, timeout=10000)

            def saved():
                pg.wait_for_timeout(80)
                pg.wait_for_function("() => document.querySelector('[data-keep=pnl] [data-role=pm-root]').getAttribute('aria-busy') !== 'true'", timeout=70000)
                pg.wait_for_timeout(80)

            def add_item(name, tick):
                pg.click(group('人事') + '[data-act="add-item"][data-sub="保險費用"]')
                pg.wait_for_selector(K + '[data-role="pm-new-name"]')
                pg.fill(K + '[data-role="pm-new-name"]', name)
                check(pg.locator(K + '[data-role="pm-notin"]').count() == 1, '新增項目有「不計入費用」勾選')
                if tick:
                    pg.check(K + '[data-role="pm-notin"]')
                pg.keyboard.press('Enter')
                pg.wait_for_function("() => (document.activeElement.dataset.cell || '').startsWith('U')", timeout=15000)
                return pg.evaluate("() => document.activeElement.dataset.cell")

            ins0, people0, net0 = ins(), people(), tile('net')
            check(ins0 >= 2651 + 1466 + 1818, '保險費用小計至少有 2651＋1466＋1818：%d' % ins0)
            prev_before = month(PREV)['result']

            # 勾「不計入費用」新增
            a = add_item('同仁自負額（代扣代繳）', True)
            pg.keyboard.type('1228')
            pg.keyboard.press('Tab')
            saved()
            check(pg.locator(row(a) + ' small:has-text("不計入費用")').count() == 1, '列上標「不計入費用」')
            check(pg.locator(row(a) + ' [data-cell="%s"]' % a).input_value() in ('1228', '1,228'), '金額還在、還能填：%s' % pg.locator(row(a) + ' [data-cell="%s"]' % a).input_value())
            check((ins(), people(), tile('net')) == (ins0, people0, net0), '小計、人事合計、淨利都不含 1,228：%s' % [ins(), people(), tile('net')])
            m = month()
            check(m['result']['accounts'][a] == 1228 and next(x for x in m['accounts'] if x['acc_id'] == a)['in_pnl'] is False, '後端：金額 1228、這個月不計入損益')

            # 不勾新增：照舊算進去，再用面板設成不計入
            b = add_item('另一筆代扣', False)
            pg.keyboard.type('1228')
            pg.keyboard.press('Tab')
            saved()
            check((ins(), people(), tile('net')) == (ins0 + 1228, people0 + 1228, net0 - 1228), '沒勾：算進小計與人事，淨利少 1,228：%s' % [ins(), people(), tile('net')])
            pg.click(row(b) + ' [data-act="open"]')
            pg.wait_for_selector(K + '[data-act="inpnl"]')
            check(pg.inner_text(K + '[data-act="inpnl"]') == '不計入費用', '面板有「不計入費用」按鈕')
            pg.click(K + '[data-act="inpnl"]')
            pg.click('.dialog .btn-primary')
            toast('已設成不計入費用')
            pg.wait_for_function("() => document.querySelectorAll('[data-keep=pnl] small').length > 0")
            pg.wait_for_timeout(200)
            check((ins(), people(), tile('net')) == (ins0, people0, net0), '設成不計入後回到不含 1,228：%s' % [ins(), people(), tile('net')])
            pg.click(row(b) + ' [data-act="open"]')
            pg.wait_for_selector(K + '[data-act="inpnl"]')
            check(pg.inner_text(K + '[data-act="inpnl"]') == '改回計入費用', '已不計入的項目按鈕變成「改回計入費用」')
            pg.click(K + '[data-act="inpnl"]')
            pg.click('.dialog .btn-primary')
            toast('已改回計入費用')
            pg.wait_for_timeout(300)
            check((ins(), people(), tile('net')) == (ins0 + 1228, people0 + 1228, net0 - 1228), '改回計入：又算進去：%s' % [ins(), people(), tile('net')])
            check(month(PREV)['result'] == prev_before, '上個月的數字全程不變')

            # 庫存沒有這個選項、分組也沒有
            pg.click(group('庫存') + '[data-act="add-item"]')
            pg.wait_for_selector(K + '[data-role="pm-new-name"]')
            check(pg.locator(K + '[data-role="pm-notin"]').count() == 0, '庫存新增項目沒有「不計入費用」')
            pg.keyboard.press('Escape')
            pg.click(group('人事') + '[data-act="add-sub"]')
            pg.wait_for_selector(K + '[data-role="pm-new-name"]')
            check(pg.locator(K + '[data-role="pm-notin"]').count() == 0, '新增分組沒有「不計入費用」')

            check(not errors, '沒有程式錯誤：%s' % errors[:3])
            check(not mock.leaked, '沒有送出不該送的欄位：%s' % mock.leaked[:3])
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    main()
