#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""公告專區 iframe 高度量測＋截圖（2026-12-24，公告管理／新增公告底部空白；改法見 modules/bulletin/frame-size.js）。
全程 mock、示範資料，不連正式佈告欄：佈告欄與營運系統的網址（dzy-bulletin.github.io）整個用本機假頁面攔下，不碰真後端。

用法：python3 test/e2e/shots_bulletin_frame.py <輸出資料夾> [埠，預設 9331]
  視窗：1384×900、1280×720（電腦）、390×844、320×568（手機）；分頁：公告 board、歷史區 hist、公告管理 manage、新增公告 new。
  每個視窗依序切過四個分頁（測「分頁切換」），每個分頁量一次並截圖：
    電腦  框底到視窗底的距離必須在 0～24px（超出視窗底超過 1px 也算不合格）、文件高度 ≤ 視窗高＋1（不能有多餘直向捲軸）、不能橫向捲動
    手機  框底到底部選單（.m-tabs）頂的距離必須在 0～16px（框底不能被選單蓋住）、不能橫向捲動；直向捲動只列出不判（手機頁面本來就可以往下捲）
  另外：
    - 視窗變矮（最多 120px，且仍夠放最小高度＋框上方）再量一次（測「視窗大小改變」要重算），量完還原；再縮到比最小高度＋框上方還矮，框要維持最小高度、不橫向捲動，量完還原
    - 切去營運工具再切回公告專區再量（測「從背景保留狀態回到畫面」要重算）
    - 同樣用 .bulletin-frame 的營運工具內容框（data-role="store-frame"）：先在全新頁面量一次基準（沒進過公告專區），
      跑完公告專區之後同一個視窗再量一次，高度與 inline style 必須一模一樣（證明沒被影響）
  量測寫到 <輸出資料夾>/量測結果.txt，截圖同資料夾（<寬>x<高>_<分頁>.png）。有任何一項 FAIL 或有請求流出到真後端 → exit 1。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, login, start_server

from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots', 'bulletin_frame')
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 9331
ORIGIN = 'https://dzy-bulletin.github.io'
TICKET = 'c0ffee' + '0' * 58
USERS['admin']['user']['name'] = '示範管理員'

VIEWPORTS = [(1384, 900), (1280, 720), (390, 844), (320, 568)]
VIEWS = [('board', '公告'), ('hist', '歷史區'), ('manage', '公告管理'), ('new', '新增公告')]
DESKTOP_MAX_GAP = 24
MOBILE_MAX_GAP = 16

# 佈告欄假頁：載好就送 dzyb-sso-ready（同真頁面的握手），內容故意做得比框高，框內自己捲
FAKE_BULLETIN = """<!doctype html><meta charset="utf-8"><title>fake bulletin</title>
<style>body{margin:0;font-family:sans-serif;color:#555;background:#fafafa}.row{padding:18px 20px;border-bottom:1px solid #ddd}</style>
<body><div class="row">示範：佈告欄頁面（假資料）</div>%s
<script>
window.addEventListener('message', function(){});
parent.postMessage({type:'dzyb-sso-ready'}, '*');
</script>""" % ''.join('<div class="row">示範公告 %d</div>' % i for i in range(1, 40))

