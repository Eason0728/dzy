#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉔：首頁少等（2026-11-10）。全程 mock 後端（platform/proxy 都是 Playwright 攔截），零真實資料。

① 開關關閉（預設）：首頁每個白名單讀取各發一筆（記基準請求數）、沒有 batchRead、localStorage 沒有 home_badges、sessionStorage 只記 dzy.homefast=0（eng.owner 另計）。
② ?homefast=1：同一輪的讀取併成 batchRead（記併後請求數）；卡片數字與提醒文字跟關閉時逐字相同；
   localStorage 的 home_badges 只有數字，提醒文字與姓名一個字都沒存；sessionStorage 只多一個 dzy.homefast（eng.owner 另計）。
③ 本機 8862 埠不帶參數也自動開。
④ 上次件數：重新整理後、最新結果回來之前，卡片先顯示上次件數（灰色 stale）；回來就換成最新、灰色拿掉、localStorage 更新。
⑤ 手機 375：功能磚也先顯示上次件數。
⑥ 整批失敗（模擬舊後端）：首頁照常完整顯示（逐筆退回）。
⑦ 登出清除；換帳號看不到別人的上次件數。
"""
import collections
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, USERS, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8863
PORT_LOCAL = 8862
HERE = os.path.dirname(os.path.abspath(__file__))

# 讓「最新結果」延遲回來，才看得到上次件數（me 不延遲，不然開機就卡住）
HOLD_JS = """
(() => {
  const f = window.fetch.bind(window);
  window.__hold = 0;
  window.fetch = (u, o) => {
    const b = (o && o.body) || '';
    const wait = window.__hold && !/"action":"me"/.test(b);
    return wait ? new Promise((r) => setTimeout(r, window.__hold)).then(() => f(u, o)) : f(u, o);
  };
})();
"""


def batch_actions():
    src = open(os.path.join(HERE, '..', '..', 'platform', 'dryrun.js'), encoding='utf-8').read()
    return re.findall(r"'([A-Za-z]+)'", re.search(r'BATCH_READ_ACTIONS = \[(.*?)\]', src, re.S).group(1))


def batch_max_items():
    src = open(os.path.join(HERE, '..', '..', 'platform', 'api.js'), encoding='utf-8').read()
    return int(re.search(r'const BATCH_MAX_ITEMS = (\d+);', src).group(1))


def batched_ok(batches, direct):
    """白名單讀取都有併：1～3 趟，每批不超過上限。唯一可以單獨送的是「前一批裝滿、只剩 1 筆」的那個零頭
    （platform/api.js 只剩一筆就不包 batchRead，趟數一樣；2026-12-26 起首頁有 13 種讀取＝6＋6＋1）。"""
    cap = batch_max_items()
    if not batches or len(batches) + len(direct) > 3 or any(len(b) > cap for b in batches):
        return False
    if not direct:
        return True
    return len(direct) == 1 and len(batches[-1]) == cap and not any(direct[0] in b for b in batches)


def home_snapshot(page):
    """各模組卡片的數字與提醒文字（用來比對開關前後一樣）"""
    page.wait_for_selector('[data-role="module-card"]')
    page.wait_for_function("() => ![...document.querySelectorAll('[data-role=alert-list]')].some(l => l.textContent.includes('讀取中'))", timeout=15000)
    return page.evaluate("""() => [...document.querySelectorAll('[data-role=module-card]')].map(c => ({
        id: c.getAttribute('data-module'),
        badge: c.querySelector('[data-role=badge]').textContent,
        rows: c.querySelector('[data-role=alert-list]').innerText
    }))""")


def storage_dump(page):
    return page.evaluate("""() => ({ local: Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])),
                                     session: Object.fromEntries(Object.keys(sessionStorage).map(k => [k, sessionStorage.getItem(k)])) })""")


ADMIN_ID = USERS['admin']['user']['id']


def without_eng_owner(session):
    """平台殼每次進 app 會記 eng.owner＝目前使用者（工程表單草稿換人就清，platform/auth.js purgeEngDrafts），
    不屬於首頁加速；只拿掉這一個鍵，其餘照樣整個比對，值另外驗。"""
    return {k: v for k, v in session.items() if k != 'eng.owner'}


def run_home(browser, base, query='', mut=None):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
    page = ctx.new_page()
    mock = MockBackend(base)
    if mut:
        mut(mock)
    mock.install(page)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    login(page, base, 'admin', query)
    snap = home_snapshot(page)
    page.wait_for_timeout(500)
    return ctx, page, mock, snap, errors


def set_last(page, module, n):
    page.evaluate("""([m, n]) => { const k = 'dzy.u.u-admin.home_badges'; const d = JSON.parse(localStorage.getItem(k));
        d.n[m] = n; d.at = Date.now(); localStorage.setItem(k, JSON.stringify(d)); }""", [module, n])


def main():
    allow = batch_actions()
    httpd, base = start_server(PORT)
    try:
        httpd2, base2 = start_server(PORT_LOCAL)
    except OSError as e:   # 8862 被別的 devserver 占用：不動它，③ 略過（規則本身由 test/batch-read-front.test.mjs 驗）
        print('8862 被占用，③ 略過：%s' % e)
        httpd2, base2 = None, None
    mock = None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ---------- ① 關閉（基準） ----------
            ctx, page, mock, snap_off, errs = run_home(browser, base, '?homefast=0')
            plat = [a for b, a in mock.calls if b == 'platform']
            reads_off = [a for a in plat if a in allow]
            proxy_off = list(getattr(mock, 'proxy_calls', []))
            check('batchRead' not in plat and getattr(mock, 'batch_calls', None) is None, '①關閉：沒有 batchRead')
            check(len(reads_off) >= 10, '①關閉：白名單讀取各自一筆（基準 %d 筆：%s）' % (len(reads_off), dict(collections.Counter(reads_off))))
            st = storage_dump(page)
            check(not any('home_badges' in k for k in st['local']), '①關閉：localStorage 沒有 home_badges')
            check(without_eng_owner(st['session']) == {'dzy.homefast': '0'}, '①關閉（?homefast=0）：sessionStorage 只記這個分頁關：%s' % st['session'])
            check(st['session'].get('eng.owner', ADMIN_ID) == ADMIN_ID, '①關閉：eng.owner 若有，只記登入者編號：%s' % st['session'].get('eng.owner'))
            check(errs == [], '①關閉：無 pageerror：%s' % errs)
            print('基準 platform 請求（含 login、ssoTicket）：%d；白名單讀取 %d；proxy %d；合計首頁後端請求 %d'
                  % (len(plat), len(reads_off), len(proxy_off), len(plat) - 1 + len(proxy_off)))
            print('基準 platform 逐項：%s' % dict(collections.Counter(plat)))
            print('基準 proxy 逐項：%s' % dict(collections.Counter(proxy_off)))
            ctx.close()

            # ---------- ② ?homefast=1 ----------
            ctx, page, mock, snap_on, errs = run_home(browser, base, '?homefast=1')
            plat = [a for b, a in mock.calls if b == 'platform']
            proxy_on = list(getattr(mock, 'proxy_calls', []))
            direct = [a for a in plat if a in allow]
            check(plat.count('batchRead') == len(getattr(mock, 'batch_calls', [])) and batched_ok(getattr(mock, 'batch_calls', []), direct), '②開啟：白名單讀取併成 %d 次 batchRead、單獨送的零頭 %s：%s' % (plat.count('batchRead'), direct, mock.batch_calls))
            inner = [a for batch in mock.batch_calls for a in batch]
            check(sorted(inner + direct) == sorted(set(reads_off)), '②開啟：批次＋零頭剛好是基準讀取去重後的集合，沒有重複、沒有漏（%d 筆 → %d 筆）' % (len(reads_off), len(inner) + len(direct)))
            check(proxy_on and collections.Counter(proxy_on) == collections.Counter(proxy_off), '②開啟：代轉 ns（audit、cashbook…）請求與基準相同、不併：%d 筆' % len(proxy_on))
            check(snap_on == snap_off, '②開啟：各卡片的數字與提醒文字跟關閉時逐字相同')
            print('併後 platform 請求（含 login、ssoTicket）：%d；batchRead %d 次（內含 %d 筆）；proxy %d；合計首頁後端請求 %d'
                  % (len(plat), plat.count('batchRead'), len(inner), len(proxy_on), len(plat) - 1 + len(proxy_on)))
            st = storage_dump(page)
            hb = {k: v for k, v in st['local'].items() if 'home_badges' in k}
            check(list(hb) == ['dzy.u.u-admin.home_badges'], '②開啟：key 格式 dzy.u.<user id>.home_badges：%s' % list(hb))
            d = json.loads(hb['dzy.u.u-admin.home_badges'])
            check(sorted(d) == ['at', 'n', 'v'] and d['v'] == 1 and all(isinstance(x, int) for x in d['n'].values()) and len(d['n']) >= 5, '②開啟：只存 v、at、n，n 裡全是整數（%d 個模組）' % len(d['n']))
            alert_lines = [ln.strip() for r in snap_on for ln in r['rows'].split('\n') if len(ln.strip()) >= 4]
            dumped = ' '.join(st['local'].values())
            hit = [ln for ln in alert_lines if ln in dumped]
            check(alert_lines and not hit, '②開啟：%d 行提醒文字，沒有任何一行出現在 localStorage：%s' % (len(alert_lines), hit))
            check(d['n'].get('audit-stock') == 5, '②開啟：盤點抽查件數 5 有記下來')
            check(without_eng_owner(st['session']) == {'dzy.homefast': '1'}, '②開啟：sessionStorage 只多 dzy.homefast=1：%s' % st['session'])
            check(st['session'].get('eng.owner', ADMIN_ID) == ADMIN_ID, '②開啟：eng.owner 若有，只記登入者編號：%s' % st['session'].get('eng.owner'))
            check(errs == [], '②開啟：無 pageerror：%s' % errs)

            # ---------- ④ 上次件數（重新整理，最新結果延遲 1.5 秒） ----------
            ctx.close()

            ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            m4 = MockBackend(base)
            m4.install(page)
            # __hold 用 localStorage 旗標帶過重新整理（HOLD_JS 載入時讀）
            page.add_init_script(HOLD_JS.replace('window.__hold = 0;', "window.__hold = Number(localStorage.getItem('e2e.hold') || 0);"))
            login(page, base, 'admin', '?homefast=1')
            home_snapshot(page)
            page.wait_for_timeout(300)
            set_last(page, 'audit-stock', 7)
            page.evaluate("() => localStorage.setItem('e2e.hold', '1500')")
            page.reload()
            page.wait_for_selector('.module-badge.stale', timeout=8000)
            b = page.locator('[data-role="badge"][data-module="audit-stock"]')
            check(b.inner_text().startswith('7') and 'stale' in (b.get_attribute('class') or '') and b.get_attribute('title'),
                  '④重新整理後先顯示上次件數 7（灰色 stale、有「更新中」提示）：%s／%s' % (b.inner_text(), b.get_attribute('class')))
            nav = page.locator('[data-nav="audit-stock"] .badge')
            check(nav.count() == 1 and 'stale' in (nav.get_attribute('class') or '') and nav.inner_text() == '7', '④側邊欄同一個模組也是灰色上次件數')
            os.makedirs(os.path.join(HERE, 'shots'), exist_ok=True)
            page.screenshot(path=os.path.join(HERE, 'shots', 'home-fast-stale-1280.png'))
            page.wait_for_function("() => document.querySelector('[data-role=badge][data-module=audit-stock]').textContent === '5'", timeout=15000)
            b = page.locator('[data-role="badge"][data-module="audit-stock"]')
            check('stale' not in (b.get_attribute('class') or '') and not b.get_attribute('title'), '④最新結果到了：數字換成 5、灰色拿掉')
            nav = page.locator('[data-nav="audit-stock"] .badge')
            check(nav.count() == 1 and nav.inner_text() == '5' and 'stale' not in (nav.get_attribute('class') or ''), '④側邊欄也換成最新 5：%s／%s' % (nav.count(), nav.evaluate_all('e => e.map(x => x.className + ":" + x.textContent)')))
            page.wait_for_function("() => document.querySelectorAll('.module-badge.stale').length === 0", timeout=15000)
            check(True, '④畫面上不剩任何灰色上次件數')
            page.wait_for_timeout(300)
            d = json.loads(storage_dump(page)['local']['dzy.u.u-admin.home_badges'])
            check(d['n'].get('audit-stock') == 5, '④localStorage 也更新成最新 5')

            # ---------- ⑤ 手機 375：功能磚 ----------
            home_snapshot(page)
            page.evaluate("() => localStorage.setItem('e2e.hold', '0')")
            page.set_viewport_size({'width': 375, 'height': 812})
            page.reload()
            page.wait_for_selector('[data-role="m-tabs"]')
            page.wait_for_timeout(2500)   # 這一輪（手機版）的結果全部回來、寫完 localStorage，下面種的 9 才不會被落後的結果蓋掉
            set_last(page, 'audit-stock', 9)
            page.evaluate("() => localStorage.setItem('e2e.hold', '2500')")
            page.reload()
            page.wait_for_selector('[data-role="m-tabs"]')
            page.click('[data-m-tab="apps"]')
            page.wait_for_selector('[data-kind="apps"] [data-role="m-tile"][data-module="audit-stock"]')
            tile = page.locator('[data-kind="apps"] [data-role="m-tile"][data-module="audit-stock"] .badge')
            check(tile.count() == 1 and tile.inner_text() == '9' and 'stale' in (tile.get_attribute('class') or ''),
                  '⑤手機功能磚先顯示上次件數 9（灰色）：%s' % tile.evaluate_all('e => e.map(x => x.className + ":" + x.textContent)'))
            page.screenshot(path=os.path.join(HERE, 'shots', 'home-fast-stale-375.png'))
            page.wait_for_function("() => { const t = document.querySelector('[data-kind=apps] [data-role=m-tile][data-module=audit-stock] .badge'); return t && t.textContent === '5' && !t.className.includes('stale'); }", timeout=25000)
            check(True, '⑤最新結果到了：磚上的數字換成 5、灰色拿掉')
            check(page.evaluate('() => document.documentElement.scrollWidth <= 375'), '⑤375 寬無橫向捲動')

            # ---------- ⑦ 登出清除 ----------
            page.evaluate("() => localStorage.removeItem('e2e.hold')")
            page.set_viewport_size({'width': 1280, 'height': 800})
            page.evaluate("() => { location.hash = '#/home'; }")
            page.reload()
            home_snapshot(page)
            page.click('[data-nav="__logout__"]')
            page.wait_for_selector('#login-username', timeout=10000)
            st = storage_dump(page)
            check(not any('home_badges' in k for k in st['local']), '⑦登出後 localStorage 的 home_badges 清掉了：%s' % list(st['local']))
            ctx.close()

            # ---------- ⑦ 換帳號看不到別人的 ----------
            ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            mock2 = MockBackend(base)
            mock2.install(page)
            page.add_init_script(HOLD_JS)
            page.goto(base + '/index.html?homefast=1')
            page.evaluate("() => localStorage.setItem('dzy.u.u-admin.home_badges', JSON.stringify({v:1, at: Date.now(), n: {'audit-stock': 77, dorm: 66}}))")
            page.evaluate('() => { window.__hold = 1500; }')
            page.fill('#login-username', 'mgr')
            page.fill('#login-password', USERS['mgr']['password'])
            page.click('[data-role="submit"]')
            page.wait_for_selector('[data-role="module-card"]', timeout=10000)
            page.wait_for_timeout(300)
            check(page.locator('.module-badge.stale').count() == 0 and page.locator('.badge.stale').count() == 0, '⑦換成另一個帳號（部門主管）：看不到前一個帳號的上次件數')
            txt = page.locator('[data-role="view-content"]').inner_text()
            check('77' not in txt and '66' not in txt, '⑦頁面上沒有別人的數字')
            page.wait_for_function("() => !!localStorage.getItem('dzy.u.u-mgr.home_badges')", timeout=15000)
            st = storage_dump(page)
            check(json.loads(st['local']['dzy.u.u-admin.home_badges'])['n']['audit-stock'] == 77, '⑦新帳號自己一份、前一個帳號那份沒被動到')
            ctx.close()

            # ---------- ③ 本機 8862：不帶參數也開 ----------
            if base2:
                ctx, page, mock, snap3, errs = run_home(browser, base2)
                plat = [a for b, a in mock.calls if b == 'platform']
                direct = [a for a in plat if a in allow]
                check(plat.count('batchRead') == len(getattr(mock, 'batch_calls', [])) and batched_ok(getattr(mock, 'batch_calls', []), direct), '③本機 8862 不帶參數自動開：%d 次 batchRead、零頭 %s' % (plat.count('batchRead'), direct))
                ctx.close()

            # ---------- ⑥ 整批失敗退回逐筆 ----------
            def failing(m):
                m.batch_fail = True
            ctx, page, mock, snap6, errs = run_home(browser, base, '?homefast=1', mut=failing)
            plat = [a for b, a in mock.calls if b == 'platform']
            check(snap6 == snap_off, '⑥批次失敗（舊後端）：首頁照常顯示，內容與基準逐字相同')
            check(len([a for a in plat if a in allow]) >= 10, '⑥批次失敗：退回逐筆（%d 筆單送）' % len([a for a in plat if a in allow]))
            ctx.close()

            # ---------- ⑧ 模組正常回 null（沒有待辦，或模組自己吃掉錯誤）：舊數字拿掉；模組載不進來：舊數字保留、標「未更新」 ----------
            ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            m8 = MockBackend(base)
            m8.install(page)
            page.add_init_script(HOLD_JS.replace('window.__hold = 0;', "window.__hold = Number(localStorage.getItem('e2e.hold') || 0);"))
            login(page, base, 'admin', '?homefast=1')
            home_snapshot(page)
            page.wait_for_timeout(2000)
            set_last(page, 'audit-stock', 7)
            set_last(page, 'dorm', 4)
            before = json.loads(storage_dump(page)['local']['dzy.u.u-admin.home_badges'])['n']

            def audit_down(route):
                if '"ns":"audit"' in (route.request.post_data or ''):
                    route.fulfill(status=502, content_type='application/json', body='{"ok":false,"error":"UPSTREAM_DOWN"}')
                else:
                    route.fallback()
            page.route(m8.urls['proxy'], audit_down)
            page.route('**/modules/dorm/index.js', lambda r: r.abort())
            page.evaluate("() => localStorage.setItem('e2e.hold', '800')")
            page.reload()
            page.wait_for_selector('.module-badge.stale', timeout=8000)
            page.wait_for_function("() => document.querySelectorAll('.module-badge.stale.off').length >= 1", timeout=15000)
            a = page.locator('[data-role="badge"][data-module="audit-stock"]')
            page.wait_for_function("() => { const e = document.querySelector('[data-role=badge][data-module=audit-stock]'); return e && e.textContent === ''; }", timeout=15000)
            check(a.inner_text() == '' and 'stale' not in (a.get_attribute('class') or ''), '⑧模組回 null：舊件數 7 拿掉、不留「未更新」：%r／%s' % (a.inner_text(), a.get_attribute('class')))
            dm = page.locator('[data-role="badge"][data-module="dorm"]')
            check(dm.inner_text().startswith('4') and 'off' in (dm.get_attribute('class') or ''), '⑧模組本體載不進來：上次件數 4 保留、「更新中」收尾成「未更新」：%s' % dm.get_attribute('class'))
            page.wait_for_timeout(1500)
            after = json.loads(storage_dump(page)['local']['dzy.u.u-admin.home_badges'])['n']
            check('audit-stock' not in after and after.get('dorm') == 4, '⑧localStorage：回 null 的 audit-stock 移除、載不進來的 dorm 仍是 4：%s' % after)
            check(all(after.get(k) == v for k, v in before.items() if k not in ('audit-stock', 'audit-ops', 'dorm')), '⑧其他模組的上次件數原封不動（audit-ops 同樣靠掛掉的稽核代轉）：%s → %s' % (before, after))
            ctx.close()

            # ---------- ⑧b 考勤待辦讀不到（2026-11-10 挑錯問題 5，需求「讀不到不可當成 0」）：提醒列「暫時讀不到」，
            #            卡片數字留著上次件數並標「未更新」，瀏覽器記的上次件數不被刪；讀得到、真的沒有待辦時才把數字拿掉 ----------
            ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            m8b = MockBackend(base)
            m8b.att_alerts = {'ok': True, 'data': {'items': [{'kind': 'approve', 'count': 3}, {'kind': 'request', 'count': 2}], 'partial': False, 'pending': False}}
            m8b.install(page)
            login(page, base, 'admin', '?homefast=1')
            home_snapshot(page)
            page.wait_for_function("() => (JSON.parse(localStorage.getItem('dzy.u.u-admin.home_badges') || '{}').n || {}).attendance === 5", timeout=15000)
            m8b.att_alerts_fail = True
            page.reload()
            home_snapshot(page)
            page.wait_for_timeout(6500)   # 等過首頁各模組 5 秒的逾時
            ab = page.locator('[data-role="badge"][data-module="attendance"]')
            rows8 = page.locator('[data-role="alert-list"][data-module="attendance"]').inner_text()
            check(ab.inner_text().startswith('5') and 'off' in (ab.get_attribute('class') or ''), '⑧b考勤讀不到：卡片數字留著上次的 5、標「未更新」：%r／%s' % (ab.inner_text(), ab.get_attribute('class')))
            check('暫時讀不到' in rows8, '⑧b考勤讀不到：提醒列顯示「暫時讀不到」：%r' % rows8)
            after_b = json.loads(storage_dump(page)['local']['dzy.u.u-admin.home_badges'])['n']
            check(after_b.get('attendance') == 5, '⑧b考勤讀不到：瀏覽器記的上次件數 5 沒被刪：%s' % after_b)
            m8b.att_alerts_fail = False
            m8b.att_alerts = {'ok': True, 'data': {'items': [], 'partial': False, 'pending': False}}
            page.reload()
            home_snapshot(page)
            page.wait_for_timeout(1500)
            ab = page.locator('[data-role="badge"][data-module="attendance"]')
            check(ab.inner_text() == '' and 'stale' not in (ab.get_attribute('class') or ''), '⑧b讀得到、真的沒有待辦：數字拿掉、不留「未更新」：%r／%s' % (ab.inner_text(), ab.get_attribute('class')))
            ctx.close()

            # ---------- ⑨ 手機首頁卡片、「功能」頁常用磚第一次畫就有上次件數 ----------
            ctx = browser.new_context(viewport={'width': 375, 'height': 812})
            page = ctx.new_page()
            m9 = MockBackend(base)
            m9.install(page)
            page.add_init_script(HOLD_JS.replace('window.__hold = 0;', "window.__hold = Number(localStorage.getItem('e2e.hold') || 0);"))
            login(page, base, 'admin', '?homefast=1')
            page.wait_for_selector('[data-role="m-tabs"]')
            page.wait_for_timeout(2500)
            set_last(page, 'audit-stock', 6)
            page.evaluate("() => localStorage.setItem('e2e.hold', '2500')")
            page.reload()
            page.wait_for_selector('[data-role="m-tabs"]')
            c9 = page.locator('[data-role="hn-home"] [data-role="badge"][data-module="audit-stock"]')
            c9.wait_for(state='attached', timeout=1500)
            check('stale' in (c9.get_attribute('class') or '') and c9.text_content() == '6', '⑨手機首頁卡片第一次畫出就有上次件數 6：%r／%s' % (c9.text_content(), c9.get_attribute('class')))
            page.click('[data-m-tab="apps"]')
            t9 = page.locator('[data-role="m-grid"][data-kind="fav"] [data-role="m-tile"][data-module="audit-stock"] .badge.stale')
            t9.wait_for(timeout=1500)
            check(t9.inner_text() == '6', '⑨「功能」頁「常用」磚第一次畫出就有上次件數 6（不等後續重畫）')
            ctx.close()

            # ---------- ⑩ 開關關閉：登出仍移除本人的上次件數（其餘不讀不寫） ----------
            ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            m10 = MockBackend(base)
            m10.install(page)
            login(page, base, 'admin', '?homefast=0')
            home_snapshot(page)
            page.evaluate("() => localStorage.setItem('dzy.u.u-admin.home_badges', JSON.stringify({v:1, at: Date.now(), n: {'audit-stock': 3}}))")
            page.evaluate("() => localStorage.setItem('dzy.u.u-other.home_badges', '{}')")
            page.click('[data-nav="__logout__"]')
            page.wait_for_selector('#login-username', timeout=10000)
            st = storage_dump(page)
            check('dzy.u.u-admin.home_badges' not in st['local'] and 'dzy.u.u-other.home_badges' in st['local'], '⑩開關關閉：登出移除本人的 home_badges，別人的不動')
            ctx.close()

            browser.close()
        check(mock is None or mock.leaked == [], '真實網路零流出：%s' % (mock.leaked if mock else None))
    finally:
        httpd.shutdown()
        if httpd2:
            httpd2.shutdown()
    finish()


if __name__ == '__main__':
    main()
