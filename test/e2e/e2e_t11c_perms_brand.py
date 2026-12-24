#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ⑪c：權限設定「規則限定品牌」（2026-12-25；docs/permissions/spec.md 13.4）。全部代稱、全程 mock 後端、零真實網路。

假後端沿用 e2e_t11_perms.py 的 Mock11，另外在 permMapGet 回 brands、放一條不分品牌的總監調撥規則與一條「限墨竹亭」的總監收支規則。
① 左側清單：限品牌的身分排在該職稱下面（「總監（限墨竹亭）」）；不分品牌的身分有「適用品牌」下拉、總部身分沒有
② 選「麻的小辛辣」→ 身分換成限小辛辣、清單多一列；開調撥管理、再回「不分品牌」關調撥管理 → 儲存送出的內容＝新增 brand:mala 的規則＋停用不分品牌那條
③ 我的資料「我能用的功能」：限定品牌的來源寫「因為職稱：總監（限墨竹亭）」
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import SHOTS, USERS, check, finish, start_server
from e2e_t11_perms import Mock11, DEFAULT_RULES

from playwright.sync_api import sync_playwright

PORT = 8869
BRANDS = [{'code': 'mzt', 'name': '墨竹亭'}, {'code': 'mala', 'name': '麻的小辛辣'}, {'code': 'yiwu', 'name': '一悟燒肉'}]


class MockBrand(Mock11):
    def __init__(self, base):
        super().__init__(base)
        self.inited = True
        self.rules = [{'rule_id': 'R%03d' % (i + 1), 'ladder': a, 'dept': b, 'title': c, 'perm': d} for i, (a, b, c, d) in enumerate(DEFAULT_RULES)]
        self.rules.append({'rule_id': 'R151', 'ladder': 'office', 'dept': '', 'title': 'odir', 'perm': 'transfer.write'})
        self.rules.append({'rule_id': 'R180', 'ladder': 'office', 'dept': 'brand:mzt', 'title': 'odir', 'perm': 'cashbook.write'})
        self.my['DZY902'] = {'enabled': True, 'audit_scope': 'none', 'items': [
            {'perm': 'cashbook.write', 'name_zh': '收支管理', 'source': 'title', 'rule_id': 'R180', 'brand': 'mzt', 'brand_name': '墨竹亭'}]}

    def perm_action(self, action, body):
        r = super().perm_action(action, body)
        if action == 'permMapGet' and r.get('ok') and r['data'].get('inited'):
            r['data']['brands'] = list(BRANDS)
        if action == 'permMapSave' and r.get('ok') and not (body.get('payload') or {}).get('preview'):
            rem = set((body.get('payload') or {}).get('remove') or [])
            self.rules = [x for x in self.rules if x['rule_id'] not in rem]
        return r


