#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ⑦：月初盤點抽查「門市管理」分頁（2026-09-28）。

- 會計看得到「門市管理」分頁；店長看不到
- 新增門市 → 清單多一家、送出的 action/payload 正確；兩個稽核模組的店別都讀得到新店
- 停用 → 標「停用中」、總覽不再出現；重新啟用 → 回來
mock 後端照 ~/mala-audit/apps-script/Code.gs 的 addStore／setStoreStatus 行為做成有狀態的。
"""
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import AUDIT_SECRET, MockBackend, check, finish, login, open_module, start_server

from playwright.sync_api import sync_playwright

PORT = 8797


class StoresMock(MockBackend):
    def __init__(self, base_url):
        super().__init__(base_url)
        cfg = self.audit_fixture['config']
        self.stores = [{'code': s['code'], 'name': s['name'], 'tab': s['name'], 'active': True}
                       for s in sorted(cfg['stores'], key=lambda s: s['order'])]
        self.writes = []

    def _getall(self):
        data = copy.deepcopy(self.audit_fixture)
        active = [s for s in self.stores if s['active']]
        data['config']['stores'] = [{'code': s['code'], 'name': s['name'], 'order': i + 1}
                                    for i, s in enumerate(active)]
        data['config']['all_stores'] = [dict(s, order=i + 1) for i, s in enumerate(self.stores)]
        return data

    def dispatch(self, backend, body):
        if backend == 'audit' and body.get('code') == AUDIT_SECRET:
            action = body.get('action')
            if action == 'getAll':
                self.calls.append((backend, action))
                return self._getall()
            if action == 'addStore':
                self.calls.append((backend, action))
                self.writes.append(body)
                code = 'st-%02d' % (1 + sum(1 for s in self.stores if s['code'].startswith('st-')))
                self.stores.append({'code': code, 'name': body['name'], 'tab': body['name'], 'active': True})
                return {'ok': True, 'store': {'code': code, 'name': body['name']}}
            if action == 'renameStore':
                self.calls.append((backend, action))
                self.writes.append(body)
                for s in self.stores:
                    if s['code'] == body['store']:
                        s['name'] = body['name']
                return {'ok': True, 'tab_renamed': True}
            if action == 'setStoreStatus':
                self.calls.append((backend, action))
                self.writes.append(body)
                for s in self.stores:
                    if s['code'] == body['store']:
                        s['active'] = body['status'] == '啟用'
                return {'ok': True}
        return super().dispatch(backend, body)


def pick_menu(page, row, item):
    """2026-12-22 新外觀：改名、停用／啟用收進該列的「⋯」，先點開再點選項"""
    page.click('#store-list tr[data-store="%s"] .au-dots' % row)
    page.wait_for_selector('#store-list tr[data-store="%s"] .au-menu:not([hidden])' % row, timeout=3000)
    page.click('#store-list tr[data-store="%s"] %s' % (row, item))


def confirm_dialog(page):
    page.wait_for_selector('.dialog .btn-primary', timeout=5000)
    page.click('.dialog .btn-primary')


def main():
    httpd, base = start_server(PORT)
    mock = StoresMock(base)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_context(viewport={'width': 1280, 'height': 800}).new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            mock.install(page)
            login(page, base, 'acct')

            page.click('[data-role="module-card"][data-module="audit-stock"] .todo-head')  # 卡片中間是提醒列（點了會進該列的分頁），進模組要點組頭
            page.wait_for_selector('[data-role="view-nav"] .nav-item')
            tabs = page.locator('[data-role="view-nav"] .nav-item').all_inner_texts()
            check('門市管理' in tabs, '會計看得到「門市管理」分頁，實際：%s' % tabs)

            page.locator('[data-role="view-nav"] .nav-item', has_text='門市管理').click()
            page.wait_for_selector('#store-list tbody tr', timeout=8000)
            check(page.locator('#store-list tbody tr').count() == 5, '門市清單列出五家')

            # 新增
            page.fill('#store-new-name', '測試新店')
            page.click('#store-add-btn')
            confirm_dialog(page)
            page.wait_for_selector('#store-list tr[data-store="st-01"]', timeout=8000)
            check(page.locator('#store-list tbody tr').count() == 6, '新增後清單變六家')
            w = mock.writes[-1]
            check(w.get('action') == 'addStore' and w.get('name') == '測試新店' and w.get('code') == AUDIT_SECRET,
                  'addStore 送出格式正確（action/name；通行碼由 mini 代轉時帶），實際：%s' % w)
            check(('audit', 'addStore') in getattr(mock, 'proxy_calls', []),
                  'addStore 走 /platform/proxy 代轉（2026-10-12），實際：%s' % getattr(mock, 'proxy_calls', []))

            # 改名
            pick_menu(page, 'st-01', '.store-rename')
            page.wait_for_selector('#store-rename-input', timeout=5000)
            page.fill('#store-rename-input', '測試新店竹北')
            page.click('.dialog .btn-primary')
            page.wait_for_selector('#store-list tr[data-store="st-01"] >> text=測試新店竹北', timeout=8000)
            w = mock.writes[-1]
            check(w.get('action') == 'renameStore' and w.get('store') == 'st-01' and w.get('name') == '測試新店竹北',
                  'renameStore 送出格式正確，實際：%s' % w)

            # 停用央廚
            pick_menu(page, 'ck', '.store-toggle')
            confirm_dialog(page)
            page.wait_for_selector('#store-list tr[data-store="ck"] .tag-danger', timeout=8000)
            check(True, '停用後央廚標「停用中」')
            w = mock.writes[-1]
            check(w.get('action') == 'setStoreStatus' and w.get('store') == 'ck' and w.get('status') == '停用',
                  'setStoreStatus 送出格式正確，實際：%s' % w)

            # 總覽：新店在、央廚不在
            page.locator('[data-role="view-nav"] .nav-item', has_text='總覽').click()
            page.wait_for_selector('#store-list', state='detached', timeout=8000)
            page.wait_for_selector('[data-role="view-content"] table.overview-grid tbody th >> text=測試新店竹北', timeout=8000)   # 2026-12-22：總覽改版後「本月不抽查」表單的下拉選項排在表格前面，不指定表格會先抓到隱藏的 <option>
            content = page.locator('[data-role="view-content"]').inner_text()
            check('測試新店竹北' in content and '央廚' not in content, '盤點總覽：有新店、沒有停用的央廚')

            # 營運稽核表也讀到新清單（共用快取已 invalidate）
            page.evaluate("() => { window.location.hash = '#/audit-ops/overview'; }")
            # 盤點抽查切走後保留在背景（2026-10-21），只在營運稽核自己的範圍裡找
            page.wait_for_selector('[data-keep="audit-ops"] >> text=測試新店竹北', timeout=8000)
            check(True, '營運稽核總覽也出現新店（改名後的名稱）')

            # 重新啟用
            page.evaluate("() => { window.location.hash = '#/audit-stock/stores'; }")
            page.wait_for_selector('#store-list tr[data-store="ck"] .au-dots', timeout=8000)
            pick_menu(page, 'ck', '.store-toggle')
            confirm_dialog(page)
            page.wait_for_function(
                "() => { const r = document.querySelector('#store-list tr[data-store=\"ck\"]');"
                " return r && !r.querySelector('.tag-danger'); }", timeout=8000)
            check(True, '重新啟用後央廚不再標停用中')
            page.screenshot(path=os.path.join(os.path.dirname(__file__), 'shots', 't7_stores.png'), full_page=True)

            check(page.locator('.store-rename').count() == 6, '每家店都有改名鈕')
            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            check(not errors, '頁面無 JS 錯誤：%s' % errors[:3])

            # 店長看不到
            page2 = browser.new_context(viewport={'width': 375, 'height': 800}).new_page()
            mock.install(page2)
            login(page2, base, 'lead')
            open_module(page2, 'audit-stock')  # 375 寬：功能頁的磚（電腦版才有首頁卡片）
            # 2026-12-23 手機：店長在盤點抽查只有「我的門市」一項 → 直接進去，沒有分頁列也沒有圖示頁
            page2.wait_for_function("() => location.hash === '#/audit-stock/my' && document.querySelector('[data-role=\"m-bar\"]').innerText.includes('盤點抽查')", timeout=8000)
            tabs2 = page2.locator('[data-role="view-nav"] .nav-item, [data-role="icon-item"]').all_inner_texts()
            check(tabs2 == [], '店長只有一項：沒有分頁列與圖示頁，實際：%s' % tabs2)
            check('門市管理' not in page2.inner_text('body'), '店長看不到「門市管理」')
            page2.evaluate("location.hash = '#/audit-stock/stores'")
            page2.wait_for_function("() => location.hash === '#/home'", timeout=8000)
            check(page2.locator('#store-list').count() == 0, '店長直打「門市管理」網址被擋回首頁')

            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
