#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""首頁「今天要處理的事」截圖＋橫向捲動量測（2026-12-15）。全程 mock、示範資料（人名一律「郭○○」「示範同仁」，沒有任何真實同仁）。

用法：python3 test/e2e/shots_home_today.py [輸出資料夾] [只拍的情境，例如 ij]   （預設 ~/公司流程/營運相關 每日建議報告/_首頁改版截圖/）
  寬度 1384／1024／390／320 × 字體大小三段（代號 1 標準／2 大／3 特大）；情境 a 一般、b 沒有任何待辦、c 一個功能讀不到、
  d 全部讀取中、e 只有提醒、f 篩選「已逾期」、g 手機「都處理好了」展開、h 舊外觀（?ui=old）、
  i 只有 badge 沒有 alerts() 的功能 badge 讀取失敗（暫時讀不到）、j 手機「都處理好了」展開含「提醒已關閉」（2026-12-16）。
  每張都量 document.documentElement.scrollWidth <= innerWidth，結果寫在輸出資料夾的 橫捲量測.txt，有一張超過就 exit 1。
做法：營運工具用真的模組本體（吃 mock 代轉的 ckAlerts，驗合併），其他功能換成示範的 alerts()／badge()（登記表 registry.js 的回應在瀏覽器端包一層）。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
from common import MockBackend, USERS, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8871
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/公司流程/營運相關 每日建議報告/_首頁改版截圖/')
WIDTHS = [1384, 1024, 390, 320]
FZS = [1, 2, 3]
FZ_NAME = {1: '標準', 2: '大', 3: '特大'}

USERS['admin']['user']['name'] = '郭○○'

# ---- 營運系統巡檢提醒（示範：同一家店昨天開班 5 區沒做完、今天開班 2 區、今天收尾 1 區、等檢查、異常兩條）----
HC = {'code': 'HC', 'name': '新竹光復'}


def ck(o):
    d = {'level': 'todo', 'day': '2026-12-15', 'when': 'today', 'abn': False}
    d.update(HC)
    d.update(o)
    return d


CK_ITEMS = [ck({'kind': 'missed', 'level': 'warn', 'shift': 'open', 'area': a, 'day': '2026-12-14', 'when': 'yesterday', 'text': '昨天開班：%s未完成' % a})
            for a in ['外場', '內場', '吧台', '廁所', '收銀']] + [
    ck({'kind': 'todo', 'shift': 'open', 'area': '外場', 'text': '開班巡檢：外場還有 3 項沒完成'}),
    ck({'kind': 'todo', 'shift': 'open', 'area': '內場', 'text': '開班巡檢：內場還有 1 項沒完成'}),
    ck({'kind': 'todo', 'shift': 'close', 'area': '外場', 'text': '收尾巡檢：外場還有 2 項沒完成'}),
    ck({'kind': 'check', 'shift': 'open', 'area': '吧台', 'text': '吧台開班已全部完成，等你檢查'}),
    ck({'kind': 'check', 'shift': 'open', 'area': '廁所', 'text': '廁所開班已全部完成，等你檢查'}),
    ck({'kind': 'todo', 'level': 'warn', 'abn': True, 'shift': 'open', 'area': '外場', 'text': '開班 外場有 2 項異常：油炸機漏油、冷凍庫結霜'}),
]

# ---- 其他功能的示範提醒（level／when／sub 都是模組 alerts() 本來就能給的欄位）----
A = lambda level, text, **kw: dict(level=level, text=text, **kw)
DEMO_A = {
    'audit-stock': [A('warn', '3 家店 12 月還沒盤點', sub='墨竹亭美村、文心、瑞光')],
    'attendance': [A('error', '本月還有 6 天沒核定工時', when='overdue'), A('error', '3 張加班、請假單等你審', when='today')],
    'staff': [A('error', '3 位同仁等你確認開通', when='today'), A('warn', '3 筆薪資主檔和打卡名冊對不上', sub='請會計核對'),
              A('warn', '3 筆打卡對照要總部處理'), A('info', '3 家門市還沒劃進區域')],
    'pnl': [A('warn', '新竹光復 12 月損益還缺 15 項')],
    'remit': [A('warn', '1 筆等你出帳')],
}
DEMO_FAIL_A = ['eval']
DEMO_INFO_ONLY = {'staff': [A('info', '3 家門市還沒劃進區域'), A('info', '2 位同仁還沒設定 LINE')],
                  'pnl': [A('info', '新竹光復 12 月損益還缺 15 項')]}