def main():
    httpd, base = start_server(PORT)
    mock = MockBrand(base)
    os.makedirs(SHOTS, exist_ok=True)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def open_as(user, route):
                pg = browser.new_context(viewport={'width': 1280, 'height': 900}).new_page()
                mock.install(pg)
                pg.goto(base + '/index.html')
                pg.fill('#login-username', user)
                pg.fill('#login-password', USERS[user]['password'])
                pg.click('[data-role="submit"]')
                pg.wait_for_selector('[data-role="module-card"]', state='attached', timeout=10000)
                pg.evaluate("(r) => { window.location.hash = r; }", route)
                return pg

            def keys(pg):
                return pg.locator('[data-role="role-list"] [data-act="pick"]').evaluate_all('els => els.map(e => e.dataset.key)')

            # ============ ① 清單與下拉 ============
            ad = open_as('admin', '/perms/map')
            ad.wait_for_selector('[data-role="perm-map"] [data-role="feature-row"]')
            ks = keys(ad)
            check('office|brand:mzt|odir' in ks and ks.index('office|brand:mzt|odir') == ks.index('office||odir') + 1,
                  '★限墨竹亭的總監排在「總監」下面：%s' % ks)
            txt = ad.inner_text('[data-key="office|brand:mzt|odir"]')
            check('限墨竹亭' in txt, '清單看得出限定品牌：%s' % txt.replace('\n', ' '))
            check(not any(k.startswith('office|brand:mala') for k in ks), '沒有規則的品牌身分不列')
            ad.click('[data-key="office||odir"]')
            ad.wait_for_selector('[data-role="brand-select"]')
            check(ad.input_value('[data-role="brand-select"]') == '', '不分品牌的身分：下拉是「不分品牌」')
            opts = ad.locator('[data-role="brand-select"] option').all_inner_texts()
            check(opts == ['不分品牌', '墨竹亭', '麻的小辛辣', '一悟燒肉'], '下拉選項：%s' % opts)
            ad.click('[data-key="hq|hr|*"]')
            check(ad.locator('[data-role="brand-select"]').count() == 0, '總部身分沒有「適用品牌」')
            ad.click('[data-key="office|brand:mzt|odir"]')
            ad.wait_for_selector('[data-role="brand-select"]')
            check(ad.input_value('[data-role="brand-select"]') == 'mzt', '限墨竹亭的身分：下拉選在墨竹亭')
            on = ad.get_attribute('[data-role="feature-row"][data-perm="cashbook.write"] [data-act="toggle"]', 'aria-checked')
            also = ad.inner_text('[data-role="feature-row"][data-perm="transfer.write"]')
            check(on == 'true' and '也從' in also, '限墨竹亭：收支管理開著；調撥管理顯示「也從『總監』拿到」：%s' % also.replace('\n', ' '))

            # ============ ② 改成小辛辣、開調撥；回不分品牌關調撥；儲存 ============
            ad.select_option('[data-role="brand-select"]', 'mala')
            ad.wait_for_function("() => document.querySelector('[data-role=\"role-name\"]').textContent.indexOf('限麻的小辛辣') !== -1")
            check('office|brand:mala|odir' in keys(ad), '選小辛辣後清單多一列「限麻的小辛辣」')
            ad.click('[data-role="feature-row"][data-perm="transfer.write"] [data-act="toggle"]')
            ad.select_option('[data-role="brand-select"]', '')
            ad.wait_for_function("() => document.querySelector('[data-role=\"role-name\"]').textContent.indexOf('限') === -1")
            ad.click('[data-role="feature-row"][data-perm="transfer.write"] [data-act="toggle"]')
            check('office|brand:mala|odir' in keys(ad), '有未儲存變更的品牌身分留在清單上')
            ad.screenshot(path=os.path.join(SHOTS, 'perms-brand-map.png'), full_page=True)
            ad.click('[data-act="save"]')
            ad.wait_for_selector('[data-role="preview-body"]')
            ad.click('.dialog-actions button:has-text("確認儲存")')
            ad.wait_for_selector('.toast:has-text("已儲存")', timeout=5000)
            final = [s for s in mock.map_saves if not s.get('preview')][-1]
            check(final.get('add') == [{'ladder': 'office', 'dept': 'brand:mala', 'title': 'odir', 'perm': 'transfer.write'}] and final.get('remove') == ['R151'],
                  '★送出：新增「限小辛辣」調撥規則、停用不分品牌那條：%s' % final)
            ad.wait_for_selector('[data-key="office|brand:mala|odir"]')
            check('限麻的小辛辣' in ad.inner_text('[data-key="office|brand:mala|odir"]'), '重新載入後「限麻的小辛辣」留在清單')

            # ============ ③ 我的資料 ============
            sv = open_as('DZY902', '#/me/profile')
            sv.wait_for_selector('[data-role="my-perms"]')
            blk = sv.inner_text('[data-role="my-perms"]')
            check('因為職稱：' in blk and '（限墨竹亭）' in blk, '★我能用的功能：來源寫「限墨竹亭」：%s' % blk.replace('\n', ' '))
            browser.close()
        check(mock.leaked == [], '真實網路零流出：%s' % mock.leaked)
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
