#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：執行長、總經理、董事長不收宿舍到期提醒（2027-01-02）。全程 mock，人名全是虛構。

① 執行長（有 dorm.write）：首頁待辦、側邊欄紅字都沒有宿舍；合約清單照看；標記終止的說明是「系統不會通知同仁」。
② 人資：清單 3 秒、職稱一直沒回來，提醒與紅字仍在首頁 5 秒期限內出現。
③ 首頁送出的請求：myProfile 只有側邊欄與「我的資料」原本那兩次以內，宿舍沒有多送。
印出每個帳號首頁的請求清單（DUMP=<檔> 存檔，用來跟 origin/main 比對）。
"""
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8897
for emp, name in (('DZY909', '示範執行長'), ('DZY908', '示範人資')):
    USERS[emp] = {'password': 'e2e-' + emp, 'perms': ['platform.self', 'dorm.read', 'dorm.write', 'audit.read'], 'user': {'id': 'u' + emp[3:], 'name': name, 'role': 'staff', 'node': ''}}
# 指定的請求延後送出（宿舍清單 3 秒、單筆 myProfile 60 秒）
HOLD_JS = """
(() => { const f = window.fetch.bind(window);
  window.fetch = (u, o) => { const b = (o && o.body) || ''; const ms = /"ns":"dorm"/.test(b) ? 3000 : /myProfile/.test(b) ? 60000 : 0;
    return ms ? new Promise((r) => setTimeout(r, ms)).then(() => f(u, o)) : f(u, o); }; })();
"""


def d(n):
    return (datetime.date.today() + datetime.timedelta(days=n)).isoformat()


def mock_for(base):
    m = MockBackend(base)
    m.staff = [{'emp_no': 'DZY909', 'name': '示範執行長', 'status': 'active', 'title': 'ceo'}, {'emp_no': 'DZY908', 'name': '示範人資', 'status': 'active', 'title': 'hs', 'dept': 'hr'}]
    m.contracts = {'D-1': {'contract_id': 'D-1', 'name': '示範甲', 'room': '二樓四人房', 'bed': '1號床位', 'room_bed_display': '二樓四人房 1號床位', 'rent': 1500, 'term_start': d(-170), 'term_end': d(12),
                           'term_no': 1, 'status': '在住', 'terminate_flag': '', 'signed_at': d(-170) + ' 10:00', 'md': ''}}
    return m


def main():
    httpd, base = start_server(PORT)
    dump = {}
    errors = []
    row = '[data-role="alert-row"]:has-text("示範甲")'
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def home(who, slow=False):
                page = browser.new_context(viewport={'width': 1280, 'height': 800}).new_page()
                page.on('pageerror', lambda e: errors.append(str(e)))
                if slow:
                    page.add_init_script(HOLD_JS)
                m = mock_for(base)
                m.install(page)
                login(page, base, who)
                return page, m

            for who in ('DZY909', 'DZY908', 'admin', 'mgr'):
                page, m = home(who)
                page.wait_for_timeout(3000)
                reads = sorted('%s.%s' % c for c in m.calls if c[1] != 'batchRead') + sorted('batch.' + a for b in getattr(m, 'batch_calls', []) for a in b) + sorted('proxy.%s.%s' % c for c in getattr(m, 'proxy_calls', []))
                dump[who] = reads
                print('%s 首頁請求 %d 筆、batchRead %d 趟' % (who, len(reads), len(getattr(m, 'batch_calls', []))))
                shown = page.locator(row).count() > 0
                badge = page.locator('[data-nav="dorm"] .badge:visible').count() > 0
                if who == 'DZY909':
                    check(not shown and not badge, '①執行長：首頁待辦與側邊欄都沒有宿舍')
                    page.evaluate("() => { location.hash = '#/dorm/list'; }")
                    page.wait_for_selector('[data-role="contract-row"]', timeout=8000)
                    page.click('[data-action="more"]')
                    page.click('[data-action="toggle-terminate"]')
                    check(page.locator('text=系統不會通知同仁，請自行告知').count() == 1, '①清單照看、標記終止的說明正確')
                else:
                    check(shown and badge, '①%s：照收提醒與紅字' % who)
                check(sum('myProfile' in r for r in reads) <= 2, '③%s：myProfile 沒有多送（%d 次）' % (who, sum('myProfile' in r for r in reads)))
                page.context.close()

            page, m = home('DZY908', True)
            try:
                page.wait_for_selector(row, timeout=5500)
                ok = True
            except Exception:
                ok = False
            check(ok and page.locator('[data-nav="dorm"] .badge:visible').count() > 0, '②人資：清單慢＋職稱沒回來，提醒與紅字仍在期限內出現')
            page.context.close()
            browser.close()
        check(not errors, '沒有 JS 錯誤：%s' % errors)
    finally:
        httpd.shutdown()
    if os.environ.get('DUMP'):
        json.dump(dump, open(os.environ['DUMP'], 'w'), ensure_ascii=False, indent=0)
    finish()


if __name__ == '__main__':
    main()
