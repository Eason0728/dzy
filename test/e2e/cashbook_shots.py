#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""收支管理新外觀截圖（2026-12-20）：用虛構的示範資料（示範一店、示範二店；項目、金額都是編的）截圖。
寬度 1384／390／320 × （有作廢、沒作廢）＋ 展開、搜尋與分段、月結鎖定、匯出 Excel、會計科目。
每張截圖前後都量 scrollWidth<=innerWidth（不橫向捲動），結果印出並寫進 shots.log。

用法：python3 test/e2e/cashbook_shots.py [輸出資料夾]
      預設輸出 ~/加盟名單平台/_brain_out/finui-1219/shots-cashbook/
全程 mock、零真實資料；埠 9183。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, start_server  # noqa: E402

PORT = 9183
KEEP = '[data-keep="cashbook"]'
OUT = os.path.abspath(os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else '~/加盟名單平台/_brain_out/finui-1219/shots-cashbook'))
PNG = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082')


def row(code, name, rid, date, kind, subject, item, amount, inv, seq, void=False):
    net = round(amount / 1.05) if inv else amount
    r = {'id': 'R%s%04d' % (code, rid), 'store': name, 'date': date, 'kind': kind, 'subject': subject, 'name': item, 'amount': amount,
         'hasInvoice': inv, 'net': net, 'tax': amount - net, 'seq': seq, 'photo': '', 'author': '示範填表人', 'createdAt': date + ' 09:30:00',
         'status': '作廢' if void else '正常', 'voidedAt': '', 'voidReason': '', 'voidedBy': ''}
    if void:
        r.update({'voidedAt': date + ' 18:00:00', 'voidReason': '重複登記（示範）', 'voidedBy': '示範會計'})
    return r


def dataset():
    s1, s2 = ('d1', '示範一店'), ('d2', '示範二店')
    plan = [  # (日, kind, 科目, 項目, 金額, 發票, 作廢)
        (1, '支出', '雜費', '示範外送費', 550, False, False), (1, '支出', '雜費', '示範小額採購', 620, False, False),
        (2, '支出', '備品耗材', '示範耗材行', 1780, True, False), (2, '支出', '食材', '示範菜行', 2720, True, False),
        (2, '支出', '運費', '示範外送費', 550, False, False), (2, '支出', '文具印刷', '示範文具店', 70, False, False),
        (2, '收入', '其他收入', '示範平台補貼', 1379, False, False), (2, '支出', '食材', '示範小額採購', 590, False, True),
        (3, '支出', '雜費', '示範小額採購', 576, False, False), (3, '支出', '員工福利', '示範聚餐', 914, False, False),
        (4, '支出', '水電', '示範電費', 12800, True, False), (5, '支出', '食材', '示範菜行', 3350, True, False)]
    rows = {'d1': [], 'd2': []}
    for i, (d, k, sub, it, amt, inv, vd) in enumerate(plan):
        rows['d1'].append(row(s1[0], s1[1], i + 1, '2026-12-%02d' % d, k, sub, it, amt, inv, i + 1, vd))
    for i, (d, k, sub, it, amt, inv, vd) in enumerate(plan):   # 上月：比較用（整體高一點，讓「比上月」是負的）
        rows['d1'].append(row(s1[0], s1[1], 100 + i, '2026-11-%02d' % (d + 1), k, sub, it, int(amt * 1.09), inv, i + 1, vd))
    for i, (d, k, sub, it, amt, inv, vd) in enumerate(plan):
        if not vd:
            rows['d2'].append(row(s2[0], s2[1], i + 1, '2026-12-%02d' % d, k, sub, it, amt + 30, inv, i + 1))
    locks = {'d1': {}, 'd2': {'2026-12': {'month': '2026-12', 'status': '鎖定', 'lockedAt': '2026-12-19 22:00:00', 'lockedBy': '示範會計', 'lockedVia': 'acct'},
                    '2026-11': {'month': '2026-11', 'status': '鎖定', 'lockedAt': '2026-11-30 22:00:00', 'lockedBy': '店長', 'lockedVia': 'store'}}}
    return {'y': 2026, 'm': 12, 'cur': '2026-12', 'last': '2026-11', 'months': ['2026-12', '2026-11'],
            'stores': [{'code': c, 'name': n} for c, n in (s1, s2)], 'rows': rows, 'locks': locks,
            'subjects': {'expenseSubjects': ['食材', '雜費', '備品耗材', '運費', '文具印刷', '員工福利', '水電'], 'incomeSubjects': ['其他收入']}}


