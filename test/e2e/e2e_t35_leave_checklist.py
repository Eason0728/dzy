#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉟：離職提醒（docs/personnel/spec.md「離職提醒」）。全部假名、全程 mock 後端。
同仁名單登記離職 → 跳「離職還要人工確認的事」→ 關掉後面板常駐顯示、可收起；停用 → 停用前先讀件數、停用後跳提示；
沒有離職日的在職者面板不顯示；375px 也看得到。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import SHOTS, check, finish, start_server
from e2e_t9_staff_master import Mock9, TODAY

from playwright.sync_api import sync_playwright

PORT = 8791


class Mock35(Mock9):
    def a_staffSetActive(self, p, hq, me, lead):
        r = self.row(p['emp_no'])
        r['status'] = 'active' if p['active'] else 'disabled'
        return {'ok': True, 'data': {'staff': self.person(r)}}

    def a_staffLeaveChecklist(self, p, hq, me, lead):
        r = self.row(p['emp_no'])
        on = r['status'] != 'disabled'
        return {'ok': True, 'data': {'emp_no': r['emp_no'], 'pending_self_sign': 1 if on else 0, 'pending_sign': 2 if on else 0, 'store_lead': r['title'] == 'sm'}}


def main():
    httpd, base = start_server(PORT)
    mock = Mock35(base)
    mock.contracts['C-TEST-1'] = {'contract_id': 'C-TEST-1', 'name': '測試店長', 'status': '在住', 'room': '二樓', 'bed': '', 'term_start': '2026-01-01', 'term_end': '2027-01-01', 'rent': 0, 'terminate_flag': ''}
    out = os.environ.get('LEAVE_SHOTS', SHOTS)
    os.makedirs(out, exist_ok=True)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def admin_page(width, height):
                pg = browser.new_context(viewport={'width': width, 'height': height}).new_page()
                mock.install(pg)
                pg.goto(base + '/index.html')
                pg.fill('#login-username', 'admin')
                pg.fill('#login-password', 'e2e-admin')
                pg.click('[data-role="submit"]')
                pg.wait_for_selector('[data-role="module-card"], [data-role="m-todo"]', state='attached', timeout=10000)
                pg.goto(base + '/index.html#/staff/list')
                pg.wait_for_selector('[data-role="rows"] tr:has-text("測試店長")')
                return pg

            pg = admin_page(1440, 900)
            pg.click('tr[data-row="DZY010"]')
            pg.wait_for_selector('[data-role="panel"] [data-act="leave"]')
            check(pg.locator('[data-role="leave-checklist"]').count() == 0, '在職、沒離職日 → 面板不顯示提示')
            pg.click('[data-role="panel"] [data-act="leave"]')
            pg.wait_for_selector('#lv-date')
            pg.fill('#lv-date', str(TODAY))
            pg.click('.dialog .btn-primary:has-text("送出")')
            box = '.dialog [data-role="leave-checklist-items"]'
            pg.wait_for_selector(box)
            text = pg.inner_text(box)
            check(all(pg.locator(box + ' [data-item="%s"]' % k).count() == 1 for k in ('dorm', 'approval', 'password', 'payroll')), '★登記離職後跳提示：四項都在')
            check('比對到 1 份' in text and '本人簽名的單有 1 件' in text and '其他輪到他簽的單有 2 件' in text, '★宿舍份數與兩種待簽件數正確')
            pg.screenshot(path=os.path.join(out, 'leave-dialog-1440.png'))
            pg.click('.dialog .btn:has-text("知道了")')
            panel = '[data-role="panel"] [data-role="leave-checklist"]'
            pg.wait_for_selector(panel + ' [data-item="payroll"]')
            check(True, '★面板常駐顯示')
            pg.screenshot(path=os.path.join(out, 'leave-panel-1440.png'))
            pg.click(panel + ' [data-role="check-toggle"]')
            check(pg.locator(panel + ' [data-item]').count() == 0, '可收起')
            pg.click(panel + ' [data-role="check-toggle"]')
            check(pg.locator(panel + ' [data-item]').count() == 4, '可再展開')

            pg.click('[data-role="panel"] [data-role="panel-close"].stf-x')
            pg.click('tr[data-row="DZY020"]')
            pg.click('[data-role="panel"] [data-act="disable"]')
            pg.click('.dialog .btn-primary:has-text("確定")')
            pg.wait_for_selector(box)
            text = pg.inner_text(box)
            check('停用前有 1 件要他本人簽名' in text and '停用前有 2 件其他' in text, '★停用後提示用停用前讀到的兩種件數')
            check(pg.locator(box + ' [data-item="password"]').count() == 0, '★計時同仁不出現密碼提醒')
            names = [c[1] for c in mock.calls]
            last_off = len(names) - 1 - names[::-1].index('staffSetActive')
            check('staffLeaveChecklist' in names[:last_off], '件數在停用之前讀')
            pg.click('.dialog .btn:has-text("知道了")')

            phone = admin_page(375, 800)
            phone.click('tr[data-row="DZY010"]')
            phone.wait_for_selector(panel + ' [data-item="payroll"]')
            phone.locator(panel).scroll_into_view_if_needed()
            check(phone.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth'), '375px 沒有左右捲動')
            phone.screenshot(path=os.path.join(out, 'leave-panel-375.png'))

            check(not mock.leaked, '沒有流出真實網路的請求：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
