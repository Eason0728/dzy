#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""收支管理改外觀：新舊「送出的請求」比對（2026-12-20，財務三功能改外觀 #2）。

只改畫面、不准改送出的請求。這支用固定資料（不隨機）、固定假日期（2026-12-20）把一套操作走一遍：
切月份、切店別、作廢（先取消再確定）、匯出、月結鎖定／解鎖、會計科目儲存；
把瀏覽器真正送到 /platform/proxy 的每一個請求（ns、action、payload、body 欄位名）記下來。

兩種用法：
  python3 test/e2e/cashbook_requests.py                    → 跑目前這份程式，跟下面 GOLDEN（改版前 origin/main 錄下來的）比
  python3 test/e2e/cashbook_requests.py --root <另一份 dzy>   → 對另一份（例如改版前的 worktree）重跑並印出實際送出的請求；
                                                              加 --record 會改印可貼回 GOLDEN 的 JSON
  python3 test/e2e/cashbook_requests.py --compare <改版前 dzy>  → 兩份各跑一次、當場比（不靠 GOLDEN）

唯一允許的差別（spec 第 10 點）：收支明細每次讀完某店某月，會多讀「同一家店的上個月」adminList 一次（為了摘要的「比上月」）。
比對時只丟掉這種「緊跟在同店本月讀取後、月份＝上個月」的 adminList；其餘必須逐筆、逐欄位相同。
全程 mock，零真實資料；埠 9182。
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import USERS, check, finish, start_server  # noqa: E402

PORT = 9182
KEEP = '[data-keep="cashbook"]'
PNG = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082')


def _row(code, name, rid, date, kind, subject, item, amount, inv, seq, status='正常', photo=''):
    net = round(amount / 1.05) if inv else amount
    r = {'id': 'R%s%04d' % (code, rid), 'store': name, 'date': date, 'kind': kind, 'subject': subject, 'name': item, 'amount': amount,
         'hasInvoice': inv, 'net': net, 'tax': amount - net, 'seq': seq, 'photo': photo, 'author': '店長',
         'createdAt': date + ' 09:00:00', 'status': status, 'voidedAt': '', 'voidReason': '', 'voidedBy': ''}
    if status == '作廢':
        r.update({'voidedAt': date + ' 18:00:00', 'voidReason': '重複登記', 'voidedBy': '會計乙（ACC）（管理系統）'})
    return r


def dataset():
    gf, mc = ('gf', '新竹光復'), ('mc', '台中美村')
    rows = {'gf': [], 'mc': []}
    n = 0
    for mo, days in (('2026-12', (1, 2, 2, 5)), ('2026-11', (3, 3, 9)), ('2026-10', (7, 20))):
        for i, d in enumerate(days):
            n += 1
            kind = '收入' if i == 1 else '支出'
            rows['gf'].append(_row(gf[0], gf[1], n, '%s-%02d' % (mo, d), kind, '其他收入' if kind == '收入' else '食材', '品項%d' % n, 100 * (n + 1), i % 2 == 0, i + 1,
                                   '作廢' if (mo == '2026-11' and i == 2) else '正常', 'https://example.test/p/%d.jpg' % n if i == 0 else ''))
    rows['mc'].append(_row(mc[0], mc[1], 900, '2026-10-02', '支出', '雜支', '垃圾袋', 120, False, 1))
    rows['mc'].append(_row(mc[0], mc[1], 901, '2026-12-03', '支出', '食材', '豆干', 300, False, 1))
    locks = {'gf': {'2026-11': {'month': '2026-11', 'status': '鎖定', 'lockedAt': '2026-11-28 22:00:00', 'lockedBy': '會計乙（ACC）（管理系統）', 'lockedVia': 'acct'}},
             'mc': {'2026-10': {'month': '2026-10', 'status': '鎖定', 'lockedAt': '2026-10-28 22:00:00', 'lockedBy': '店長', 'lockedVia': 'store'}}}
    return {'y': 2026, 'm': 12, 'cur': '2026-12', 'last': '2026-11', 'months': ['2026-12', '2026-11', '2026-10'],
            'stores': [{'code': c, 'name': nm} for c, nm in (gf, mc)], 'rows': rows, 'locks': locks,
            'subjects': {'expenseSubjects': ['食材', '雜支', '人事'], 'incomeSubjects': ['其他收入']}}


