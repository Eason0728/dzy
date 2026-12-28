#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉟：手機版「功能」頁最上面的「常用」（2026-12-28）。全部假名、全程 mock 後端。

① 375 寬首頁沒有「常用」；「功能」頁第一段是「常用」、有「編輯」，內容照 recentModules() 的規則
   （沒排過＝最近開過＋權限清單前面的補滿 6 個；排過＝localStorage m_fav 的順序），件數跟下面分組的磚一樣。
② 點常用第一個進得去那個功能；返回功能頁時常用是最新的。
③ 搜尋時常用收掉，清掉搜尋字再出現。
④ 在「功能」頁按「編輯」換順序：這一段立刻更新、重新整理後還在；全部取消後剩一列「設定常用」，按了能重新勾。
   勾的功能都沒權限也一樣只有「設定常用」，沒權限的功能不會出現在常用。
⑤ 1280 寬首頁與「功能」頁都沒有這一段。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, SHOTS, USERS, check, finish, login, registry_modules, start_server

from playwright.sync_api import sync_playwright

PORT = 8853
FAV = '[data-role="m-grid"][data-kind="fav"]'
ALL = '[data-role="m-grid"][data-kind="apps"]'
EDIT = FAV + ' [data-m-act="fav-edit"]'
LIST = '[data-role="fav-list"]'


def ids(pg, box):
    return pg.locator(box + ' [data-role="m-tile"]').evaluate_all('els => els.map(e => e.dataset.module)')


def first_section(pg):
    """功能頁上看得到的第一個分段標題"""
    return pg.evaluate("() => { const h = [...document.querySelectorAll('.m-page .m-grp')].find(n => n.getClientRects().length); return h ? h.textContent : ''; }")


def goto_apps(pg):
    pg.click('[data-m-tab="apps"]')
    pg.wait_for_selector(ALL + ' [data-role="m-tile"]')


def goto_home(pg):
    pg.click('[data-m-tab="home"]')
    pg.wait_for_selector('[data-role="hn-home"]')


def home_has_no_fav(pg):
    """首頁沒有常用：沒有功能磚、沒有那一段的標題與「編輯」鈕"""
    return pg.evaluate("""() => { const h = document.querySelector('[data-role="hn-home"]');
      return !!h && !h.querySelector('[data-role="m-grid"], [data-role="m-tile"], [data-m-act="fav-edit"], .hn2-fav')
        && ![...h.querySelectorAll('h2, h3')].some(n => n.textContent.trim() === '常用'); }""")


def auto_expected(pg, user):
    """沒排過時 recentModules() 應該回什麼：最近開過的（localStorage m_recent）＋權限清單（registry 順序）前面的補滿 6 個"""
    allowed = set(ids(pg, ALL))
    order = [m for m, _ in registry_modules() if m in allowed]
    raw = pg.evaluate('k => localStorage.getItem(k)', 'dzy.u.%s.m_recent' % USERS[user]['user']['id'])
    out = [m for m in json.loads(raw or '[]') if m in allowed]
    out += [m for m in order if m not in out]
    return out[:6]


def set_fav(pg, user, value):
    key = 'dzy.u.%s.m_fav' % USERS[user]['user']['id']
    pg.evaluate('([k, v]) => localStorage.setItem(k, v)', [key, json.dumps(value)])


