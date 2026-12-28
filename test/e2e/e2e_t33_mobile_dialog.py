#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉝：手機版開著對話框時的返回手勢與連按（2026-12-24）。規則：docs/mobile-v2/spec.md「對話框」一節。

全程 mock（假後端、假營運系統同 e2e ㉜），不碰任何真後端。
驗（390 標準、320 特大）：確認框開著按返回只關對話框（送出 0 筆、網址不變），再返回 → 圖示頁 → 原本的殼頁面；
    連按兩下「確定」只送一筆、不穿到底部四格；疊兩個對話框時第二下按不到第二個；連續快按兩次返回不卡住；
    殼頁面的對話框（「功能」頁編輯常用、最前面那一頁的首頁）；嵌入頁剛疊歷史時開對話框。電腦寬度（1280）行為照舊。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, check, finish, login, start_server
from e2e_t32_mobile_icons import FAKE_STORE, STORE   # 順便登記 ic-lead 帳號

from playwright.sync_api import sync_playwright

PORT = 8839


class M(MockBackend):
    def platform_action(self, action, body):
        if action == 'ssoTicket':
            return {'ok': True, 'data': {'ticket': 'c0ffee' + '0' * 58, 'expires_in': 60}}
        if action == 'listRoles':
            return {'ok': True, 'data': {'roles': [{'role': 'admin', 'name_zh': '系統管理者'}, {'role': 'accountant', 'name_zh': '會計'}]}}
        if action == 'listUsers':
            return {'ok': True, 'data': {'users': [{'id': 'u-test', 'username': 'test-user', 'name': '測試帳號', 'role': 'accountant', 'node': 'hq', 'active': True}]}}
        return super().platform_action(action, body)

    def proxy(self, body):
        if body.get('action') == 'markOpsRest':
            self.marks = getattr(self, 'marks', []) + [body.get('payload')]
            return 200, {'ok': True}
        if body.get('action') == 'ckAlerts' and getattr(self, 'store_down', ''):
            return 502, {'ok': False, 'error': self.store_down}
        return super().proxy(body)


OPEN = """async (texts) => { const ui = await import('/platform/ui.js'); window.__got = [];
  const next = (i) => ui.confirm(texts[i]).then((v) => { window.__got.push(v); if (i + 1 < texts.length) next(i + 1); });
  next(0); }"""