def prev_month(m):
    y, mo = int(m[:4]), int(m[5:])
    return '%04d-%02d' % ((y - 1, 12) if mo == 1 else (y, mo - 1))


def run_scenario(root):
    """對 root 這份 dzy 跑一遍；回 [{ns, action, payload, keys}…]（瀏覽器實際送到 /platform/proxy 的請求，依送出順序）"""
    from playwright.sync_api import sync_playwright
    from dd_fin_cashbook import MockFin, fake_date_script
    common.ROOT = root
    ds = dataset()
    httpd, base = start_server(PORT)
    mock = MockFin(base, ds)
    USERS['fin1'] = {'password': 'dd-pw', 'perms': ['platform.self', 'cashbook.write'], 'user': {'id': 'u-fin1', 'name': '會計甲', 'role': 'staff', 'node': ''}}
    sent = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
            pg = ctx.new_page()
            mock.install(pg)
            pg.route('https://example.test/**', lambda r: r.fulfill(status=200, content_type='image/png', body=PNG))

            def on_req(req):
                if req.url.endswith('/platform/proxy') and req.method == 'POST':
                    try:
                        b = json.loads(req.post_data or '{}')
                    except Exception:
                        b = {}
                    if b.get('ns') == 'cashbook':
                        sent.append({'ns': b.get('ns'), 'action': b.get('action'), 'payload': b.get('payload'), 'keys': sorted(b.keys())})
            pg.on('request', on_req)
            pg.add_init_script(fake_date_script(2026, 12, 20))
            pg.goto(base + '/index.html')
            pg.fill('#login-username', 'fin1')
            pg.fill('#login-password', USERS['fin1']['password'])
            pg.click('[data-role="submit"]')
            pg.wait_for_selector('[data-role="module-card"], ' + KEEP, state='attached', timeout=10000)
            pg.click('[data-role="nav-desktop"] [data-nav="cashbook"]')
            pg.wait_for_selector(KEEP + ' [data-role="cb-row"]', timeout=10000)

            def settle(store, month, tries=100):
                """等這家店這個月的 adminList 送出；再給畫面（含新版上月那一讀）一點時間"""
                for _ in range(tries):
                    if any(c[0] == 'adminList' and c[1] == {'store': store, 'month': month} for c in mock.cb_calls[mark[0]:]):
                        break
                    pg.wait_for_timeout(100)
                pg.wait_for_timeout(700)
                mark[0] = len(mock.cb_calls)

            mark = [len(mock.cb_calls)]
            pg.wait_for_timeout(900)
            mark[0] = len(mock.cb_calls)
            # 切月份、切店別
            for store, month in (('gf', '2026-11'), ('gf', '2026-10'), ('mc', '2026-10'), ('mc', '2026-12'), ('gf', '2026-12')):
                if pg.locator(KEEP + ' [data-role="cb-store"]').input_value() != store:
                    pg.select_option(KEEP + ' [data-role="cb-store"]', store)
                    settle(store, pg.locator(KEEP + ' [data-role="cb-month"]').input_value())
                if pg.locator(KEEP + ' [data-role="cb-month"]').input_value() != month:
                    pg.select_option(KEEP + ' [data-role="cb-month"]', month)
                    settle(store, month)
            # 展開、收合（不送請求）
            first = pg.locator(KEEP + ' [data-role="cb-row"]').first
            first.click()
            pg.wait_for_selector(KEEP + ' [data-role="cb-detail"]')
            first.click()
            # 作廢：取消一次（不送）、確定一次
            rid = next(r['id'] for r in ds['rows']['gf'] if r['date'].startswith('2026-12') and r['status'] != '作廢')
            row = pg.locator(KEEP + ' [data-role="cb-row"][data-id="%s"]' % rid)
            row.click()
            pg.wait_for_selector(KEEP + ' [data-act="void"]')
            pg.click(KEEP + ' [data-act="void"]')
            pg.wait_for_selector('.dialog [data-role="cb-void-reason"]')
            pg.click('.dialog .btn-secondary')
            pg.wait_for_selector('.dialog', state='detached')
            pg.click(KEEP + ' [data-act="void"]')
            pg.wait_for_selector('.dialog [data-role="cb-void-reason"]')
            pg.fill('.dialog [data-role="cb-void-reason"]', '金額打錯重登')
            pg.click('.dialog .btn-danger')
            pg.wait_for_selector('.toast:has-text("已作廢")', timeout=10000)
            pg.wait_for_timeout(900)
            # 匯出
            pg.locator('[data-role="view-nav"] .nav-item', has_text='匯出 Excel').click()
            pg.wait_for_selector(KEEP + ' [data-role="cb-export-btn"]')
            pg.select_option(KEEP + ' [data-role="cb-month"]', '2026-11')
            with pg.expect_download(timeout=15000):
                pg.click(KEEP + ' [data-role="cb-export-btn"]')
            pg.wait_for_selector(KEEP + ' [data-role="cb-msg"]:has-text("已匯出")')
            # 月結鎖定：鎖一個未鎖的月、解鎖會計鎖的月（兩次確認）
            pg.locator('[data-role="view-nav"] .nav-item', has_text='月結鎖定').click()
            pg.wait_for_selector(KEEP + ' [data-role="cb-lock-table"]')
            pg.click(KEEP + ' [data-role="cb-lock-row"][data-month="2026-10"] [data-act="lock"]')
            pg.wait_for_selector('.dialog'); pg.click('.dialog .btn-primary')
            pg.wait_for_selector(KEEP + ' [data-role="cb-lock-row"][data-month="2026-10"][data-kind="acct"]')
            pg.click(KEEP + ' [data-role="cb-lock-row"][data-month="2026-11"] [data-act="unlock"]')
            pg.wait_for_selector('.dialog'); pg.click('.dialog .btn-primary')
            pg.wait_for_selector('.dialog:has-text("再確認一次")'); pg.click('.dialog .btn-primary')
            pg.wait_for_selector(KEEP + ' [data-role="cb-lock-row"][data-month="2026-11"][data-kind="none"]')
            # 會計科目
            pg.locator('[data-role="view-nav"] .nav-item', has_text='會計科目').click()
            pg.wait_for_selector(KEEP + ' [data-role="cb-sub-exp"]')
            pg.fill(KEEP + ' [data-role="cb-sub-exp"]', '食材\n雜支\n人事\n水電')
            pg.click(KEEP + ' [data-role="cb-sub-save"]')
            pg.wait_for_selector('.dialog [data-role="cb-sub-diff"]'); pg.click('.dialog .btn-primary')
            pg.wait_for_selector('.toast:has-text("已儲存")')
            pg.wait_for_timeout(500)
            browser.close()
        leaked = mock.cb_leaked
    finally:
        httpd.shutdown()
    return sent, leaked