def main():
    from playwright.sync_api import sync_playwright
    from dd_fin_cashbook import MockFin, fake_date_script
    os.makedirs(OUT, exist_ok=True)
    ds = dataset()
    httpd, base = start_server(PORT)
    mock = MockFin(base, ds)
    USERS['fin1'] = {'password': 'dd-pw', 'perms': ['platform.self', 'cashbook.write'], 'user': {'id': 'u-fin1', 'name': '示範會計', 'role': 'staff', 'node': ''}}
    log = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def open_page(w, hash_):
                ctx = browser.new_context(viewport={'width': w, 'height': 1150 if w > 640 else 1500}, device_scale_factor=1)
                pg = ctx.new_page()
                mock.install(pg)
                pg.route('https://example.test/**', lambda r: r.fulfill(status=200, content_type='image/png', body=PNG))
                pg.add_init_script(fake_date_script(2026, 12, 20))
                pg.goto(base + '/index.html' + hash_)
                pg.fill('#login-username', 'fin1')
                pg.fill('#login-password', USERS['fin1']['password'])
                pg.click('[data-role="submit"]')
                pg.wait_for_selector(KEEP + ' .cb-root, ' + KEEP + ' .card', state='attached', timeout=15000)
                return pg

            def pick(pg, store, month):
                pg.wait_for_selector(KEEP + ' [data-role="cb-store"]', timeout=10000)
                pg.select_option(KEEP + ' [data-role="cb-store"]', store)
                pg.select_option(KEEP + ' [data-role="cb-month"]', month)
                pg.wait_for_function("([s, m]) => { const t = document.querySelector('[data-keep=cashbook] [data-role=cb-table]'); return t && t.getAttribute('data-store') === s && t.getAttribute('data-month') === m; }", arg=[store, month], timeout=10000)
                pg.wait_for_timeout(900)   # 上月合計讀回來

            def shot(pg, name):
                sw = pg.evaluate('[document.documentElement.scrollWidth, innerWidth, document.body.scrollWidth]')
                ok = sw[0] <= sw[1] and sw[2] <= sw[1]
                log.append('%s  scrollWidth=%d body=%d innerWidth=%d  %s' % (name, sw[0], sw[2], sw[1], '不橫向捲動' if ok else '橫向捲動！'))
                pg.wait_for_selector('.toast', state='detached', timeout=8000) if pg.locator('.toast').count() else None
                pg.screenshot(path=os.path.join(OUT, name + '.png'))

            for w in (1384, 390, 320):
                pg = open_page(w, '#/cashbook/rows')
                pick(pg, 'd1', '2026-12')
                shot(pg, 'rows-void-%d' % w)
                pick(pg, 'd2', '2026-12')
                shot(pg, 'rows-novoid-%d' % w)
                pg.context.close()

            # 其餘情境：1384 與 390
            for w in (1384, 390):
                pg = open_page(w, '#/cashbook/rows')
                pick(pg, 'd1', '2026-12')
                pg.locator(KEEP + ' [data-role="cb-row"]').nth(2).click()
                pg.wait_for_selector(KEEP + ' [data-role="cb-detail"]')
                shot(pg, 'rows-expanded-%d' % w)
                pg.locator(KEEP + ' [data-role="cb-row"]').nth(2).click()
                pg.fill(KEEP + ' [data-role="cb-search"]', '菜行')
                pg.click(KEEP + ' [data-role="cb-seg"][data-kind="支出"]')
                pg.wait_for_timeout(200)
                shot(pg, 'rows-filtered-%d' % w)
                pg.context.close()
                for hash_, sel, name in (('#/cashbook/lock', '[data-role="cb-lock-table"]', 'lock'), ('#/cashbook/export', '[data-role="cb-export-btn"]', 'export'), ('#/cashbook/subjects', '[data-role="cb-sub-exp"]', 'subjects')):
                    pg = open_page(w, hash_)
                    pg.wait_for_selector(KEEP + ' ' + sel, timeout=10000)
                    pg.wait_for_timeout(300)
                    shot(pg, '%s-%d' % (name, w))
                    pg.context.close()
            browser.close()
    finally:
        httpd.shutdown()
    open(os.path.join(OUT, 'shots.log'), 'w', encoding='utf-8').write('\n'.join(log) + '\n')
    print('\n'.join(log))
    print('截圖：%s（%d 張）' % (OUT, len(log)))
    sys.exit(1 if any('橫向捲動！' in l for l in log) else 0)


if __name__ == '__main__':
    main()
