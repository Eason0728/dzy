#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e T22：損益試算「本月損益」營業收入依收款別分列（墨竹亭六店，2026-12-28）。

後端是本機真的損益後端（pnl_backend.mjs，PNL_E2E_MZT=1），全部假資料假金鑰：
  墨竹亭（S21）A001 備註帶收款別附記 → 八列；點開看 A001 那筆（不顯示附記段）、換列、關閉；光復仍是五列；手機不橫向捲動；
  A001 取值方式不是匯入／公式時，八列面板的「再加一筆」送出的科目仍是 A001；作廢系統那筆 → 回到一般列、面板還在。
分支測試時用環境變數 PNL_AUTO_DIR、DZY_KIT_DIR 指到要測的後端；PNL_SHOTS 指定資料夾就留截圖。
"""
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, check, finish, start_server, pick_port

from playwright.sync_api import sync_playwright

PORT = pick_port(8833)
BPORT = pick_port(18923)
K = '[data-keep="pnl"] '
SHOTS = os.environ.get('PNL_SHOTS', '')


def main():
    proc = subprocess.Popen(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pnl_backend.mjs'), str(BPORT)],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=dict(os.environ, PNL_E2E_MZT='1'))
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
    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    USERS['pnladm'] = {'password': 'e2e-pw', 'perms': ['platform.self', 'pnl.admin'], 'user': {'id': 'u-pnladm', 'name': '損益管理', 'role': 'staff', 'node': ''}}
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def new_page(w=1280, h=900):
                ctx = browser.new_context(viewport={'width': w, 'height': h}, has_touch=w < 500, is_mobile=w < 500)
                pg = ctx.new_page()
                pg.on('pageerror', lambda e: errors.append(str(e)))
                mock.install(pg)
                pg.goto(base + '/index.html')
                pg.fill('#login-username', 'pnladm')
                pg.fill('#login-password', 'e2e-pw')
                pg.click('[data-role="submit"]')
                pg.wait_for_selector('[data-role="module-card"],[data-role="m-tabs"]', state='attached', timeout=15000)
                return pg

            def settle(pg):
                pg.wait_for_function("() => { const b = document.querySelector('[data-keep=pnl] [data-role=pm-body]'); return b && b.children.length && !b.querySelector('[data-role=pnl-loading]'); }", timeout=20000)
                pg.wait_for_timeout(120)

            def go(pg, store):
                pg.evaluate("(h) => { location.hash = h; }", '#/pnl/month?store=%s' % store)
                pg.wait_for_function("(s) => { const e = document.querySelector('[data-keep=pnl] [data-role=pnl-store]'); return e && e.value === s; }", arg=store, timeout=20000)
                settle(pg)

            def shot(pg, name, full=True):
                if SHOTS:
                    pg.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=full)

            row = lambda a: K + '#pm-' + a
            tile = lambda pg, k: pg.locator(K + '[data-role="pm-sum"] [data-k="%s"] b' % k).inner_text()
            toast = lambda pg, t: pg.wait_for_selector('.toast:has-text("%s")' % t, timeout=10000)
            group = lambda g: K + '[data-role="pm-group"][data-group="%s"] ' % g
            wide = lambda pg: pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")

            pg = new_page()
            pg.click('[data-nav="pnl"]')
            settle(pg)
            mb = new_page(390, 844)

            revrows = lambda p: p.locator(group('營收') + '[data-role="pm-row"]').evaluate_all("els => els.map(e => [e.dataset.acc, e.querySelector('.nm').firstChild.textContent, (e.querySelector('.v') || {}).textContent || ''])")
            panel = K + '[data-role="pm-panel"]'
            go(pg, 'S21')
            got = revrows(pg)
            check([x[1:] for x in got] == [['現金', '13,500'], ['LINE Pay', '3,500'], ['foodpanda', '1,200'], ['Uber Eats', '2,300'], ['街口', '0'], ['全盈', '0'], ['信用卡', '2,000'], ['其他', '0']], '墨竹亭：八列與金額：%s' % got)
            check(pg.locator(group('營收') + '.pm-gh b').inner_text().split('\n')[-1] == '22,500' and tile(pg, 'income') == '22,500', '八列加總＝營業收入')
            check(pg.locator(group('營收') + '[data-cell]').count() == 0 and pg.locator(group('營收') + '.pm-auto').count() == 8, '八列都是自動 POS、不能打字')
            shot(pg, '40-墨竹亭-八列-電腦')
            pg.click(row('A001-lp') + ' [data-act="open"]')
            pg.wait_for_selector(panel)
            txt = pg.inner_text(panel)
            check(pg.locator(panel + ' h4').inner_text() == '系統帶入的營業額（合計）' and pg.locator(panel + ' [data-role="pm-entry"]').count() == 1 and '22,500' in txt, '點任一列：看 A001 那筆：%s' % txt)
            check('pay11' not in txt and '墨竹亭每日營收表' in txt and pg.locator(panel + ' [data-act="void"]').count() == 1, '面板不顯示附記段、可作廢')
            shot(pg, '41-墨竹亭-點開面板', False)
            pg.click(row('A001-fp') + ' [data-act="open"]')
            check(pg.locator(panel).count() == 1 and pg.get_attribute(row('A001-fp') + ' [data-act="open"]', 'aria-expanded') is not None, '換點別列：同一個面板移過去')
            pg.click(panel + ' [data-act="close"]')
            check(pg.locator(panel).count() == 0 and pg.evaluate("() => document.activeElement.dataset.acc") == 'A001-fp', '關閉後游標回到那一列')
            go(pg, 'S01')
            names = [x[1] for x in revrows(pg)]
            check(names[:5] == ['內用、外帶', 'Uber Eats', 'foodpanda', 'foodomo', '你訂'] and '現金' not in names, '光復仍是原本五列：%s' % names)
            shot(pg, '42-光復-五列-電腦')
            mb.evaluate("() => { location.hash = '#/pnl/month'; }")
            settle(mb)
            go(mb, 'S21')
            check(len(revrows(mb)) == 8 and wide(mb) <= 0, '手機八列：沒有橫向捲動（%s）' % wide(mb))
            shot(mb, '43-墨竹亭-八列-手機')
            mb.tap(row('A001-cash') + ' .nm [data-act="open"]')
            mb.wait_for_selector(panel)
            check(wide(mb) <= 0, '手機點開面板：沒有橫向捲動')
            shot(mb, '44-墨竹亭-面板-手機', False)
            # A001 的取值方式被改成手動：八列面板會出現「再加一筆」，送後端的科目要是 A001，不是列代號 A001-lp（假的回應擋下，不寫資料）
            import pnl_mock
            real, sent = pnl_mock.proxy, []

            def manual_a001(x):
                if isinstance(x, dict):
                    if x.get('acc_id') == 'A001' and 'mode' in x:
                        x['mode'] = '手動'
                    for v in x.values():
                        manual_a001(v)
                elif isinstance(x, list):
                    for v in x:
                        manual_a001(v)
                return x

            def fake(m, body):
                if body.get('action') == 'addEntry':
                    sent.append(body['payload']['entry']['acc_id'])
                    return 200, {'ok': False, 'error': 'BAD_INPUT', 'message': '測試擋下'}
                status, res = real(m, body)
                return status, manual_a001(res)

            pnl_mock.proxy = fake
            try:
                ed = new_page()
                ed.click('[data-nav="pnl"]')
                settle(ed)
                go(ed, 'S21')
                ed.click(row('A001-lp') + ' [data-act="open"]')
                ed.wait_for_selector(panel + ' [data-role="pm-form"]')
                ed.fill(panel + ' [data-role="pm-amount"]', '100')
                ed.click(panel + ' [type="submit"]')
                ed.wait_for_selector(panel + ' [data-role="pm-err"]:has-text("測試擋下")')
                check(sent == ['A001'], '八列面板再加一筆：送出的科目是 A001：%s' % sent)
                ed.click(panel + ' [data-act="close"]')
                one = ed.locator(group('食材') + '[data-role="pm-row"] [data-act="open"]').first
                acc = one.get_attribute('data-acc')
                one.click()
                ed.fill(panel + ' [data-role="pm-amount"]', '100')
                ed.click(panel + ' [type="submit"]')
                ed.wait_for_selector(panel + ' [data-role="pm-err"]:has-text("測試擋下")')
                check(sent[1:] == [acc], '一般列再加一筆：送出的科目是那一列：%s／%s' % (sent, acc))
                ed.context.close()
            finally:
                pnl_mock.proxy = real

            pg.bring_to_front()
            go(pg, 'S21')
            pg.click(row('A001-ue') + ' [data-act="open"]')
            pg.wait_for_selector(panel)
            pg.click(panel + ' [data-act="void"]')
            pg.fill('.dialog [data-role="pnl-reason"]', '測試')
            pg.click('.dialog .btn-danger')
            toast(pg, '已作廢')
            pg.wait_for_function("() => !document.querySelector('[data-keep=pnl] #pm-A001-cash')")
            settle(pg)
            check(pg.locator(row('A001')).count() == 1 and pg.locator(row('A001') + ' + [data-role="pm-panel"]').count() == 1 and pg.locator(panel + ' h4').inner_text() == '內用、外帶', '作廢系統那筆：回到一般列，面板還在 A001')

            check(not errors, '沒有程式錯誤：%s' % errors[:3])
            check(not mock.leaked, '沒有送出不該送的欄位：%s' % mock.leaked[:3])
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    main()