FAKE_STORE = """<!doctype html><meta charset="utf-8"><title>fake store</title>
<style>body{font-family:sans-serif;color:#555;padding:24px;background:#fafafa}</style>
<script>
var ITEMS = [{id:'home',label:'首頁',badge:0},{id:'purchase',label:'貨單辨識',badge:0},{id:'cashbook',label:'收支登記',badge:1}];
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


def fake_pages(route):
    path = route.request.url[len(ORIGIN):]
    body = FAKE_STORE if path.startswith('/dzy-store/') else FAKE_BULLETIN
    route.fulfill(status=200, content_type='text/html; charset=utf-8', body=body)


def open_page(pw, mock, base, width, height):
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    mock.install(page)
    page.route(ORIGIN + '/**', fake_pages)
    login(page, base, 'admin', '?ui=new')
    return browser, page


def goto(page, mid, view, frame_sel):
    page.goto(page.url.split('#')[0] + '#/%s/%s' % (mid, view))
    page.wait_for_selector(frame_sel, state='visible', timeout=15000)
    page.wait_for_timeout(700)   # 等 iframe 假頁載好、高度量完


def measure_bulletin(page):
    return page.evaluate("""() => {
      const fr = [...document.querySelectorAll('[data-role="bulletin-frame"]')].find(f => f.getClientRects().length);
      if (!fr) return null;
      const b = fr.getBoundingClientRect(), vh = window.innerHeight;
      const tabs = document.querySelector('.m-tabs');
      const tabsOn = !!tabs && getComputedStyle(tabs).display !== 'none' && tabs.getBoundingClientRect().height > 0;
      const de = document.documentElement;
      return { vh, vw: window.innerWidth, top: b.top, bottom: b.bottom, height: b.height,
               tabTop: tabsOn ? tabs.getBoundingClientRect().top : null,
               docH: Math.max(de.scrollHeight, document.body.scrollHeight), docW: de.scrollWidth,
               style: fr.getAttribute('style') || '' };
    }""")


def measure_store(page):
    return page.evaluate("""() => {
      const fr = [...document.querySelectorAll('[data-role="store-frame"]')].find(f => f.getClientRects().length);
      if (!fr) return null;
      return { height: fr.getBoundingClientRect().height, style: fr.getAttribute('style') || '', cls: fr.className };
    }""")


def main():
    httpd, base = start_server(PORT)
    mock = M(base)
    os.makedirs(OUT, exist_ok=True)
    lines, bad = [], [0]

    def log(ok, text):
        if not ok:
            bad[0] += 1
        lines.append('%s  %s' % ('OK  ' if ok else 'FAIL', text))
        print(lines[-1])

    def judge(label, m, mobile):
        """依桌機／手機標準判一組量測；回傳一行文字"""
        if m is None:
            log(False, '%s：找不到看得到的公告專區框' % label)
            return
        if mobile:
            if m['tabTop'] is None:
                log(False, '%s：手機寬度卻量不到底部選單' % label)
                return
            gap = m['tabTop'] - m['bottom']
            ok_gap = -0.5 <= gap <= MOBILE_MAX_GAP
            what = '框底到選單頂 %.1f（要 0～%d）' % (gap, MOBILE_MAX_GAP)
            ok_v = True
            vtxt = '直向捲動 %s（手機不判）' % ('有' if m['docH'] > m['vh'] + 1 else '無')
        else:
            gap = m['vh'] - m['bottom']
            ok_gap = -1 <= gap <= DESKTOP_MAX_GAP
            what = '框底到視窗底 %.1f（要 0～%d）' % (gap, DESKTOP_MAX_GAP)
            ok_v = m['docH'] <= m['vh'] + 1
            vtxt = '文件高 %d／視窗高 %d' % (m['docH'], m['vh'])
        ok_h = m['docW'] <= m['vw']
        log(ok_gap and ok_v and ok_h, '%s：%s；%s；橫向 %d/%d；高度 %.0f' % (label, what, vtxt, m['docW'], m['vw'], m['height']))

    with sync_playwright() as pw:
        for (w, h) in VIEWPORTS:
            mobile = w <= 860
            # 營運工具內容框的基準（還沒進過公告專區）
            browser, page = open_page(pw, mock, base, w, h)
            store0 = None
            try:
                goto(page, 'storeops', 'home', '[data-role="store-frame"]')
                store0 = measure_store(page)
            except Exception as e:
                log(False, '%dx%d 營運工具基準：進不去（%s）' % (w, h, str(e).splitlines()[0]))
            browser.close()

            browser, page = open_page(pw, mock, base, w, h)
            sel = '[data-role="bulletin-frame"]'
            for vid, name in VIEWS:
                label = '%dx%d %s' % (w, h, name)
                try:
                    goto(page, 'bulletin', vid, sel)
                except Exception as e:
                    log(False, '%s：進不去（%s）' % (label, str(e).splitlines()[0]))
                    continue
                judge(label, measure_bulletin(page), mobile)
                page.screenshot(path=os.path.join(OUT, '%dx%d_%s.png' % (w, h, vid)), full_page=False)

            # 視窗變矮 → 重算。縮多少：最多 120px，但要讓視窗仍夠放「框最小高度＋框上方」（1280×720 的框只比最小高度多 35px，
            # 硬縮 120px 會進入「視窗太矮、框維持最小高度、整頁捲動」的另一種情況，那種情況在下面單獨驗，不能用貼底標準判）
            try:
                goto(page, 'bulletin', 'manage', sel)
                m0 = measure_bulletin(page)
                min_h = 240 if mobile else 520
                shrink = int(min(120, m0['height'] - min_h)) if m0 else 0
                page.set_viewport_size({'width': w, 'height': h - shrink})
                page.wait_for_timeout(500)
                judge('%dx%d 公告管理（視窗變矮 %dpx 後）' % (w, h, shrink), measure_bulletin(page), mobile)
                page.screenshot(path=os.path.join(OUT, '%dx%d_manage_變矮.png' % (w, h)), full_page=False)
                page.set_viewport_size({'width': w, 'height': h})
                page.wait_for_timeout(500)
                judge('%dx%d 公告管理（視窗還原後）' % (w, h), measure_bulletin(page), mobile)
                # 視窗比「最小高度＋框上方」還矮（frame-size.js 檔頭寫的行為）：框維持最小高度（不縮到看不見）、不橫向捲動
                if m0:
                    vh_short = int(m0['top'] + min_h - 60)
                    page.set_viewport_size({'width': w, 'height': vh_short})
                    page.wait_for_timeout(500)
                    ms = measure_bulletin(page)
                    ok_s = bool(ms) and abs(ms['height'] - min_h) < 0.5 and ms['docW'] <= ms['vw']
                    log(ok_s, '%dx%d 公告管理（視窗矮到 %dpx，低於最小高度＋框上方）：框維持最小高度 %d（實量 %s）；橫向 %s' % (
                        w, h, vh_short, min_h, '量不到' if not ms else '%.0f' % ms['height'], '量不到' if not ms else '%d/%d' % (ms['docW'], ms['vw'])))
                    page.screenshot(path=os.path.join(OUT, '%dx%d_manage_太矮.png' % (w, h)), full_page=False)
                    page.set_viewport_size({'width': w, 'height': h})
                    page.wait_for_timeout(500)
                    judge('%dx%d 公告管理（太矮後還原）' % (w, h), measure_bulletin(page), mobile)
            except Exception as e:
                log(False, '%dx%d 視窗大小改變：%s' % (w, h, str(e).splitlines()[0]))

            # 切去營運工具、再切回公告專區（保留在背景 → 回到畫面）
            try:
                goto(page, 'storeops', 'home', '[data-role="store-frame"]')
                store1 = measure_store(page)
                if store0 is None or store1 is None:
                    log(False, '%dx%d 營運工具內容框：量不到（基準 %s／之後 %s）' % (w, h, store0, store1))
                else:
                    same = abs(store0['height'] - store1['height']) < 0.5 and store0['style'] == store1['style'] and store0['cls'] == store1['cls']
                    log(same, '%dx%d 營運工具內容框沒被影響：高度 %.0f→%.0f、style「%s」→「%s」' % (w, h, store0['height'], store1['height'], store0['style'], store1['style']))
                goto(page, 'bulletin', 'board', sel)
                judge('%dx%d 公告（從營運工具切回來後）' % (w, h), measure_bulletin(page), mobile)
                page.screenshot(path=os.path.join(OUT, '%dx%d_board_切回.png' % (w, h)), full_page=False)
            except Exception as e:
                log(False, '%dx%d 切去營運工具再切回：%s' % (w, h, str(e).splitlines()[0]))
            browser.close()

    log(not mock.leaked, '流出到真後端的請求：%s' % (mock.leaked or '無'))
    open(os.path.join(OUT, '量測結果.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('共 %d 項；FAIL %d 項' % (len(lines), bad[0]))
    sys.exit(1 if bad[0] else 0)


if __name__ == '__main__':
    main()
