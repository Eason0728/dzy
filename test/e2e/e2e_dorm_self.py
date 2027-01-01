#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：住宿同仁自己確認續租（2027-01-01）。全程 mock 後端，人名全是虛構。

① 同仁（1280、390）：首頁看到提醒 → 點進「我的宿舍合約」→ 取消不送 → 確認後顯示日期、只送一次 → 首頁不再提醒。
② 送出後斷線、後端還沒核對完：只送一次，顯示「已送出，系統核對中」、按鈕收起、不跳成功、首頁不再提醒；按重新整理、已核對完才顯示已確認。
③ 管理端（有 dorm.write）：清單看得到已確認／未確認／對不到帳號；標記終止的說明換成「同仁會看到提醒」。
④ 執行長：首頁待辦與側欄紅字沒有宿舍，合約清單照看。
⑤ 開關關、舊後端（不認得 dormMine）、沒有合約：同仁端沒有宿舍字樣；管理端不顯示確認狀態、說明是「系統不會通知同仁」。
截圖：環境變數 SHOTS=<資料夾> 才存。
"""
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8899
SHOTS = os.environ.get('SHOTS', '')
TEXT = '期滿後繼續承租，改以月為單位，租金與條件不變。之後要退租，請提前一個月通知。確定要續租嗎？'
NOW = datetime.date.today().isoformat() + ' 10:20:30'
SELF = '[data-role="dorm-card"]'


def d(n):
    return (datetime.date.today() + datetime.timedelta(days=n)).isoformat()


def md(n):
    x = datetime.date.today() + datetime.timedelta(days=n)
    return '%d/%d' % (x.month, x.day)


def contract(cid, name, bed, end, no=1, flag=''):
    return {'contract_id': cid, 'name': name, 'room': '二樓四人房', 'bed': bed, 'room_bed_display': '二樓四人房 ' + bed, 'rent': 1500,
            'term_start': d(-170), 'term_end': d(end), 'term_no': no, 'status': '在住', 'terminate_flag': flag, 'signed_at': d(-170) + ' 10:00', 'md': ''}


USERS['DZY901'] = {'password': 'e2e-901', 'perms': ['platform.self'], 'user': {'id': 'u901', 'name': '示範甲', 'role': 'staff', 'node': ''}}
USERS['DZY909'] = {'password': 'e2e-909', 'perms': ['platform.self', 'dorm.read', 'dorm.write', 'audit.read'], 'user': {'id': 'u909', 'name': '示範執行長', 'role': 'staff', 'node': ''}}


class Mock(MockBackend):
    """平台後端加上 DormSelf.gs 的三件事（形狀照 apps-script/platform/DormSelf.gs）。mode：on｜off｜old（舊後端不認得）"""

    def __init__(self, base, mode='on', residents=True):
        super().__init__(base)
        self.mode, self.confirmed, self.posts, self.lose, self.checking = mode, {}, [], False, []
        self.staff = [{'emp_no': 'DZY901', 'name': '示範甲', 'status': 'active', 'title': 'hs', 'unit': '', 'phone': '', 'birthday': ''},
                      {'emp_no': 'DZY909', 'name': '示範執行長', 'status': 'active', 'title': 'ceo', 'unit': '', 'phone': '', 'birthday': ''}]
        rows = [contract('D-1', '示範甲', '1號床位', 12), contract('D-2', '示範乙', '2號床位', -20, '不定期'), contract('D-3', '示範丙', '3號床位', 200),
                contract('D-4', '示範丁', '4號床位', 9, flag='已標記終止')]
        self.contracts = {c['contract_id']: c for c in (rows if residents else rows[1:])}

    def view(self, c):
        return {'contract_id': c['contract_id'], 'room': c['room_bed_display'], 'rent': c['rent'], 'term_start': c['term_start'], 'term_end': c['term_end'],
                'indefinite': c['term_no'] == '不定期', 'terminated': bool(c['terminate_flag']), 'confirmed_at': self.confirmed.get(c['contract_id'], ''), 'checking': c['contract_id'] in self.checking}

    def platform_action(self, action, body):
        if action in ('dormMine', 'dormRenewStatus'):
            if self.mode != 'on':
                return {'ok': True, 'data': {'enabled': False}} if self.mode == 'off' else {'ok': False, 'error': '不支援的操作'}
            if action == 'dormRenewStatus':
                return {'ok': True, 'data': {'enabled': True, 'confirmed': self.confirmed, 'checking': self.checking, 'unmatched': ['D-3']}}
            name = USERS[(body.get('token') or '').replace('e2e-token-', '')]['user']['name']
            return {'ok': True, 'data': {'enabled': True, 'contracts': [self.view(c) for c in self.contracts.values() if c['name'] == name],
                                         'confirm': {'ver': '2027-01-01', 'text': TEXT}}}
        return super().platform_action(action, body)

    def install(self, page):
        super().install(page)
        page.route('**/platform/svc/dorm-renew', self.renew)   # 後登記的優先

    def renew(self, route):
        b = json.loads(route.request.post_data or '{}')
        self.posts.append(b)
        if self.lose:
            self.checking.append(b['contract_id'])
            route.abort()
            return
        self.confirmed.setdefault(b['contract_id'], NOW)
        route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*'}, content_type='application/json',
                      body=json.dumps({'ok': True, 'data': {'contract': self.view(self.contracts[b['contract_id']])}}))


def main():
    httpd, base = start_server(PORT)
    errors = []
    mocks = []

    def session(browser, mock, who, width):
        ctx = browser.new_context(viewport={'width': width, 'height': 844 if width < 800 else 800})
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        mock.install(page)
        mocks.append(mock)
        login(page, base, who)
        page.wait_for_timeout(1500)
        return ctx, page

    def shot(page, name, width, full=False):
        if SHOTS:
            os.makedirs(SHOTS, exist_ok=True)
            page.wait_for_timeout(400)
            page.screenshot(path=os.path.join(SHOTS, '%s_%d.png' % (name, width)), full_page=full)

    def no_hscroll(page):
        return page.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth')

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for w in (1280, 390):
                mock = Mock(base)
                ctx, page = session(browser, mock, 'DZY901', w)
                row = page.locator('[data-role="alert-row"]:visible', has_text='你的宿舍合約 %s 到期，請確認是否續租' % md(12))
                row.first.wait_for(timeout=8000)
                check(row.count() == 1, '①%d 首頁有一列提醒' % w)
                shot(page, '1_首頁', w)
                row.first.click()
                page.wait_for_selector(SELF, timeout=8000)
                txt = page.locator(SELF).inner_text()
                check(all(t in txt for t in ('二樓四人房 1號床位', '1,500 元', d(12), '不續住請盡快告知人資')) and '示範乙' not in page.content(), '①%d 我的宿舍合約內容正確、沒有別人' % w)
                btn = page.locator('[data-role="dorm-renew"]')
                box = btn.bounding_box()
                vis = page.evaluate("() => { const r = document.querySelector('[data-role=\"dorm-renew\"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }")
                check(box['height'] >= 44 and vis and no_hscroll(page), '①%d 按鈕高 %d、在畫面內、沒有橫向捲動' % (w, box['height']))
                shot(page, '2_我的宿舍合約_未確認', w)
                btn.click()
                page.wait_for_selector('text=' + TEXT)
                shot(page, '3_二次確認', w)
                page.click('button:has-text("取消"):visible')
                page.wait_for_timeout(300)
                check(mock.posts == [] and btn.is_enabled(), '①%d 取消：沒有送出、按鈕可再按' % w)
                btn.click()
                page.wait_for_selector('text=' + TEXT)
                page.get_by_role('button', name='確定', exact=True).click()
                page.wait_for_selector('text=已確認續租 ' + NOW[:10], timeout=8000)
                check(len(mock.posts) == 1 and mock.posts[0]['contract_id'] == 'D-1' and sorted(mock.posts[0]) == ['contract_id', 'text_ver', 'token'], '①%d 只送一次，只帶合約編號與文字版本' % w)
                check(btn.count() == 0, '①%d 確認後沒有按鈕' % w)
                page.wait_for_timeout(3500)   # 等提示條消失再拍
                shot(page, '4_我的宿舍合約_已確認', w)
                page.evaluate("() => { location.hash = '#/home'; }")
                page.wait_for_timeout(1800)
                check(page.locator('[data-role="alert-row"]:visible', has_text='宿舍').count() == 0, '①%d 確認後首頁不再提醒' % w)
                ctx.close()

            for w in (1280, 390):
                mock = Mock(base)
                mock.lose = True
                ctx, page = session(browser, mock, 'DZY901', w)
                page.wait_for_timeout(2500)   # 等登入提示條消失再看有沒有成功提示
                page.evaluate("() => { location.hash = '#/me/profile'; }")
                page.click('[data-role="dorm-renew"]')
                page.get_by_role('button', name='確定', exact=True).click()
                page.wait_for_selector('text=已送出，系統核對中', timeout=8000)
                body = page.locator('body').inner_text()
                check(len(mock.posts) == 1 and '已確認續租' not in body and page.locator('[data-role="dorm-renew"]').count() == 0, '②%d 斷線、核對中：只送一次、不寫已確認、按鈕收起' % w)
                shot(page, '8_我的宿舍合約_核對中', w)
                page.evaluate("() => { location.hash = '#/home'; }")
                page.wait_for_timeout(1800)
                check(page.locator('[data-role="alert-row"]:visible', has_text='宿舍').count() == 0, '②%d 核對中首頁不再要求確認' % w)
                mock.checking, mock.confirmed = [], {'D-1': NOW}   # 後端背景核對完
                page.evaluate("() => { location.hash = '#/me/profile'; }")
                page.click('[data-role="dorm-reload"]')   # 「我的資料」切走後保留 30 分鐘，回來還是原本那一頁
                page.wait_for_selector('text=已確認續租 ' + NOW[:10], timeout=8000)
                check(no_hscroll(page), '②%d 按重新整理：核對完才顯示已確認' % w)
                ctx.close()

            for w in (1280, 390):
                mock = Mock(base)
                mock.confirmed = {'D-1': NOW}
                mock.contracts['D-5'] = contract('D-5', '示範戊', '1號床位', 20)
                mock.checking = ['D-5']
                ctx, page = session(browser, mock, 'mgr', w)
                page.evaluate("() => { location.hash = '#/dorm/list'; }")
                page.wait_for_selector('[data-role="renew-note"]', timeout=8000)
                note = lambda cid: page.locator('[data-role="contract-row"][data-id="%s"] [data-role="renew-note"]' % cid).all_inner_texts()
                got = {c: note(c) for c in mock.contracts}
                check(got == {'D-1': ['已確認續租 ' + md(0)], 'D-2': ['同仁未確認'], 'D-3': ['對不到同仁帳號'], 'D-4': [], 'D-5': ['同仁已送出，核對中']}, '③%d 清單的確認狀態：%s' % (w, got))
                check(no_hscroll(page), '③%d 沒有橫向捲動' % w)
                shot(page, '5_管理端清單', w, True)
                page.click('[data-role="contract-row"][data-id="D-2"] [data-action="more"]')
                page.click('[data-action="toggle-terminate"][data-id="D-2"]')
                check(page.locator('text=同仁登入管理系統會看到提醒，仍請自行告知').count() == 1, '③%d 標記終止的說明（開關開）' % w)
                shot(page, '6_標記終止確認', w)
                ctx.close()

            mock = Mock(base)
            ctx, page = session(browser, mock, 'DZY909', 1280)
            page.wait_for_timeout(1500)
            check(page.locator('[data-role="alert-row"]', has_text='示範').count() == 0 and page.locator('[data-role="alert-row"]', has_text='宿舍').count() == 0, '④執行長首頁沒有宿舍到期')
            check(page.locator('[data-nav="dorm"] .badge:visible').count() == 0, '④側欄宿舍沒有紅字')
            shot(page, '7_執行長首頁', 1280)
            page.evaluate("() => { location.hash = '#/dorm/list'; }")
            page.wait_for_selector('[data-role="contract-row"]', timeout=8000)
            check(page.locator('[data-role="contract-row"]').count() == 4, '④合約清單照看')
            ctx.close()

            for mode, residents in (('off', True), ('old', True), ('on', False)):
                mock = Mock(base, mode, residents)
                ctx, page = session(browser, mock, 'DZY901', 390)
                check(page.locator('[data-role="alert-row"]', has_text='宿舍').count() == 0, '⑤%s/%s 首頁沒有宿舍' % (mode, residents))
                check(mock.calls.count(('platform', 'dormMine')) == 0 and sum(b.count('dormMine') for b in mock.batch_calls) == 1, '⑤%s/%s 首頁只在併批裡問一次，沒有另外單筆再送' % (mode, residents))
                page.evaluate("() => { location.hash = '#/me/profile'; }")
                page.wait_for_selector('[data-role="form"]', state='attached', timeout=8000)
                page.wait_for_timeout(600)
                check(page.locator(SELF).count() == 0 and '宿舍合約' not in page.locator('[data-role="view-content"]').inner_text(), '⑤%s/%s 我的資料沒有宿舍區塊' % (mode, residents))
                ctx.close()
            for mode in ('off', 'old'):
                mock = Mock(base, mode)
                ctx, page = session(browser, mock, 'mgr', 1280)
                page.evaluate("() => { location.hash = '#/dorm/list'; }")
                page.wait_for_selector('[data-role="contract-row"]', timeout=8000)
                page.wait_for_timeout(500)
                check(page.locator('[data-role="renew-note"]').count() == 0, '⑤%s 管理端不顯示確認狀態' % mode)
                page.click('[data-role="contract-row"][data-id="D-2"] [data-action="more"]')
                page.click('[data-action="toggle-terminate"][data-id="D-2"]')
                check(page.locator('text=系統不會通知同仁，請自行告知').count() == 1, '⑤%s 標記終止的說明（開關關）' % mode)
                ctx.close()
            # ⑥ 宿舍那筆單獨變慢（不併批）：其他提醒照時出現；晚一點回來補畫，超過期限不列
            for ms, late in ((1500, True), (5300, False)):
                mock = Mock(base)
                mock.staff[0]['p_title'] = 'hm'   # 「你改的品牌／單位／職稱等後台確認」
                page = browser.new_context(viewport={'width': 1280, 'height': 800}).new_page()
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.add_init_script("(() => { const f = window.fetch.bind(window); window.fetch = (u, o) => /dormMine/.test((o && o.body) || '') ? new Promise((r) => setTimeout(r, %d)).then(() => f(u, o)) : f(u, o); })();" % ms)
                mock.install(page)
                mocks.append(mock)
                login(page, base, 'DZY901', '?homefast=0')
                page.wait_for_selector('[data-role="alert-row"]:has-text("等後台確認")', timeout=1400 if late else 3000)
                mine = page.locator('[data-role="alert-row"]', has_text='你的宿舍合約')
                check(mine.count() == 0, '⑥宿舍慢 %d 毫秒：原有提醒先出現' % ms)
                page.wait_for_timeout(ms + 1200)
                check(mine.count() == (1 if late else 0) and page.locator('[data-role="alert-row"]', has_text='等後台確認').count() == 1, '⑥宿舍慢 %d 毫秒：%s，原有提醒還在' % (ms, '回來後補上' if late else '這次不列'))
                check(mock.calls.count(('platform', 'dormMine')) == 1, '⑥宿舍慢 %d 毫秒：dormMine 只送一次' % ms)
                page.context.close()
            browser.close()
        check(not errors, '沒有 JS 錯誤：%s' % errors)
        check(not [u for m in mocks for u in m.leaked], '沒有請求流出：%s' % [u for m in mocks for u in m.leaked][:5])
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