def main():
    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    mock.att_alerts = {'ok': True, 'data': {'items': [{'kind': 'approve', 'count': 3}, {'kind': 'request', 'count': 2}], 'partial': False, 'pending': False}}
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            pg = browser.new_context(viewport={'width': 375, 'height': 812}).new_page()
            mock.install(pg)
            pg.on('pageerror', lambda e: errors.append(str(e)))
            login(pg, base, 'admin')
            pg.wait_for_selector('[data-role="m-tabs"]')
            pg.wait_for_selector('[data-role="hn-home"]')
            pg.wait_for_timeout(1500)
            check(home_has_no_fav(pg), '①首頁沒有「常用」（含標題與「編輯」）')

            # ① 自動（沒排過）
            goto_apps(pg)
            check(first_section(pg).startswith('常用'), '①功能頁第一段是「常用」：%r' % first_section(pg))
            want = auto_expected(pg, 'admin')
            check(len(want) == 6 and ids(pg, FAV) == want, '①沒排過：照 recentModules() 的規則 %s／%s' % (ids(pg, FAV), want))
            check(pg.locator(EDIT).count() == 1 and pg.locator(EDIT).is_visible() and pg.inner_text(EDIT) == '編輯', '①「常用」標題旁有「編輯」')
            h = pg.locator(EDIT).bounding_box()['height']
            check(h >= 44, '①「編輯」按得到（高 %s）' % h)
            check(pg.evaluate('([a, b]) => !!(document.querySelector(a).compareDocumentPosition(document.querySelector(b)) & Node.DOCUMENT_POSITION_FOLLOWING)', [FAV, ALL]), '①常用排在完整清單上面')
            check(pg.evaluate('document.documentElement.scrollWidth') <= 375, '①375 寬無橫向捲動')

            # ① 自己排過：順序照排的；件數跟下面的磚一樣
            mine = ['approvals', 'attendance', 'bulletin']
            set_fav(pg, 'admin', mine)
            goto_home(pg)
            check(home_has_no_fav(pg), '①排過常用，首頁一樣沒有')
            goto_apps(pg)
            check(ids(pg, FAV) == mine, '①功能頁常用照 localStorage m_fav 的順序：%s' % ids(pg, FAV))
            badge = FAV + ' .m-tile[data-module="attendance"] .badge'
            pg.wait_for_selector(badge, timeout=10000)
            n_fav = pg.inner_text(badge)
            n_all = pg.inner_text(ALL + ' .m-tile[data-module="attendance"] .badge')
            check(n_fav == n_all and int(n_fav) > 0, '①件數晚回來也會補上、兩處一樣：%s／%s' % (n_fav, n_all))
            pg.screenshot(path=os.path.join(SHOTS, 'm-apps-fav-375.png'))

            # ③ 搜尋
            pg.fill('#m-apps-q', '考勤')
            check(not pg.locator(FAV).is_visible() and pg.locator(FAV + ' .m-tile').count() == 0, '③搜尋時常用收掉')
            check('attendance' in ids(pg, ALL), '③搜尋結果照常')
            pg.fill('#m-apps-q', '')
            check(pg.locator(FAV).is_visible() and ids(pg, FAV) == mine, '③清掉搜尋字常用回來')

            # ② 點第一個進得去
            pg.click(FAV + ' [data-role="m-tile"] >> nth=0')
            pg.wait_for_function("() => location.hash.startsWith('#/approvals')", timeout=10000)
            check(True, '②點常用第一個進到該功能：%s' % pg.evaluate('location.hash'))

            # ② 自動模式：用過別的功能後回功能頁，常用第一個就是它
            pg.evaluate('k => localStorage.removeItem(k)', 'dzy.u.%s.m_fav' % USERS['admin']['user']['id'])
            goto_apps(pg)
            target = [m for m in ids(pg, ALL) if m not in ids(pg, FAV)][0]
            pg.click(ALL + ' [data-role="m-tile"][data-module="%s"]' % target)
            pg.wait_for_function("t => location.hash.startsWith('#/' + t)", arg=target, timeout=10000)
            goto_apps(pg)
            check(ids(pg, FAV)[0] == target, '②回功能頁常用是最新的（%s 排第一）：%s' % (target, ids(pg, FAV)))

            # ④ 按「編輯」換順序
            set_fav(pg, 'admin', mine)
            goto_home(pg)
            goto_apps(pg)
            pg.click(EDIT)
            pg.wait_for_selector(LIST)
            pg.click('[data-fav-up="bulletin"]')
            pg.click('[data-fav-up="bulletin"]')
            pg.click('.dialog .btn:has-text("完成")')
            pg.wait_for_selector('.dialog-overlay', state='detached')
            swapped = ['bulletin', 'approvals', 'attendance']
            check(ids(pg, FAV) == swapped and pg.evaluate('location.hash') == '#/apps', '④編輯換順序，「功能」頁常用立刻更新：%s' % ids(pg, FAV))
            pg.reload()
            pg.wait_for_selector(FAV + ' .m-tile')
            check(ids(pg, FAV) == swapped, '④重新整理後順序還在：%s' % ids(pg, FAV))

            # ④ 全部取消 → 剩「設定常用」→ 能重新勾
            pg.click(EDIT)
            pg.wait_for_selector(LIST)
            while pg.locator(LIST + ' input[data-fav]:checked').count():   # 每勾一下清單會重畫，逐一取最新的
                pg.locator(LIST + ' input[data-fav]:checked').first.click()
            pg.click('.dialog .btn:has-text("完成")')
            pg.wait_for_selector('.dialog-overlay', state='detached')
            setup = FAV + ' button[data-m-act="fav-edit"]'
            check(ids(pg, FAV) == [] and pg.locator(setup).is_visible() and pg.inner_text(setup) == '設定常用', '④全部取消：常用段只剩一列「設定常用」')
            h = pg.locator(setup).bounding_box()['height']
            check(h >= 44, '④「設定常用」按得到（高 %s）' % h)
            pg.reload()
            pg.wait_for_selector(setup)
            check(ids(pg, FAV) == [] and first_section(pg) != '常用' and first_section(pg) != '', '④重新整理後還是「設定常用」，下面是原本的分類：%r' % first_section(pg))
            goto_home(pg)
            check(home_has_no_fav(pg), '④首頁一樣沒有常用')
            goto_apps(pg)
            pg.fill('#m-apps-q', '考勤')
            check(not pg.locator(FAV).is_visible(), '④搜尋時「設定常用」也收掉')
            pg.fill('#m-apps-q', '')
            pg.click(setup)
            pg.wait_for_selector(LIST)
            pg.check(LIST + ' input[data-fav="bulletin"]')
            pg.click('.dialog .btn:has-text("完成")')
            pg.wait_for_selector('.dialog-overlay', state='detached')
            check(ids(pg, FAV) == ['bulletin'] and pg.locator(EDIT).count() == 1, '④從「設定常用」重新勾：%s' % ids(pg, FAV))

            # ⑤ 電腦版
            dk = browser.new_context(viewport={'width': 1280, 'height': 800}).new_page()
            mock.install(dk)
            dk.on('pageerror', lambda e: errors.append(str(e)))
            login(dk, base, 'admin')
            dk.wait_for_selector('[data-role="module-card"]')
            dk.evaluate("location.hash = '#/apps'")
            dk.wait_for_selector(ALL + ' [data-role="m-tile"]')
            check(dk.locator(FAV).count() == 0 and dk.locator('.m-page .m-grp:has-text("常用")').count() == 0 and dk.locator('[data-m-act="fav-edit"]').count() == 0, '⑤1280 寬「功能」頁沒有「常用」段落')
            dk.evaluate("location.hash = '#/home'")
            dk.wait_for_selector('[data-role="hn-home"], [data-role="module-card"]')
            check(dk.locator('[data-role="m-tile"]').count() == 0 and dk.locator('[data-m-act="fav-edit"]').count() == 0, '⑤1280 寬首頁沒有「常用」')
            dk.context.close()

            # ④ 權限：一般同仁
            USERS['e2e-staff'] = {'password': 'e2e-staff-pw', 'user': {'id': 'u-staff', 'name': '測試同仁', 'role': 'staff', 'node': ''}, 'perms': ['platform.self', 'platform.storeops']}
            st = browser.new_context(viewport={'width': 375, 'height': 812}).new_page()
            mock.install(st)
            st.on('pageerror', lambda e: errors.append(str(e)))
            login(st, base, 'e2e-staff')
            st.wait_for_selector('[data-role="m-tabs"]')
            goto_apps(st)
            check(ids(st, FAV) and set(ids(st, FAV)) <= set(ids(st, ALL)), '④常用只有他看得到的功能：%s' % ids(st, FAV))
            set_fav(st, 'e2e-staff', ['users', 'attendance'])
            goto_home(st)
            goto_apps(st)
            check(ids(st, FAV) == [] and st.locator(FAV + ' button[data-m-act="fav-edit"]').is_visible(), '④勾的功能都沒權限：只剩「設定常用」、不露出沒權限的功能')
            set_fav(st, 'e2e-staff', ['users', 'bulletin'])
            goto_home(st)
            goto_apps(st)
            check(ids(st, FAV) == ['bulletin'], '④沒權限的略過、有權限的留著：%s' % ids(st, FAV))
            browser.close()
        check(not errors, '頁面無 JS 錯誤：%s' % errors[:3])
        check(mock.leaked == [], '真實網路零流出：%s' % mock.leaked)
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