def strip_prev_reads(reqs):
    """丟掉新版多讀的「上月」。規則照畫面的做法：收支明細每讀一次「某店某月」，若上月合計還沒讀過（只記最近一次讀的那一店那一月），
    緊接著會多讀同店上個月的 adminList 一次；同一店同一月重讀（例如作廢後重畫）不再讀。回 (留下的, 丟掉的)"""
    kept, dropped, pending, last_prev = [], [], None, None
    for r in reqs:
        if r['action'] == 'adminList':
            p = r['payload'] or {}
            key = (p.get('store'), p.get('month'))
            if pending and key == pending:
                dropped.append(r)
                last_prev = pending
                pending = None
                continue
            want = (p.get('store'), prev_month(p.get('month', '')))
            pending = None if want == last_prev else want
        else:
            pending = None
        kept.append(r)
    return kept, dropped


# 改版前（origin/main 17a8b82）實際錄下來的請求（--root <改版前 worktree> --record 產生；月份、店別、id 都是固定資料）
GOLDEN = json.loads(r'''[
{"ns": "cashbook", "action": "adminStores", "payload": {}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "gf", "month": "2026-12"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "gf", "month": "2026-11"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "gf", "month": "2026-10"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "mc", "month": "2026-10"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "mc", "month": "2026-12"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "gf", "month": "2026-12"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminVoid", "payload": {"store": "gf", "id": "Rgf0001", "reason": "金額打錯重登"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "gf", "month": "2026-12"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminList", "payload": {"store": "gf", "month": "2026-11"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminLocks", "payload": {"store": "gf"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminLock", "payload": {"store": "gf", "month": "2026-10"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminLocks", "payload": {"store": "gf"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminUnlock", "payload": {"store": "gf", "month": "2026-11"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminLocks", "payload": {"store": "gf"}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminGet", "payload": {}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminSave", "payload": {"expenseSubjects": ["食材", "雜支", "人事", "水電"], "incomeSubjects": ["其他收入"]}, "keys": ["action", "ns", "payload", "token"]},
{"ns": "cashbook", "action": "adminGet", "payload": {}, "keys": ["action", "ns", "payload", "token"]}
]''')


