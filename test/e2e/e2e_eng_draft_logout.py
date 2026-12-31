#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程表單草稿（sessionStorage 的 eng.draft:／eng.meta:）在真瀏覽器裡的登出行為。
後端是 eng_ext_backend.mjs（真的 Eng*.gs），全部假資料、只連 127.0.0.1。登入、填表、登出都走真畫面。
甲＝管理者（perms *，含 platform.eng-edit；首頁會打代轉，才能造出「登入失效被踢」）、乙＝工程部同仁 eng1（platform.eng-edit）。
涵蓋：① 打字不存檔 → 草稿進 sessionStorage；② 按登出 → 草稿與編號都清掉；
③ 代轉回 401 被踢 → 草稿先留著、同一個甲重登接著打；④ 被踢之後改用乙登入 → 草稿清掉、同一張表單是空的。
怎麼跑：python3 test/e2e/e2e_eng_draft_logout.py（埠 8878、後端 8879）
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import check, finish  # noqa: E402
import eng_harness as H  # noqa: E402
from e2e_eng_repair import ExtEnv  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

FORM = 'eng-fees/fees?form=fe-new'
TEXT = '示範招牌草稿'
LOGOUT = '[data-role="nav-desktop"] [data-nav="__logout__"]'
KEYS = "Object.keys(sessionStorage).filter(k => k.indexOf(%r) === 0)"


def keys(page, prefix):
    return page.evaluate(KEYS % prefix)


def wait_login_after_reload(page, loads, want):
    """登出／被踢之後平台會整頁重載：等重載次數到了、而且停在登入頁，才能讀 sessionStorage"""
    for _ in range(150):
        if len(loads) >= want:
            break
        page.wait_for_timeout(100)
    page.wait_for_selector('#login-username', timeout=15000)
    return len(loads) >= want


def type_draft(env, page):
    """打開新增費用、打字不存檔。先打一次再清空（跟剛畫好時一樣＝不留草稿，但會留下 eng.meta:），再打一次"""
    H.open_view(env, page, FORM)
    title = page.locator('[name="title"]')
    title.fill('x')
    title.fill('')
    title.fill(TEXT)
    page.wait_for_function("(%s).length > 0" % (KEYS % 'eng.draft:'), timeout=5000)


def kicked_out(env, page, loads):
    """模擬登入失效（同 adv_fix_logout_expired.py）：代轉一律 401，回首頁重整，首頁待辦打代轉 → 被踢回登入頁"""
    proxy = env.urls['proxy']
    hits = []

    def deny(route):
        hits.append(1)
        route.fulfill(status=401, headers=H.CORS, body=json.dumps({'ok': False, 'error': '登入已失效', 'code': 'BAD_TOKEN'}))

    page.goto(env.base + '/index.html#/home')
    page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
    page.route(proxy, deny)
    n = len(loads)
    page.reload()
    reloaded = wait_login_after_reload(page, loads, n + 2)   # 一次是這裡的 reload、一次是平台被踢後的整頁重載
    page.unroute(proxy)
    check(reloaded and len(hits) > 0 and page.evaluate("!localStorage.getItem('dzy.token')"),
          '被踢登出：代轉回了 401（%d 次）、token 已清、回到登入頁' % len(hits))


def main():
    env = ExtEnv(port=int(os.environ.get('ENG_E2E_PORT', '8878')), backend_port=int(os.environ.get('EXT_PORT', '8879'))).start()
    try:
        env.set_today('2027-01-12')
        t = env.token('admin')
        r = env.api('engExtSetup', {'feature': 'fee'}, t)
        assert r.get('ok'), r
        r = env.raw('/__ext/state', {'features': {'fee': {'live': True}}})   # 開放給工程部同仁，乙才打得開表單
        assert r.get('feeGolive', {}).get('ok'), r
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 1280, 800)
            loads = []
            page.on('load', lambda _: loads.append(1))

            print('== ① 甲打字不存檔 ==')
            H.login(env, page, 'admin')
            type_draft(env, page)
            d, m = keys(page, 'eng.draft:'), keys(page, 'eng.meta:')
            check(len(d) == 1 and len(m) == 1, '① 甲填表不存檔：sessionStorage 有草稿與編號 %s %s' % (d, m))
            check(TEXT in page.evaluate('sessionStorage.getItem(%r)' % (d[0] if d else '')), '① 草稿內容就是剛打的字')

            print('== ② 按畫面上的登出 ==')
            n = len(loads)
            page.click(LOGOUT)
            check(wait_login_after_reload(page, loads, n + 1), '② 按登出後回到登入頁（整頁重載過）')
            d, m = keys(page, 'eng.draft:'), keys(page, 'eng.meta:')
            check(len(d) == 0, '② 按登出後 eng.draft: 鍵數＝0：%s' % d)
            check(len(m) == 0, '② 按登出後 eng.meta: 鍵數＝0：%s' % m)

            print('== ③ 被踢登出 → 同一個甲重登 ==')
            H.login(env, page, 'admin')
            type_draft(env, page)
            before = sorted(keys(page, 'eng.draft:'))
            check(len(before) == 1, '③ 前置：甲又打了一份草稿 %s' % before)
            kicked_out(env, page, loads)
            check(sorted(keys(page, 'eng.draft:')) == before, '③ 被踢後停在登入頁：草稿先留著')
            H.login(env, page, 'admin')
            check(sorted(keys(page, 'eng.draft:')) == before, '③ 同一個甲重登：草稿鍵還在 %s' % keys(page, 'eng.draft:'))
            H.open_view(env, page, FORM)
            v = page.locator('[name="title"]').input_value()
            check(v == TEXT, '③ 甲打開同一張表單：剛打的字接得上（%r）' % v)

            print('== ④ 被踢登出 → 改用乙登入 ==')
            kicked_out(env, page, loads)
            check(sorted(keys(page, 'eng.draft:')) == before and len(keys(page, 'eng.meta:')) == 1, '④ 前置：乙登入之前，甲的草稿與編號還在')
            H.login(env, page, 'eng1')
            d, m = keys(page, 'eng.draft:'), keys(page, 'eng.meta:')
            check(len(d) == 0, '④ 乙登入後 eng.draft: 鍵數＝0：%s' % d)
            check(len(m) == 0, '④ 乙登入後 eng.meta: 鍵數＝0：%s' % m)
            H.open_view(env, page, FORM)
            v = page.locator('[name="title"]').input_value()
            check(v == '' and page.locator('.eng-draft:not([hidden])').count() == 0, '④ 乙打開同一張表單：欄位是空的、沒有「上次沒填完」提示（%r）' % v)

            check(env.leaks == [], '沒有請求流出本機：%s' % env.leaks)
            check(page.errors == [], '頁面沒有 JS 錯誤：%s' % page.errors)
            browser.close()
    finally:
        env.stop()
    finish()


if __name__ == '__main__':
    main()