REGISTRY_WRAP = """
function __wrap(manifest) {
  const m0 = Object.assign({}, manifest), __orig = manifest.entry, __id = manifest.id;
  m0.entry = async () => {
    const D = window.__DEMO;
    if (D && D.hold) return new Promise(() => {});
    const m = await __orig();
    if (!D || __id === 'storeops') return m;
    if (D.fail.includes(__id)) return { default: Object.assign({}, m.default, { badge: async () => null, alerts: async () => { throw new Error('demo fail'); } }) };
    if (D.delay && D.delay[__id]) await new Promise((r) => setTimeout(r, D.delay[__id]));
    // 只有 badge、沒有 alerts() 的功能（badgeOnly：回數字；badgeFail：badge() 拋錯＝逾時一樣的讀不到）
    const noAlerts = (b) => { const o = Object.assign({}, m.default, { badge: b }); delete o.alerts; return { default: o }; };
    if (D.badgeFail && D.badgeFail.includes(__id)) return noAlerts(async () => { throw new Error('demo badge fail'); });
    if (D.badgeOnly && D.badgeOnly[__id] !== undefined) return noAlerts(async () => D.badgeOnly[__id]);
    const items = D.alerts[__id] || [];
    return { default: Object.assign({}, m.default, { badge: async () => (items.length || null), alerts: async () => items }) };
  };
  return m0;
}
"""


def run_page(pw, mock, base, width, fz, scenario, query='', demo=None, off=None, early=None, ck_status=200):
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={'width': width, 'height': 900})
    page = ctx.new_page()
    mock.install(page)
    alerts, fail, hold, ckitems = {}, [], False, CK_ITEMS
    if scenario in ('a', 'f', 'g', 'h'):
        alerts, fail = DEMO_A, DEMO_FAIL_A
    elif scenario == 'b':
        ckitems = []
    elif scenario == 'c':
        ckitems, fail = [], DEMO_FAIL_A
    elif scenario == 'd':
        hold = True
    elif scenario == 'e':
        ckitems, alerts = [], DEMO_INFO_ONLY
    if scenario in ('i', 'j'):
        alerts, fail = {k: v for k, v in DEMO_A.items() if k != 'remit'}, DEMO_FAIL_A
    demo = dict(demo or {})
    if scenario == 'i':
        demo['badgeFail'] = ['remit']          # 只有 badge、沒有 alerts() 的功能，badge 讀取失敗 → 暫時讀不到
    if scenario == 'j':
        off = ['pnl', 'remit']                 # 關掉提醒的兩個功能 → 手機「都處理好了」不算它們、展開後標「提醒已關閉」
    mock.prefs = {'e2e-token-admin': {'alerts_off': list(off or []), 'font_size': fz, 'updated_at': '2026-12-15T00:00:00Z'}}   # 字體大小存在帳號，後端回什麼就用什麼
    mock.ck_status = ck_status
    mock.ck_alerts = {'ok': True, 'data': {'items': ckitems, 'asOf': '2026-12-15T01:00:00Z'}}

    def patch(route):
        r = route.fetch()
        txt = r.text().replace('out.push(manifest);', 'out.push(__wrap(manifest));', 1) + REGISTRY_WRAP
        route.fulfill(response=r, body=txt, headers={**r.headers, 'content-type': 'application/javascript'})
    page.route('**/platform/registry.js', patch)
    page.add_init_script('window.__DEMO = %s; try { localStorage.setItem("dzy.fz", "%d"); localStorage.setItem("dzy.u.u-admin.fz", "%d"); } catch (e) {}'
                         % (json.dumps(dict({'alerts': alerts, 'fail': fail, 'hold': hold}, **demo), ensure_ascii=False), fz, fz))
    login(page, base, 'admin', query)
    if early:
        early(page)
    page.wait_for_selector('[data-role="view-content"]', state='attached')
    if scenario == 'd':
        page.wait_for_selector('[data-role="hn-home"], [data-role="module-card"]', state='attached')
        page.wait_for_timeout(600)
    else:
        page.wait_for_function("() => document.querySelectorAll('[data-role=module-card]').length > 0 && ![...document.querySelectorAll('[data-role=alert-list]')].some(l => l.textContent.includes('讀取中'))", timeout=20000)
        page.wait_for_timeout(500)
    # 圖示都載入再拍
    try:
        page.wait_for_function("() => [...document.querySelectorAll('img.module-icon')].every(i => i.complete && i.naturalWidth > 0)", timeout=8000)
    except Exception:
        pass
    if scenario == 'f':
        if page.locator('[data-hn-seg="overdue"]').count():   # 手機版 2026-12-23 起已經分好段，沒有篩選鈕
            page.click('[data-hn-seg="overdue"]')
        page.wait_for_timeout(200)
    if scenario in ('g', 'j'):
        page.click('[data-m-act="done-toggle"]')
        page.wait_for_timeout(200)
    if True:   # 「登入成功」提示會蓋住畫面，等它消失再拍
        try:
            page.wait_for_function("() => { const t = document.querySelector('.toast-stack'); return !t || !t.children.length; }", timeout=10000)
        except Exception:
            pass
    # 整頁截圖：headless Chrome 不會畫視窗以外還沒捲到的圖片（圖示會缺），先由上到下捲一遍；
    # 再把視窗高度撐到整頁高，左側欄（sticky、高度＝視窗）才不會在第一屏高度被截斷。真瀏覽器捲動時側欄一直黏在左邊，沒有斷掉。
    h = page.evaluate('document.documentElement.scrollHeight')
    for y in range(0, h + 800, 600):
        page.evaluate('window.scrollTo(0, %d)' % y)
        page.wait_for_timeout(60)
    page.set_viewport_size({'width': page.viewport_size['width'], 'height': max(900, h)})
    page.wait_for_timeout(300)
    try:
        page.wait_for_function("() => [...document.querySelectorAll('img')].every(i => i.complete && i.naturalWidth > 0)", timeout=8000)
    except Exception:
        pass
    page.add_style_tag(content='.m-tabs{position:static!important}.m-bar{position:static!important}')   # 整頁截圖時底部四格不要浮在畫面中間
    page.evaluate('window.scrollTo(0, 0)')
    return browser, page


