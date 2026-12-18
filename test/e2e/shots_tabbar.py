#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""分頁列截圖＋橫向捲動量測（2026-12-19，營運工具改外觀第 2、4 點；改前改後用同一支）。全程 mock、示範資料（人名「示範管理員」），不碰真後端。

用法：python3 test/e2e/shots_tabbar.py <輸出資料夾> <前綴 before|after> [埠]
  模組：營運工具（storeops，動態分頁 7 個＋「在新分頁開啟」，假營運系統頁送選單）、表單簽核（approvals，8 個）、
        稽核（audit-ops，4 個＝邊界）、同仁名單（staff，5 個＝剛好多 1 個）、人員管理（users，2 個＝很少）
  寬度 1384／390／320。每張量 document.documentElement.scrollWidth <= innerWidth，結果寫 <前綴>_橫捲量測.txt；390／320 有一張超過就 exit 1。
  前綴 after 另拍：手機「⋯」展開、選中分頁在「⋯」裡（營運工具、表單簽核）、字體特大（fz=3）320 寬的營運工具。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, login, start_server

from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
PREFIX = sys.argv[2] if len(sys.argv) > 2 else 'after'
PORT = int(sys.argv[3]) if len(sys.argv) > 3 else 8881
STORE = 'https://dzy-bulletin.github.io'
TICKET = 'c0ffee' + '0' * 58
USERS['admin']['user']['name'] = '示範管理員'

FAKE_STORE = """<!doctype html><meta charset="utf-8"><title>fake store</title>
<style>body{font-family:sans-serif;color:#555;padding:24px;background:#fafafa}</style>
<script>
var ITEMS = [{id:'home',label:'首頁',badge:0},{id:'purchase',label:'貨單辨識',badge:0},{id:'cashbook',label:'收支登記',badge:1},
  {id:'inventory',label:'庫存盤點',badge:42},{id:'transfer',label:'門市調撥',badge:0},{id:'checklist',label:'開收班巡檢',badge:10,err:true},{id:'staffperm',label:'本店同仁權限',badge:0}];
function nav(cur){ parent.postMessage({type:'dzy-store-nav',v:1,cur:cur,items:ITEMS},'*'); }
window.addEventListener('message', function(e){ var d=e.data||{}; if(d.type==='dzy-store-go') nav(d.id); });
parent.postMessage({type:'dzy-store-ready',v:1},'*');
setTimeout(function(){ nav('home'); }, 150);
</script><body>示範：營運系統頁面（假資料）</body>"""


class M(MockBackend):
    def platform_action(self, action, body):
        if action == 'ssoTicket':
            return {'ok': True, 'data': {'ticket': TICKET, 'expires_in': 60}}
        return super().platform_action(action, body)


MODS = [('storeops', '營運工具', 'home'), ('approvals', '表單簽核', 'submit'), ('audit-ops', '稽核', None), ('staff', '同仁名單', None), ('users', '人員管理', None)]
WIDTHS = [1384, 390, 320]


def open_page(pw, mock, base, width, fz=1):
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={'width': width, 'height': 800})
    page = ctx.new_page()
    mock.install(page)
    page.route(STORE + '/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body=FAKE_STORE))
    page.add_init_script('try { localStorage.setItem("dzy.fz", "%d"); } catch (e) {}' % fz)
    login(page, base, 'admin', '?ui=new')
    return browser, page


def goto_module(page, mid, view=None):
    page.goto(page.url.split('#')[0] + '#/%s%s' % (mid, '/' + view if view else ''))
    page.wait_for_selector('[data-role="view-nav"] .nav-item', state='attached', timeout=15000)
    page.wait_for_timeout(500)
    try:
        page.wait_for_function("() => { const t = document.querySelector('.toast-stack'); return !t || !t.children.length; }", timeout=8000)
    except Exception:
        pass


def measure(page):
    return page.evaluate("""() => { const n = document.querySelector('[data-role="view-nav"]');
      return [document.documentElement.scrollWidth, window.innerWidth, n ? n.scrollWidth : 0, n ? n.clientWidth : 0,
              n ? [...n.querySelectorAll('.nav-item')].filter(b => b.getClientRects().length).length : 0,
              n ? [...n.querySelectorAll('.nav-item')].length : 0, !!(n && n.querySelector('.vt-more') && n.querySelector('.vt-more').getClientRects().length)]; }""")


def main():
    httpd, base = start_server(PORT)
    mock = M(base)
    os.makedirs(OUT, exist_ok=True)
    lines, bad = [], 0

    def shot(page, name, tag):
        nonlocal bad
        sw, iw, nsw, ncw, vis, tot, more = measure(page)
        ok = sw <= iw
        if iw < 861 and not ok:
            bad += 1
        lines.append('%s  doc %d/%d  分頁列 %d/%d  看得到的分頁 %d/%d  「⋯」%s  %s' % ('OK  ' if ok else 'FAIL', sw, iw, nsw, ncw, vis, tot, '有' if more else '無', name))
        print(lines[-1])
        page.screenshot(path=os.path.join(OUT, name), full_page=False)

    with sync_playwright() as pw:
        for mid, label, view in MODS:
            for w in WIDTHS:
                browser, page = open_page(pw, mock, base, w)
                goto_module(page, mid, view)
                shot(page, '%s_%s_%d.png' % (PREFIX, label, w), label)
                browser.close()
        if PREFIX == 'after':
            for w in (390, 320):
                # 營運工具：點「⋯」→ 選「本店同仁權限」（被收進去的分頁）→ 「⋯」變選中樣式；再展開看打勾
                browser, page = open_page(pw, mock, base, w)
                goto_module(page, 'storeops', 'home')
                page.click('[data-vt-more]')
                page.wait_for_selector('[data-role="view-menu"]')
                shot(page, 'after_營運工具_%d_選單展開.png' % w, '')
                page.click('[data-role="view-menu"] [data-view="staffperm"]')
                page.wait_for_timeout(500)
                shot(page, 'after_營運工具_%d_選中在更多裡.png' % w, '')
                page.click('[data-vt-more]')
                page.wait_for_selector('[data-role="view-menu"]')
                shot(page, 'after_營運工具_%d_選中在更多裡_選單展開.png' % w, '')
                browser.close()
                browser, page = open_page(pw, mock, base, w)
                goto_module(page, 'approvals', 'all')
                page.click('[data-vt-more]')
                page.wait_for_selector('[data-role="view-menu"]')
                shot(page, 'after_表單簽核_%d_選中在更多裡_選單展開.png' % w, '')
                browser.close()
            for w in (390, 320):
                browser, page = open_page(pw, mock, base, w, fz=3)
                goto_module(page, 'storeops', 'home')
                shot(page, 'after_營運工具_%d_字體特大.png' % w, '')
                page.click('[data-vt-more]')
                page.wait_for_selector('[data-role="view-menu"]')
                shot(page, 'after_營運工具_%d_字體特大_選單展開.png' % w, '')
                browser.close()
    open(os.path.join(OUT, PREFIX + '_橫捲量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('共 %d 張；手機超過橫捲 %d 張；洩漏請求：%s' % (len(lines), bad, mock.leaked))
    sys.exit(1 if bad or mock.leaked else 0)


if __name__ == '__main__':
    main()
