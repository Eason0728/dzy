#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""隨機整套資料 e2e：個人代墊（第二版核決表 adv-matrix.md §10、月底彙整 §3、費用歸屬單位 adv-cost-unit.md）。

每跑一次重抽：組織與空缺、部門總監指定（偶爾同一人兩關）、送件人、金額（2,000／5,000／10,000 兩側）、筆數、照片張數、費用歸屬單位、送單時刻。
① 單張（能替別單位代墊的人會選歸屬單位）→ 預覽／確認框逐關 → 逐關核准 → 「預計 M/10 匯款」→ 財務匯款（取消再標、匯出）。
② 同一人一次送 2～3 筆（再加一筆）→ 確認框逐筆逐關。③ 另一人送 → 退回 → 改金額重送 → 簽完。
④ 月底產生彙整清單 → 送件人看筆數、合計、各筆金額。最後掃過沒點到的按鈕（clickmap）。
預期值在 apv_flow_oracle.py，不呼叫系統的路線／金額函式。用法：E2E_SEED=123 python3 test/e2e/dd_apv_adv.py
"""
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from apv_flow_oracle import (ADV_AMOUNTS, SENDERS_ADV, Sim, adv_plan, amount_from, cost_units, make_body, money, month_end, ms,
                             remit_due, tpe)
from apv_list_helpers import close_panel, open_monthly, wait_list
from common import check, finish
from dd_apv_ui import Ui, the_seed, unit_text

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))


def new_body(ui, amount):
    ui.n += 1
    body = make_body(ui.rng, 'advance', amount, ui.t, 'A%d-%d' % (ui.seed, ui.n))
    body.pop('category_note', None)      # 自訂類別名稱另有固定測試，這裡只選固定類別
    return body


def open_form(ui, sender):
    page = ui.go(sender, 'approvals', 'submit')
    ui.cm.click(page, '[data-type="advance"]', '切到個人代墊', screen='送單')
    page.wait_for_selector('#f-amount, [data-role="adv-entry"]')
    return page


def cost_options(page, selector):
    return page.locator(selector).evaluate('e => [...e.options].map(o => o.value)')


def confirm_single(ui, page, amount, plan, cost, tag):
    send = '[data-role="send-btn"]'
    ui.cm.click(page, send, '送出', screen='送單')
    text = ui.dialog_text(page)
    check('金額 NT$ %s' % money(amount) in text, '%s 確認框金額 NT$ %s' % (tag, money(amount)))
    check(('費用歸屬單位：%s' % unit_text(cost)) in text if cost else '費用歸屬單位' not in text, '%s 確認框費用歸屬單位 %s' % (tag, cost))
    ui.route_lines(plan, page.locator('.dialog .dialog-body li').all_inner_texts(), tag + ' 確認框')
    ui.dbtn(page, '再檢查', '再檢查＝不送出')
    ui.cm.click(page, send, '送出', screen='送單')
    ui.dbtn(page, '確定送出', '確定送出')
    msg = ui.toast(page, '已送出')
    wait_list(page, 'mine')
    m = re.search(r'單號 (APV-[\d-]+)', msg)
    return m.group(1) if m else ''


def send_one(ui, slot, spec, tag, book):
    w = ui.w
    sender = w.emp(slot)
    amount = amount_from(ui.rng, spec)
    ui.tick()
    body = new_body(ui, amount)
    plan = adv_plan(w, sender, amount)
    page = open_form(ui, sender)
    page.fill('#f-amount', str(amount))
    page.fill('#f-date', body['spend_date'])
    page.select_option('#f-cat', body['category'])
    page.fill('#f-desc', body['desc'])
    allowed, cost = cost_units(w, sender), None
    if allowed:
        page.wait_for_selector('#f-cost', timeout=10000)
        own = w.by_emp(sender)['unit']
        got = sorted(v for v in cost_options(page, '#f-cost') if v and v != own)
        check(got == allowed, '%s 費用歸屬單位下拉＝%s（畫面 %s）' % (tag, allowed, got))
        cost = ui.rng.choice(allowed)
        page.select_option('#f-cost', cost)
        ui.cm.mark('#f-cost', '選費用歸屬單位')
    else:
        check(page.locator('#f-cost').count() == 0, '%s 這個職稱沒有費用歸屬單位欄' % tag)
    nfile = ui.rng.choice([1, 2, 3, 4])
    picker = page.locator('[data-role="photo-picker"]').first
    ui.add_photos(picker, nfile + 1)          # 多傳一張再移除
    ui.cm.click(page, '[data-role="photo-picker"] [data-remove="0"]', '移除照片', screen='送單')
    ui.wait_photos(picker, nfile)
    ui.cm.click(page, '[data-role="route-card"] [data-act="preview"]', '預覽簽核路線', screen='送單')
    ui.route_lines(plan, page.locator('.dialog .dialog-body li').all_inner_texts(), tag + ' 預覽')
    ui.dbtn(page, '知道了')
    fid = confirm_single(ui, page, amount, plan, cost, tag)
    check(fid != '', '%s 送出有單號' % tag)
    f = ui.br.form(fid)
    check(f['amount'] == amount and len(f['files']) == nfile, '%s 後端金額 %s、附件 %d 張' % (tag, f['amount'], len(f['files'])))
    check((f.get('cost_unit') or {}).get('unit') == cost, '%s 後端費用歸屬 %s' % (tag, f.get('cost_unit')))
    sim = Sim(plan)
    book[fid] = dict(sender=sender, amount=amount, t=ui.t, sim=sim, desc=body['desc'], cost=cost, body=body)
    return fid


def send_batch(ui, sender, k, tag, book):
    """再加一筆：k 張一起送"""
    w = ui.w
    ui.tick()
    page = open_form(ui, sender)
    items = []
    for i in range(k):
        amount = amount_from(ui.rng, ADV_AMOUNTS[(ui.seed + 3 * i + 2) % len(ADV_AMOUNTS)])
        items.append((amount, new_body(ui, amount), ui.rng.choice([1, 2])))
    page.fill('#f-amount', str(items[0][0]))
    page.fill('#f-date', items[0][1]['spend_date'])
    page.select_option('#f-cat', items[0][1]['category'])
    page.fill('#f-desc', items[0][1]['desc'])
    ui.add_photos(page.locator('[data-role="photo-picker"]').first, items[0][2])
    for _ in range(k - 1):
        ui.cm.click(page, '[data-act="add-entry"]', '再加一筆', screen='送單')
    entries = page.locator('[data-role="adv-entry"]')
    check(entries.count() == k, '%s 畫面有 %d 筆（%d）' % (tag, k, entries.count()))
    # 多按一筆再刪掉
    ui.cm.click(page, '[data-act="add-entry"]', '再加一筆', screen='送單')
    ui.cm.click(page, '[data-role="adv-entry"] >> nth=%d >> [data-act="del-entry"]' % k, '刪掉多的一筆', screen='送單')
    check(entries.count() == k, '%s 刪掉後回到 %d 筆（%d）' % (tag, k, entries.count()))
    for i, (amount, body, nfile) in enumerate(items):
        e = entries.nth(i)
        if i:
            e.locator('[data-bf="amount"]').fill(str(amount))
            e.locator('[data-bf="spend_date"]').fill(body['spend_date'])
            e.locator('[data-bf="category"]').select_option(body['category'])
            e.locator('[data-bf="desc"]').fill(body['desc'])
            ui.add_photos(e.locator('[data-role="entry-photo"]'), nfile)
    total_before = len(ui.br.call('rows', sheet='apv_forms')['data'])
    ui.cm.click(page, '[data-role="send-btn"]', '送出', screen='送單')
    page.wait_for_selector('[data-role="confirm-entry"]', timeout=15000)
    lines = page.locator('[data-role="confirm-entry"]').all_inner_texts()
    check(len(lines) == k, '%s 確認框 %d 筆（%d）' % (tag, k, len(lines)))
    for (amount, body, _n), line in zip(items, lines):
        plan = adv_plan(w, sender, amount)
        check('NT$ %s' % money(amount) in line, '%s 確認框金額 NT$ %s：%s' % (tag, money(amount), line))
        for g in plan:
            if g['auto'] is None and g['cands']:
                check(g['label'] in line, '%s 確認框 %s 元要經過 %s：%s' % (tag, money(amount), g['label'], line))
    ui.dbtn(page, '再檢查', '再檢查＝不送出')
    check(len(ui.br.call('rows', sheet='apv_forms')['data']) == total_before, '%s 再檢查沒有建單' % tag)
    ui.cm.click(page, '[data-role="send-btn"]', '送出', screen='送單')
    ui.dbtn(page, '確定送出', '確定送出')
    ui.toast(page, '已送出 %d 張單' % k)
    rows = ui.br.call('rows', sheet='apv_forms')['data']
    for amount, body, nfile in items:
        hit = [r for r in rows if body['desc'] in r['body_json']]
        check(len(hit) == 1 and int(hit[0]['amount']) == amount, '%s 「%s」建一張、金額 %s' % (tag, body['desc'], amount))
        if hit:
            book[hit[0]['id']] = dict(sender=sender, amount=amount, t=ui.t, sim=Sim(adv_plan(w, sender, amount)), desc=body['desc'], cost=None, body=body)


def approve_all(ui, fid, rec, tag):
    guard = 0
    while rec['sim'].status == 'signing' and guard < 8:
        guard += 1
        ui.approve(fid, rec['sim'], rec['amount'], tag, matrix=True)
    check(ui.br.form(fid)['status'] == rec['sim'].status, '%s 簽完狀態＝%s（後端 %s）' % (tag, rec['sim'].status, ui.br.form(fid)['status']))


def check_due(ui, fid, rec, tag):
    page, row = ui.mine_row(rec['sender'], fid, rec['sim'], rec['amount'], tag)
    if rec['cost']:
        check(row.locator('[data-role="cost-unit"]').inner_text() == '替 %s 代墊' % unit_text(rec['cost']), '%s 清單「替…代墊」' % tag)
    if rec['sim'].status != 'handling':
        return
    due = remit_due(rec['t'])
    want = '預計 %d/%d 匯款' % (int(due[5:7]), int(due[8:]))
    loc = row.locator('[data-role="apv-due"]')
    check(loc.count() == 1 and loc.inner_text() == want, '%s 清單顯示「%s」' % (tag, want))


def main():
    seed = the_seed()
    with sync_playwright() as pw:
        ui = Ui(pw, seed, PORT)
        w, rng = ui.w, ui.rng
        order = [s for s in SENDERS_ADV if w.emp(s)]
        order = order[seed % len(order):] + order[:seed % len(order)]
        ok = [s for s in order if all(Sim(adv_plan(w, w.emp(s), x)).status == 'signing' for x in (1, 4000, 8000, 20000))]
        eligible = [s for s in ok if cost_units(w, w.emp(s))]
        a = eligible[0] if eligible and seed % 3 else ok[0]
        b = ok[len(ok) // 2]
        many = eligible[-1]           # 「再加一筆」只有能替別單位代墊的人有
        print('空缺=%s 部門總監指定=%s 送件人=%s／多筆 %s／退回 %s' % (sorted(w.vac), w.heads, a, many, b))
        book = {}

        # ① 單張
        fid = send_one(ui, a, ADV_AMOUNTS[seed % len(ADV_AMOUNTS)], '①', book)
        ui.mine_row(book[fid]['sender'], fid, book[fid]['sim'], book[fid]['amount'], '① 送出後')
        approve_all(ui, fid, book[fid], '①')
        check_due(ui, fid, book[fid], '① 簽完')
        if book[fid]['sim'].status == 'handling':
            rec = book[fid]
            ui.remit_flow(fid, rec['cost'] or w.by_emp(rec['sender'])['unit'], rec['amount'], rec['desc'], '①', unmark=True)

        # ② 同一人一次送多筆
        send_batch(ui, w.emp(many), 2 + seed % 2, '②', book)

        # ③ 退回 → 重送
        fid3 = send_one(ui, b, ADV_AMOUNTS[(seed + 5) % len(ADV_AMOUNTS)], '③', book)
        rec = book[fid3]
        note = '測試退回 %d' % rng.randint(100, 999)
        ui.approve(fid3, rec['sim'], rec['amount'], '③', matrix=True, decision='reject', note=note)
        page, row = ui.mine_row(rec['sender'], fid3, rec['sim'], rec['amount'], '③ 被退回', status='rejected')
        check(note in row.locator('[data-role="reject-note"]').inner_text(), '③ 清單看得到退回原因')
        ui.open_row(page, fid3)
        ui.foot(page, 'resubmit', '改完再送')
        page.wait_for_selector('[data-role="resub-head"]', timeout=10000)
        check(page.input_value('#f-amount') == str(rec['amount']), '③ 重送頁帶入原金額')
        new_amount = amount_from(rng, ADV_AMOUNTS[(seed + 9) % len(ADV_AMOUNTS)])
        page.fill('#f-amount', str(new_amount))
        page.wait_for_timeout(800)        # 舊照片帶入是非同步的
        if not page.locator('[data-role="photo-picker"] .apv-thumb').count():
            ui.add_photos(page.locator('[data-role="photo-picker"]').first, 1)
        ui.tick(ui.t + rng.choice([3600 * 1000, 9 * 86400000]))
        plan = adv_plan(w, rec['sender'], new_amount)
        confirm_single(ui, page, new_amount, plan, rec['cost'], '③ 重送')
        f = ui.br.form(fid3)
        check(f['rev'] == 2 and f['amount'] == new_amount, '③ 重送後第 2 版、金額 %s（後端 rev=%s %s）' % (new_amount, f['rev'], f['amount']))
        rec.update(amount=new_amount, sim=Sim(plan), t=ui.t)
        approve_all(ui, fid3, rec, '③ 重送')
        check_due(ui, fid3, rec, '③ 簽完')

        # ④ 月底彙整
        sender = w.emp(many)
        y, m = tpe(ui.t).year, tpe(ui.t).month
        cutoff = ms(y, m, month_end(y, m), 23, 59)
        ui.tick(cutoff)
        res = ui.br.call('monthly', when=None)
        check(res.get('ok'), '④ 產生彙整清單 %s' % res)
        mine = {k: v for k, v in book.items() if v['sender'] == sender}
        counted = {k: v for k, v in mine.items() if ui.br.form(k)['status'] in ('signing', 'handling', 'done', 'exception')}
        total = sum(v['amount'] for v in counted.values())
        lid = 'ADM-%04d%02d-%s' % (y, m, sender)
        page = ui.go(sender, 'approvals', 'mine')
        page.wait_for_selector('[data-role="apv-monthly-card"][data-id="%s"]' % lid, timeout=15000)
        ui.cm.scan(page, '我的單')
        pn = open_monthly(page, lid)
        text = pn.locator('[data-role="monthly-total"]').inner_text()
        check(text.startswith('共 %d 筆，合計 NT$ %s' % (len(counted), money(total))), '④ 彙整清單 %d 筆 NT$ %s：%s' % (len(counted), money(total), text))
        got = sorted(pn.locator('[data-role="monthly-item-amount"]').all_inner_texts())
        check(got == sorted('NT$ %s' % money(v['amount']) for v in counted.values()), '④ 各筆金額：%s' % got)
        close_panel(page)

        # 覆蓋稽核：送單、我的單、待我簽
        def back(view):
            def f():
                ui.close_extra(page)
                nav = page.locator('[data-role="view-nav"] .nav-item[data-view="%s"]' % view)
                if not nav.count():
                    ui.go(sender, 'approvals', view)
                else:
                    close_panel(page)
                    nav.first.click()
                if view == 'submit':
                    page.wait_for_selector('[data-role="apv-submit"]')
                    page.locator('[data-type="advance"]').click()
                    page.wait_for_selector('#f-amount, [data-role="adv-entry"]')
                else:
                    wait_list(page, view)
                    rows = page.locator('[data-role="apv-card"]')
                    if rows.count():             # 開著一張面板掃：面板上的鈕也要點得到
                        rows.first.click()
                        page.wait_for_selector('[data-role="apv-panel"][data-open="1"] [data-role="detail-body"]')
            return f

        for view, name in (('submit', '送單'), ('mine', '我的單'), ('sign', '待我簽')):
            ui.go(sender, 'approvals', view)
            ui.sweep(page, name, back(view))
        ui.finish_checks()
        ui.close()
    finish()


if __name__ == '__main__':
    main()