def brief(reqs):
    return [(r['action'], json.dumps(r['payload'], ensure_ascii=False, sort_keys=True)) for r in reqs]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default=None, help='要跑的 dzy 資料夾（預設＝這支檔所在的 repo）')
    ap.add_argument('--record', action='store_true', help='印出可貼回 GOLDEN 的 JSON，不比對')
    ap.add_argument('--compare', default=None, help='改版前的 dzy 資料夾：兩份各跑一次、當場比')
    a = ap.parse_args()
    here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    root = os.path.abspath(a.root) if a.root else here
    sent, leaked = run_scenario(root)
    if a.record:
        print(json.dumps(sent, ensure_ascii=False))
        return
    if a.root and not a.compare:
        print('實際送出 %d 個請求：' % len(sent))
        for act, pl in brief(sent):
            print('  %s %s' % (act, pl))
        return
    if a.compare:
        base_sent, base_leaked = run_scenario(os.path.abspath(a.compare))
        want = base_sent   # 改版前沒有上月那一讀，不丟任何請求
        print('改版前（%s）送出 %d 個請求' % (a.compare, len(want)))
    else:
        want = GOLDEN
    kept, dropped = strip_prev_reads(sent)
    check(len(want) > 15, '基準請求不是空的（%d 個）' % len(want))
    check(brief(kept) == brief(want), '新版送出的請求（扣掉多讀的上月）與改版前逐筆相同：%d 個' % len(want)
          + ('' if brief(kept) == brief(want) else '；首個差異 %s' % (next(((x, y) for x, y in zip(brief(kept) + [None], brief(want) + [None]) if x != y), None),)))
    check([r['keys'] for r in kept] == [r['keys'] for r in want], '每個請求的 body 欄位名單相同（沒有多帶欄位）')
    check([r['ns'] for r in sent] == ['cashbook'] * len(sent), '全部走 ns=cashbook 代轉')
    forbidden = {'operator', 'adminKey', 'admin_key', 'newStorePass', 'newAdminPass', 'code', 'pass', 'pin', 'password'}
    check(not any(forbidden & set((r['payload'] or {}).keys()) for r in sent) and not leaked, 'payload 沒有 operator／金鑰／通行碼欄位')
    check(all(d['action'] == 'adminList' and set(d['payload'].keys()) == {'store', 'month'} for d in dropped), '多出來的請求只有 adminList{store,month}（唯讀）：%d 個' % len(dropped))
    writes = [r['action'] for r in sent if r['action'] in ('adminVoid', 'adminLock', 'adminUnlock', 'adminSave')]
    check(writes == ['adminVoid', 'adminLock', 'adminUnlock', 'adminSave'], '寫入請求只有四個且順序相同（作廢、鎖定、解鎖、科目儲存）：%s' % writes)
    finish()


if __name__ == '__main__':
    main()
