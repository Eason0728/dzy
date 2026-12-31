#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""隨機整套資料 e2e：單位請款固定三關（docs/approvals/spec.md §18）。

每跑一次重抽：組織與空缺、單位會計名單（0／1／2 位、財務部主管兼任）、送件人、金額（各級距兩側）、照片張數、希望付款日、送單時刻。
① 送件人送單（預覽、確認框逐關比對）→ 各關簽核人登入核准（面板逐關比對）→ 財務匯款（取消已匯款再標一次、匯出）。
② 另一人送單 → 第一關退回 → 送件人看原因、改金額重送 → 簽完。
③ 第三人送單 → 撤回。④ 這個世界裡若有人送單會找不到簽核人，送一張看狀態文字。
最後把各畫面沒點到的按鈕掃過（clickmap）。預期值在 apv_flow_oracle.py，不呼叫系統的路線／金額函式。
用法：E2E_SEED=123 python3 test/e2e/dd_apv_unitpay.py
"""
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from apv_flow_oracle import SENDERS_UP, UP_AMOUNTS, Sim, amount_from, make_body, money, unitpay_plan
from apv_list_helpers import close_panel, wait_list
from common import check, finish
from dd_apv_ui import TINY_JPEG, Ui, the_seed

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))


def fill(page, body):
    page.fill('#f-amount', str(body['amount']))
    page.fill('#f-pdate', body['pay_date'])
    page.select_option('#f-cat', body['category'])
    page.fill('#f-vname', body['vendor_name'])
    page.fill('#f-desc', body['desc'])


def confirm_send(ui, page, sender, amount, plan, tag, resubmit=False):
    """按送出 → 確認框逐關比對 → 再檢查一次 → 確定送出。回單號（重送回 ''）"""
    send = '[data-role="send-btn"]'
    ui.cm.click(page, send, '送出', screen='送單')
    text = ui.dialog_text(page)
    check('金額 NT$ %s' % money(amount) in text, '%s 確認框金額 NT$ %s：%s' % (tag, money(amount), text.splitlines()[:1]))
    ui.route_lines(plan, page.locator('.dialog .dialog-body li').all_inner_texts(), tag + ' 確認框')
    ui.dbtn(page, '再檢查', '再檢查＝不送出')
    ui.cm.click(page, send, '送出', screen='送單')
    ui.dbtn(page, '確定送出', '確定送出')
    msg = ui.toast(page, '已送出')
    wait_list(page, 'mine')
    m = re.search(r'單號 (APV-[\d-]+)', msg)
    return m.group(1) if m else ''


def send_new(ui, slot, spec, tag, preview=False):
    w = ui.w
    sender = w.emp(slot)
    amount = amount_from(ui.rng, spec)
    ui.tick()
    ui.n += 1
    body = make_body(ui.rng, 'unitpay', amount, ui.t, 'U%d-%d' % (ui.seed, ui.n))
    plan = unitpay_plan(w, sender)
    page = ui.go(sender, 'approvals', 'submit')
    ui.cm.click(page, '[data-type="unitpay"]', '切到單位請款', screen='送單')
    page.wait_for_selector('#f-vname')
    fill(page, body)
    nfile = ui.rng.choice([1, 2, 3, 5])
    picker = page.locator('[data-role="photo-picker"]').first
    ui.add_photos(picker, nfile)
    if preview:
        # 移掉一張再補回、點縮圖看大圖
        ui.cm.click(page, '[data-role="photo-picker"] [data-remove="0"]', '移除照片', screen='送單')
        ui.wait_photos(picker, nfile - 1)
        picker.locator('[data-role="photo-file"]').set_input_files([{'name': 'again.jpg', 'mimeType': 'image/jpeg', 'buffer': TINY_JPEG}])
        ui.wait_photos(picker, nfile)
        picker.locator('img[data-big]').first.click()
        ui.close_extra(page)
        ui.cm.click(page, '[data-role="route-card"] [data-act="preview"]', '預覽簽核路線', screen='送單')
        ui.route_lines(plan, page.locator('.dialog .dialog-body li').all_inner_texts(), tag + ' 預覽')
        ui.dbtn(page, '知道了')
    fid = confirm_send(ui, page, sender, amount, plan, tag)
    check(fid != '', '%s 送出有單號' % tag)
    f = ui.br.form(fid)
    check(f['amount'] == amount and len(f['files']) == nfile, '%s 後端金額 %s、附件 %d 張' % (tag, f['amount'], len(f['files'])))
    check(f['body']['desc'] == body['desc'] and f['body']['pay_date'] == body['pay_date'] and f['body']['vendor_name'] == body['vendor_name'], '%s 後端內容' % tag)
    return sender, fid, amount, body, Sim(plan)


def approve_all(ui, fid, sim, amount, tag):
    guard = 0
    while sim.status == 'signing' and guard < 6:
        guard += 1
        ui.approve(fid, sim, amount, tag, matrix=False)
    check(ui.br.form(fid)['status'] == sim.status, '%s 簽完狀態＝%s（後端 %s）' % (tag, sim.status, ui.br.form(fid)['status']))


def main():
    seed = the_seed()
    with sync_playwright() as pw:
        ui = Ui(pw, seed, PORT)
        w, rng = ui.w, ui.rng
        order = [s for s in SENDERS_UP if w.emp(s)]
        order = order[seed % len(order):] + order[:seed % len(order)]
        signing = [s for s in order if Sim(unitpay_plan(w, w.emp(s))).status == 'signing']
        stuck = [s for s in order if Sim(unitpay_plan(w, w.emp(s))).status == 'exception']
        a, b, c = signing[0], signing[len(signing) // 3], signing[2 * len(signing) // 3]
        print('空缺=%s 送件人=%s／%s／%s 找不到人=%s' % (sorted(w.vac), a, b, c, stuck[:1]))

        # ① 送出 → 逐關核准 → 匯款
        sender, fid, amount, body, sim = send_new(ui, a, UP_AMOUNTS[seed % len(UP_AMOUNTS)], '①', preview=True)
        ui.mine_row(sender, fid, sim, amount, '① 送出後')
        approve_all(ui, fid, sim, amount, '①')
        ui.mine_row(sender, fid, sim, amount, '① 簽完')
        if sim.status == 'handling':
            ui.remit_flow(fid, w.by_emp(sender)['unit'], amount, body['desc'], '①', unmark=True)

        # ② 退回 → 改內容重送 → 簽完
        sender2, fid2, amount2, body2, sim2 = send_new(ui, b, UP_AMOUNTS[(seed + 3) % len(UP_AMOUNTS)], '②')
        note = '測試退回 %d' % rng.randint(100, 999)
        ui.approve(fid2, sim2, amount2, '②', matrix=False, decision='reject', note=note)
        page, row = ui.mine_row(sender2, fid2, sim2, amount2, '② 被退回', status='rejected')
        check(note in row.locator('[data-role="reject-note"]').inner_text(), '② 清單看得到退回原因')
        ui.open_row(page, fid2)
        ui.foot(page, 'resubmit', '改完再送')
        page.wait_for_selector('[data-role="resub-head"]', timeout=10000)
        check(page.input_value('#f-amount') == str(amount2), '② 重送頁帶入原金額')
        check(page.input_value('#f-desc') == body2['desc'], '② 重送頁帶入原說明')
        new_amount = amount_from(rng, UP_AMOUNTS[(seed + 5) % len(UP_AMOUNTS)])
        page.fill('#f-amount', str(new_amount))
        page.wait_for_timeout(800)        # 舊照片帶入是非同步的
        if not page.locator('[data-role="photo-picker"] .apv-thumb').count():
            ui.add_photos(page.locator('[data-role="photo-picker"]').first, 1)
        ui.tick()
        plan2 = unitpay_plan(w, sender2)
        confirm_send(ui, page, sender2, new_amount, plan2, '② 重送', resubmit=True)
        f = ui.br.form(fid2)
        check(f['rev'] == 2 and f['amount'] == new_amount, '② 重送後第 2 版、金額 %s（後端 rev=%s %s）' % (new_amount, f['rev'], f['amount']))
        sim2 = Sim(plan2)
        ui.mine_row(sender2, fid2, sim2, new_amount, '② 重送後')
        approve_all(ui, fid2, sim2, new_amount, '② 重送')
        if sim2.status == 'handling':
            ui.remit_flow(fid2, w.by_emp(sender2)['unit'], new_amount, body2['desc'], '②')

        # ③ 撤回
        sender3, fid3, amount3, _body3, sim3 = send_new(ui, c, UP_AMOUNTS[(seed + 6) % len(UP_AMOUNTS)], '③')
        page, row = ui.mine_row(sender3, fid3, sim3, amount3, '③ 撤回前')
        ui.open_row(page, fid3)
        ui.foot(page, 'withdraw', '撤回')
        ui.dbtn(page, '取消', '取消＝不撤回')
        ui.foot(page, 'withdraw', '撤回')
        ui.dbtn(page, '確定', '確定撤回')
        ui.toast(page, '已撤回')
        ui.mine_row(sender3, fid3, sim3, amount3, '③ 撤回後', status='withdrawn')

        # ④ 找不到簽核人
        if stuck:
            s4, fid4, amount4, _b4, sim4 = send_new(ui, stuck[0], UP_AMOUNTS[(seed + 7) % len(UP_AMOUNTS)], '④')
            ui.mine_row(s4, fid4, sim4, amount4, '④ 找不到簽核人')

        # 覆蓋稽核：送單、我的單、待我簽、匯款清單
        page = ui.go(sender, 'approvals', 'submit')

        def back(view, emp, module='approvals'):
            def f():
                ui.close_extra(page)
                nav = page.locator('[data-role="view-nav"] .nav-item[data-view="%s"]' % view)
                if not nav.count():
                    ui.go(emp, module, view)
                else:
                    close_panel(page)
                    nav.first.click()
                if view == 'submit':
                    page.wait_for_selector('[data-role="apv-submit"]')
                    page.locator('[data-type="unitpay"]').click()
                    page.wait_for_selector('#f-vname')
                elif module == 'approvals':
                    wait_list(page, view)
                    rows = page.locator('[data-role="apv-card"]')
                    if rows.count():             # 開著一張面板掃：面板上的鈕也要點得到
                        rows.first.click()
                        page.wait_for_selector('[data-role="apv-panel"][data-open="1"] [data-role="detail-body"]')
                else:
                    page.wait_for_selector('[data-role="remit-root"]')
            return f

        ui.sweep(page, '送單', back('submit', sender))
        ui.go(sender, 'approvals', 'mine')
        ui.sweep(page, '我的單', back('mine', sender))
        ui.go(sender, 'approvals', 'sign')
        ui.sweep(page, '待我簽', back('sign', sender))
        fin = w.remit_people()[0]
        page = ui.go(fin, 'remit', 'list')
        ui.sweep(page, '匯款清單', back('list', fin, 'remit'))
        ui.finish_checks()
        ui.close()
    finish()


if __name__ == '__main__':
    main()