def main():
    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    os.makedirs(OUT, exist_ok=True)
    lines, bad = [], 0
    jobs = []
    for fz in FZS:
        for w in WIDTHS:
            jobs.append(('a', w, fz))
    for sc in 'bcdefg':
        for w in (1384, 1024, 390, 320):
            if sc == 'g' and w > 390:
                continue
            for fz in ((1, 3) if sc in 'bcdefg' else (1,)):
                if sc == 'g' and w == 320 and fz == 1:
                    continue
                jobs.append((sc, w, fz))
    jobs.append(('i', 1384, 1))
    jobs.append(('i', 390, 1))
    jobs.append(('j', 390, 1))
    jobs.append(('h', 1384, 1))
    jobs.append(('h', 390, 1))
    if len(sys.argv) > 2:   # 第二個參數：只拍這些情境，例如 ij
        jobs = [j for j in jobs if j[0] in sys.argv[2]]
    with sync_playwright() as pw:
        for sc, w, fz in jobs:
            browser, page = run_page(pw, mock, base, w, fz, sc, '?ui=old' if sc == 'h' else '')
            ui = page.evaluate('document.documentElement.getAttribute("data-ui")')
            data_fz = page.evaluate('document.documentElement.getAttribute("data-fz")')
            sw, iw = page.evaluate('[document.documentElement.scrollWidth, window.innerWidth]')
            name = '%s_%d_字級%s.png' % ({'a': 'a一般', 'b': 'b沒有待辦', 'c': 'c一個讀不到', 'd': 'd全部讀取中', 'e': 'e只有提醒', 'f': 'f篩選已逾期',
                                          'g': 'g手機都處理好了展開', 'h': 'h舊外觀', 'i': 'i只有badge逾時', 'j': 'j手機都處理好了展開含提醒已關閉'}[sc], w, FZ_NAME[fz])
            page.screenshot(path=os.path.join(OUT, name), full_page=True)
            ok = sw <= iw
            bad += 0 if ok else 1
            lines.append('%s  scrollWidth=%d innerWidth=%d data-ui=%s data-fz=%s  %s' % ('OK  ' if ok else 'FAIL', sw, iw, ui, data_fz, name))
            print(lines[-1])
            browser.close()
    open(os.path.join(OUT, '橫捲量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('共 %d 張，超過橫捲 %d 張；洩漏請求：%s' % (len(lines), bad, mock.leaked))
    sys.exit(1 if bad or mock.leaked else 0)


if __name__ == '__main__':
    main()