def main():
    httpd, base = start_server(PORT)
    mock = M(base)
    with sync_playwright() as pw:
        br = pw.chromium.launch()

        def page_for(user, width=390, fz=1):
            mock.marks = []
            ctx = br.new_context(viewport={'width': width, 'height': 844 if width < 861 else 800}, has_touch=width < 861)
            pg = ctx.new_page()
            pg.set_default_timeout(8000)
            pg.errs = []
            pg.on('pageerror', lambda e: pg.errs.append(str(e)))
            pg.route(lambda u: not u.startswith(base) and not u.startswith(('data:', 'blob:', 'about:')), lambda r: (mock.leaked.append(r.request.url), r.abort()))
            mock.install(pg)
            pg.route(STORE + '/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body=FAKE_STORE.replace('__MODE__', 'ok')))
            pg.route('http://localhost:8795/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body='<!doctype html>假頁'))
            pg.route('http://localhost:8794/**', lambda r: r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"review":0,"failed":0}'))
            pg.route('http://127.0.0.1:8787/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body='<!doctype html>假頁'))
            login(pg, base, user)
            if width <= 860:
                pg.wait_for_selector('[data-role="m-tabs"]', state='attached')
                if pg.evaluate("() => document.documentElement.getAttribute('data-fz')") != str(fz):
                    pg.click('[data-m-tab="account"]')
                    pg.click('[data-role="m-fs"] [data-fz-set="%d"]' % fz)
                    pg.click('[data-m-tab="home"]')
            return pg

        hash_ = lambda pg: pg.evaluate('() => location.hash')
        dialogs = lambda pg: pg.locator('.dialog-overlay').count()

        def wait_hash(pg, want):
            try:
                pg.wait_for_function('(w) => location.hash === w', arg=want, timeout=6000)
            except Exception:
                pass
            return hash_(pg)

        def back(pg):
            pg.go_back()
            pg.wait_for_timeout(400)

        def to_overview(pg):
            pg.click('[data-m-tab="apps"]')
            pg.click('[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module="audit-ops"]')
            pg.click('[data-role="icon-tile"][data-view="overview"]')
            pg.wait_for_selector('[data-act="m-mark"]:visible')
            pg.wait_for_selector('.loading-overlay', state='detached')

        def open_mark(pg):
            pg.click('[data-act="m-mark"]')
            pg.wait_for_selector('.dialog-overlay')

        def ok_point(pg):
            b = pg.locator('.dialog-actions .btn-primary').last.bounding_box()
            return b['x'] + b['width'] / 2, b['y'] + b['height'] / 2

        def double_tap(pg):
            x, y = ok_point(pg)
            pg.touchscreen.tap(x, y)
            pg.wait_for_timeout(90)
            under = pg.evaluate("([x, y]) => { const n = document.elementFromPoint(x, y); const t = n && n.closest('[data-m-tab], button, a'); return t ? (t.getAttribute('data-m-tab') || t.textContent.trim().slice(0, 12)) : ''; }", [x, y])
            pg.touchscreen.tap(x, y)
            return under

        for width, fz in ((390, 1), (320, 3)):
            tag = '%d %s' % (width, '標準' if fz == 1 else '特大')
            pg = page_for('admin', width, fz)
            to_overview(pg)

            open_mark(pg)
            back(pg)
            check((dialogs(pg), hash_(pg), len(mock.marks)) == (0, '#/audit-ops/overview', 0), '%s：返回只關對話框、人留在原頁、送出 0 筆 %s' % (tag, (dialogs(pg), hash_(pg), len(mock.marks))))
            back(pg)
            check(wait_hash(pg, '#/audit-ops') == '#/audit-ops' and pg.locator('[data-role="icon-menu"]:visible').count() == 1, '%s：再返回 → 圖示頁 %s' % (tag, hash_(pg)))
            back(pg)
            check(wait_hash(pg, '#/apps') == '#/apps', '%s：再返回 → 原本的功能頁 %s' % (tag, hash_(pg)))

            to_overview(pg)
            open_mark(pg)
            under = double_tap(pg)
            pg.wait_for_timeout(900)
            check((len(mock.marks), hash_(pg), dialogs(pg)) == (1, '#/audit-ops/overview', 0), '%s：連按兩下確定只送一筆、網址不變（第二下的位置底下是「%s」）%s' % (tag, under, (len(mock.marks), hash_(pg))))

            pg.wait_for_selector('.loading-overlay', state='detached')
            pg.evaluate(OPEN, ['第一個', '第二個'])
            double_tap(pg)
            pg.wait_for_timeout(600)
            got = pg.evaluate('() => window.__got')
            check((got, dialogs(pg)) == ([True], 1), '%s：疊兩個對話框，連按的第二下按不到第二個 %s' % (tag, (got, dialogs(pg))))
            x, y = ok_point(pg)
            pg.touchscreen.tap(x, y)
            pg.wait_for_timeout(200)
            check(pg.evaluate('() => window.__got') == [True, True] and dialogs(pg) == 0, '%s：過一下再按就按得到' % tag)

            pg.wait_for_timeout(500)
            open_mark(pg)
            pg.evaluate('() => { history.back(); history.back(); }')
            pg.wait_for_timeout(1500)
            check(dialogs(pg) == 0 and len(mock.marks) == 1, '%s：連續快按兩次返回：對話框關掉、沒有送出' % tag)
            seen = []
            for t in ('todo', 'apps', 'account', 'home'):
                pg.click('[data-m-tab="%s"]' % t)
                seen.append(wait_hash(pg, '#/' + t))
            check(seen == ['#/todo', '#/apps', '#/account', '#/home'], '%s：之後底部四格照常導頁 %s' % (tag, seen))

            pg.click('[data-m-tab="apps"]')
            wait_hash(pg, '#/apps')
            pg.click('[data-m-act="fav-edit"]')   # 編輯常用在「功能」頁（2026-12-28 起首頁不放常用）
            pg.wait_for_selector('.dialog-overlay')
            back(pg)
            check((dialogs(pg), hash_(pg)) == (0, '#/apps'), '%s：功能頁的對話框：返回只關對話框 %s' % (tag, (dialogs(pg), hash_(pg))))
            back(pg)
            check(wait_hash(pg, '#/home') == '#/home', '%s：功能頁再返回 → 上一頁 %s' % (tag, hash_(pg)))
            check(not pg.errs, '%s：沒有程式錯誤 %s' % (tag, pg.errs[:3]))
            pg.context.close()

            # 剛登入的首頁（底下沒有殼的紀錄）
            pg = page_for('ic-lead', width, 1) if fz == 1 else page_for('admin', width, fz)   # admin 的字體已存成特大；帶錯會多按兩次導頁，就不是剛登入
            if pg.evaluate('() => history.state && history.state.pos') == 0:
                pg.evaluate(OPEN, ['首頁上的確認'])
                pg.wait_for_selector('.dialog-overlay')
                back(pg)
                check(pg.url.startswith(base) and (dialogs(pg), hash_(pg)) == (0, '#/home'), '%s：最前面那一頁的對話框：返回只關對話框 %s' % (tag, (pg.url, dialogs(pg))))
                pg.go_back()
                pg.wait_for_timeout(600)
                check(not pg.url.startswith(base), '%s：再返回就離開（跟沒開過對話框一樣，一次）%s' % (tag, pg.url))
            else:
                check(False, '%s：剛登入的首頁應該是第一筆' % tag)
            pg.context.close()

        # 嵌入頁自己疊了歷史（含剛疊、殼還沒補 guard 的時候）就開對話框
        for wait in (700, 0):
            pg = page_for('ic-lead')
            pg.click('[data-m-tab="apps"]')
            pg.click('[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module="attendance"]')
            pg.click('[data-role="icon-tile"][data-view="request"]')
            pg.wait_for_timeout(700)
            frame = next(f for f in pg.frames if f.url.startswith(STORE))
            for t in ('qr', 'roster'):
                frame.evaluate('(t) => window.goTab(t)', t)
                pg.wait_for_function('(t) => location.hash.endsWith(t)', arg='/' + t)
            pg.wait_for_timeout(wait)
            pg.evaluate(OPEN, ['嵌入頁上的確認'])
            back(pg)
            a = (dialogs(pg), hash_(pg), pg.evaluate('() => window.__got'))
            check(a == (0, '#/attendance/roster', [False]), '嵌入頁（等 %dms）：返回只關對話框（回 false）%s' % (wait, a))
            back(pg)
            b = wait_hash(pg, '#/attendance')
            back(pg)
            check((b, wait_hash(pg, '#/apps')) == ('#/attendance', '#/apps'), '嵌入頁（等 %dms）：之後返回 圖示頁 → 功能頁 %s' % (wait, (b, hash_(pg))))
            pg.context.close()

        # 人員管理自己做的兩個視窗（registerDialog）
        pg = page_for('admin')
        pg.click('[data-m-tab="apps"]')
        pg.click('[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module="users"]')
        pg.wait_for_selector('[data-role="add-user"]:visible')
        pg.wait_for_selector('.loading-overlay', state='detached')
        here = hash_(pg)
        ACT = "(a) => document.querySelector('[data-action=\"' + a + '\"]').click()"
        for name, opener in (('新增', lambda: pg.click('[data-role="add-user"]')), ('編輯', lambda: pg.evaluate(ACT, 'edit-user')), ('密碼', lambda: pg.evaluate(ACT, 'reset-password'))):
            opener()
            pg.wait_for_selector('.dialog-overlay')
            back(pg)
            check((dialogs(pg), hash_(pg)) == (0, here), '人員管理「%s」：返回只關視窗 %s' % (name, (dialogs(pg), hash_(pg))))
        pg.click('[data-role="add-user"]')
        pg.wait_for_selector('.dialog-overlay')
        pg.click('.dialog-overlay [data-role="cancel"]')
        check(dialogs(pg) == 0, '人員管理：按取消照常關')
        back(pg)
        check(wait_hash(pg, '#/apps') == '#/apps', '人員管理：沒有視窗時返回照常退 %s' % hash_(pg))
        check(not pg.errs, '人員管理：沒有程式錯誤 %s' % pg.errs[:3])
        pg.context.close()

        # 營運系統斷線：首頁要寫讀不到；營運系統只是不收（4xx）不算
        for width in (390, 1280):
            for err, want in (('UPSTREAM_UNREACHABLE', True), ('UPSTREAM_HTTP_400', False)):
                mock.store_down = err
                pg = page_for('ic-lead', width)
                CARD = "() => { const c = document.querySelector('[data-role=\"module-card\"][data-module=\"storeops\"]'); return c ? c.textContent : ''; }"
                pg.wait_for_timeout(3000)
                txt = pg.evaluate(CARD)
                check(bool(txt) and ('讀不到' in txt) == want, '%d 營運系統 %s：首頁營運工具%s寫讀不到「%s」' % (width, err, '要' if want else '不', txt[:80]))
                if width == 390:
                    head = pg.evaluate("() => (document.body.innerText.match(/(\\d+) 個功能暫時讀不到/) || [])[1]")
                    check(head == ('2' if want else '1'), '390 營運系統 %s：首頁第一句的讀不到家數 %s（假後端本來就有 1 個）' % (err, head))
                pg.context.close()
        mock.store_down = ''

        # 電腦寬度：照舊（返回換頁、對話框不受影響；第二下照常點得到底下）
        pg = page_for('admin', 1280)
        pg.click('[data-role="module-card"][data-module="audit-ops"] .todo-head')
        pg.wait_for_selector('[data-act="rest-store"]:visible')
        pg.wait_for_selector('.loading-overlay', state='detached')
        here = hash_(pg)
        pg.locator('[data-act="rest-store"]').first.click()
        pg.wait_for_selector('.dialog-overlay')
        back(pg)
        check(dialogs(pg) == 1 and hash_(pg) != here, '1280：返回照舊換頁、對話框不由返回關掉 %s' % ((dialogs(pg), here, hash_(pg)),))
        pg.evaluate("() => { window.__clicks = 0; document.addEventListener('click', () => window.__clicks++); }")
        x, y = ok_point(pg)
        pg.mouse.click(x, y)
        pg.wait_for_timeout(90)
        pg.mouse.click(x, y)
        pg.wait_for_timeout(300)
        check(pg.evaluate('() => window.__clicks') == 2 and dialogs(pg) == 0, '1280：按確定後同一位置的下一下照常點到底下 %s' % pg.evaluate('() => window.__clicks'))
        pg.context.close()

        br.close()
    check(not mock.leaked, '沒有任何請求流到真後端 %s' % mock.leaked[:3])
    httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
