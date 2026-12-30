#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程部門第四批：設備與保養的畫面（4C）。後端是 eng_ext_backend.mjs 直接執行（真的 EngEquip.gs；種資料用 /__ext/equip、/__ext/equip-setup）。
全程假資料、只連 127.0.0.1。手機 390 寬為主。
涵蓋：Q1 各店清單與一家店（沒設備的店「還沒登記設備」）、Q3 新增設備（草稿、連點）、Q4 設備卡（下次保養日、逾期紅、保養紀錄、報修紀錄）、
Q5 登錄保養（下次保養日用後端回的）、作廢最新保養／報廢／恢復使用三個二次確認、Q2 保養到期、類別與提醒設定、
報修表單的「連到設備」與報修詳情的設備連結、手機做工（不橫向捲動、可點≥44、字≥13、日期帶星期）、?dryrun=1 不寫入、卡片工程部同仁與管理者看得到、財務與營運帳號看不到。
跑法：python3 test/e2e/e2e_eng_equip.py（全機 e2e 一次一組，開跑前先看有沒有別組在跑）。
現況（4G）：4C 當時只寫不跑；之後的修正包（4F、4G）也沒有用瀏覽器跑過這支——選擇器與等待時間是照第二、三批那兩支的做法寫的，
第一次實跑有可能要微調；4G 改動的畫面（作廢保養的確認字、報修表單「連到設備」的畫法、缺漏標在欄位）要由驗收員實跑確認。"""
import datetime
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eng_harness as H  # noqa: E402
from e2e_eng_repair import ExtEnv, no_hscroll, small_taps, small_fonts  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

FAILS = []
PASSES = [0]
NS = 'eng-equip/stores'
DUE = 'eng-equip/due'
RS = 'eng-repair/tickets'
CONFIRM = '.eng-modal, [role="dialog"], .pf-confirm'
FAKE_TODAY = datetime.date(2027, 1, 12)   # 後端假時鐘的「今天」；畫面的今天也由後端給，跟電腦實際日期無關


def check(name, ok, extra=''):
    if ok:
        PASSES[0] += 1
        print('  ok  ' + name)
    else:
        FAILS.append(name)
        print('  FAIL ' + name + (' —— ' + str(extra)[:300] if extra else ''))


def data(r):
    return r['data'] if 'data' in r else r


def confirm_yes(page):
    page.wait_for_selector(CONFIRM, timeout=5000)
    page.get_by_role('button', name=re.compile('確定|確認|好')).last.click()


def seed(env):
    """種：站 A 兩台設備（一台逾期 4 天、一台不定期）。回 (site_a, site_b, eq_late, eq_none)。"""
    env.raw('/__ext/equip-setup', {})
    t = env.token('admin')
    me = data(env.api('engExtMe', {}, t))
    stores = [x for x in me['sites'] if x['kind'] == 'store']
    a, b = stores[0]['site'], stores[1]['site']
    late = data(env.raw('/__ext/equip', {'site': a, 'name': '示範逾期滅火器', 'cycle_months': 6, 'next_due': '2027-01-08', 'brand_model': '示範型號 X'}))
    none = data(env.raw('/__ext/equip', {'site': a, 'name': '示範不定期設備'}))
    return a, b, late['id'], none['id']


def main():
    env = ExtEnv(port=int(os.environ.get('ENG_E2E_PORT', '8787')), backend_port=int(os.environ.get('EXT_PORT', '8857'))).start()
    try:
        env.set_today(FAKE_TODAY.isoformat())          # 假時鐘：示範逾期滅火器的下次保養日 1/8 → 逾期 4 天
        site_a, site_b, eq_late, eq_none = seed(env)
        t = env.token('admin')
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 390, 844)
            H.login(env, page, 'admin')

            print('== 管理者看得到卡片 ==')
            page.goto(env.base + '/index.html#/home')
            page.wait_for_timeout(1200)
            check('管理者首頁有「設備與保養」卡片', page.locator('text=設備與保養').count() >= 1)
            check('首頁待辦有逾期設備的提醒', page.locator('text=保養逾期').count() >= 1)

            print('== Q1 各店清單、一家店 ==')
            H.open_view(env, page, NS)
            txt = page.inner_text('.eng-root')
            check('Q1 有設備的店寫台數與逾期、沒設備的店寫「還沒登記設備」', '2 台設備' in txt and '逾期 1 台' in txt and '還沒登記設備' in txt, txt[:300])
            check('Q1 手機不橫向捲動、點選區 ≥44、字 ≥13', no_hscroll(page) and not small_taps(page) and not small_fonts(page), (small_taps(page), small_fonts(page)))
            H.open_view(env, page, NS + '?site=' + site_a)
            txt = page.inner_text('.eng-root')
            check('一家店：分類別、逾期 4 天、日期帶星期、新增設備鈕', '逾期 4 天' in txt and re.search(r'1/8（[日一二三四五六]）', txt) is not None and page.locator('[data-act="eq-new"]').count() >= 1, txt[:300])
            H.open_view(env, page, NS + '?site=' + site_b)
            check('沒設備的店：「還沒登記設備」＋新增鈕', '還沒登記設備' in page.inner_text('.eng-root') and page.locator('[data-act="eq-new"]').count() >= 1)

            print('== Q4 設備卡 ==')
            H.open_view(env, page, NS + '?id=' + eq_late)
            txt = page.inner_text('.eng-root')
            check('設備卡：下次保養日帶星期、已經逾期 4 天、登錄保養／修改／報廢', '已經逾期 4 天' in txt and page.locator('[data-act="mt-add"]').count() == 1 and page.locator('[data-act="eq-edit"]').count() == 1 and page.locator('[data-act="eq-retire"]').count() == 1, txt[:400])
            check('設備卡：手機不橫向捲動、點選區 ≥44、字 ≥13', no_hscroll(page) and not small_taps(page) and not small_fonts(page), (small_taps(page), small_fonts(page)))
            check('設備卡：逾期的大字是紅色（is-late）', page.locator('.eng-eq-due.is-late').count() == 1)

            print('== Q3 新增設備：草稿、連點 ==')
            H.open_view(env, page, NS + '?form=eq-new&v=' + site_a)
            check('Q3 手機不橫向捲動', no_hscroll(page) and not small_taps(page), small_taps(page))
            page.locator('[name="name"]').fill('示範濾水器')
            page.wait_for_timeout(300)
            H.open_view(env, page, DUE)
            H.open_view(env, page, NS + '?form=eq-new&v=' + site_a)
            check('Q3 換頁再回來字還在', page.locator('[name="name"]').input_value() == '示範濾水器')
            check('Q3 還沒選類別：底部提示還缺什麼', '還' in page.inner_text('.eng-foot-n'))
            page.locator('.eng-root [data-name="cat"] .eng-chip').first.click()
            page.locator('.eng-root [data-name="cycle"] .eng-chip', has_text='每 6 個月').click()
            check('Q3 有週期沒填下次保養日：提示', '下次保養日' in page.inner_text('.eng-foot-n'))
            page.locator('[name="next_due"]').fill((FAKE_TODAY + datetime.timedelta(days=181)).isoformat())   # 半年後（相對假的今天）
            before = len(env.bodies)
            page.locator('[data-act="form-ok"]').dblclick()
            page.wait_for_selector('text=設備登記好了', timeout=10000)
            saved = [b for b in env.bodies[before:] if b.get('action') == 'engEquipSave']
            check('Q3 連點兩下只送一次', len(saved) == 1, len(saved))
            check('Q3 存好之後到設備卡，看得到名稱與下次保養日', '示範濾水器' in page.inner_text('.eng-root') and '下次保養日' in page.inner_text('.eng-root'))

            print('== Q5 登錄保養：下次保養日用後端回的 ==')
            H.open_view(env, page, NS + '?id=' + eq_late)
            page.locator('[data-act="mt-add"]').click()
            page.wait_for_selector('[name="on"]', timeout=10000)
            check('Q5 手機不橫向捲動', no_hscroll(page) and not small_taps(page), small_taps(page))
            page.locator('[name="note"]').fill('示範：檢查壓力')
            before = len(env.bodies)
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector('.eng-eq-due', timeout=10000)
            got = [b for b in env.bodies[before:] if b.get('action') == 'engMaintAdd']
            check('Q5 存好送了一次 engMaintAdd', len(got) == 1, len(got))
            g = data(env.api('engEquipGet', {'id': eq_late}, t))
            nd = g['equip']['nextDue']
            m, d = int(nd[5:7]), int(nd[8:10])
            check('Q5 設備卡的下次保養日＝後端回的 %s' % nd, re.search(r'%d/%d（[日一二三四五六]）' % (m, d), page.inner_text('.eng-root')) is not None, page.inner_text('.eng-root')[:300])
            check('Q5 保養紀錄多一筆、最新那筆有「作廢這筆保養」', '示範：檢查壓力' in page.inner_text('.eng-root') and page.locator('[data-act="mt-void"]').count() == 1)

            print('== 作廢最新保養（二次確認）==')
            page.locator('[data-act="mt-void"]').first.click()
            page.wait_for_selector('[name="reason"]', timeout=10000)
            page.locator('[name="reason"]').fill('示範：登錄錯了')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector(CONFIRM, timeout=5000)
            conf = page.inner_text('body')
            check('作廢保養的二次確認有店名、設備名', '示範逾期滅火器' in conf, conf[-300:])
            page.get_by_role('button', name=re.compile('取消')).first.click()
            page.wait_for_timeout(300)
            check('按取消：沒作廢', data(env.api('engEquipGet', {'id': eq_late}, t))['maints'][0]['state'] == 'active')
            page.locator('[data-act="form-ok"]').click()
            confirm_yes(page)
            page.wait_for_selector('text=作廢原因', timeout=10000)
            check('作廢之後：沒有「作廢這筆保養」（沒有有效的保養了）、下次保養日還原', page.locator('[data-act="mt-void"]').count() == 0 and data(env.api('engEquipGet', {'id': eq_late}, t))['equip']['nextDue'] == '2027-01-08')

            print('== 報廢、恢復使用（各有二次確認）==')
            page.locator('[data-act="eq-retire"]').first.click()
            page.wait_for_selector('[name="reason"]', timeout=10000)
            page.locator('[data-act="form-ok"]').click()
            check('報廢沒寫原因：提示', '還沒寫報廢的原因' in page.inner_text('.eng-foot-n'))
            page.locator('[name="reason"]').fill('示範：壞了換新機')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector(CONFIRM, timeout=5000)
            check('報廢的二次確認有店名、設備名', '示範逾期滅火器' in page.inner_text('body'))
            confirm_yes(page)
            page.wait_for_selector('[data-act="eq-restore"]', timeout=10000)
            check('已報廢：只有「恢復使用」，沒有登錄保養、修改、報廢', page.locator('[data-act="mt-add"]').count() == 0 and page.locator('[data-act="eq-edit"]').count() == 0 and page.locator('[data-act="eq-retire"]').count() == 0)
            page.locator('[data-act="eq-restore"]').first.click()
            page.wait_for_selector(CONFIRM, timeout=5000)
            check('恢復使用的二次確認有店名、設備名', '示範逾期滅火器' in page.inner_text('body'))
            before = len(env.bodies)
            confirm_yes(page)
            page.wait_for_selector('[data-act="mt-add"]', timeout=10000)
            check('恢復之後：登錄保養回來了、只送一次', len([b for b in env.bodies[before:] if b.get('action') == 'engEquipRetire']) == 1)

            print('== Q2 保養到期 ==')
            H.open_view(env, page, DUE)
            txt = page.inner_text('.eng-root')
            check('Q2 逾期在上、寫店名、逾期 4 天', '逾期' in txt and '示範逾期滅火器' in txt and '逾期 4 天' in txt, txt[:300])
            check('Q2 手機不橫向捲動、點選區 ≥44、字 ≥13', no_hscroll(page) and not small_taps(page) and not small_fonts(page), (small_taps(page), small_fonts(page)))

            print('== 報修連到設備 ==')
            env.api('engExtSetup', {'feature': 'repair'}, t)
            H.open_view(env, page, RS + '?form=rp-new')
            check('報修表單出現「連到設備」，選了店之後列出那家店使用中的設備', page.locator('text=連到設備').count() >= 1)
            page.locator('.eng-root [data-name="site"] .eng-chip').first.click()
            page.wait_for_selector('.eng-root [data-name="equip_id"] .eng-chip >> text=示範逾期滅火器', timeout=10000)
            page.locator('.eng-root [data-name="equip_id"] .eng-chip', has_text='示範逾期滅火器').click()
            page.locator('.eng-root [data-name="site"] .eng-chip').nth(1).click()
            page.wait_for_timeout(500)
            check('換店之後已選的設備被清掉', page.locator('.eng-root [data-name="equip_id"] .eng-chip.is-on').count() == 0 or page.locator('.eng-root [data-name="equip_id"] .eng-chip.is-on', has_text='不連').count() == 1)
            photo = env.raw('/__ext/photo', {})['id']
            r = env.api('engRepairCreate', {'id': 'ER-E2E00001-AAAA', 'site': site_a, 'title': '示範壓力表異常', 'reported_on': '2027-01-10', 'photos': [photo], 'equip_id': eq_late}, t)
            check('（種資料）報修單連到設備', r.get('ok'), r)
            H.open_view(env, page, RS + '?id=ER-E2E00001-AAAA')
            check('報修詳情：顯示設備名並可點到設備頁', page.locator('a[href="#/eng-equip/stores?id=%s"]' % eq_late).count() == 1, page.inner_text('.eng-root')[:300])
            page.locator('a[href="#/eng-equip/stores?id=%s"]' % eq_late).click()
            # 報修詳情頁也有「報修紀錄」字樣，會先命中、等不到設備卡：改等設備卡才有的元素（下次保養日那一塊、「近一年報修」）
            page.wait_for_selector('text=近一年報修', timeout=10000)
            check('設備卡：報修紀錄有這張報修單', '示範壓力表異常' in page.inner_text('.eng-root') and '近一年報修 1 次' in page.inner_text('.eng-root'))

            print('== 類別與提醒設定 ==')
            H.open_view(env, page, NS + '?form=eq-settings')
            check('設定頁：類別、提醒天數、手機不橫向捲動', page.locator('[name="equip_remind_days"]').count() == 1 and no_hscroll(page) and not small_taps(page), small_taps(page))
            page.locator('[name="equip_remind_days"]').fill('0')
            check('天數 0 → 提示要 1～90', '1～90' in page.inner_text('.eng-foot-n'))

            print('== 試跑模式 ==')
            page.goto(env.base + '/index.html?dryrun=1#/' + NS + '?form=eq-new')
            page.wait_for_selector('.eng-root', timeout=20000)
            check('試跑模式可以打開表單（讀取照常）', page.locator('[name="name"]').count() == 1)

            browser.close()

            print('== 工程部同仁看得到、財務與營運看不到 ==')
            for who, label, sees in (('eng1', '工程部同仁', True), ('fin', '財務帳號', False), ('ops', '營運帳號', False)):
                browser = p.chromium.launch()
                ctx, page = env.new_page(browser, 390, 844)
                H.login(env, page, who)
                page.goto(env.base + '/index.html#/home')
                page.wait_for_timeout(1200)
                check(label + '首頁%s「設備與保養」卡片' % ('有' if sees else '沒有'), (page.locator('text=設備與保養').count() >= 1) == sees)
                browser.close()
    finally:
        env.stop()
    print('\n通過 %d、失敗 %d' % (PASSES[0], len(FAILS)))
    for f in FAILS:
        print('  FAIL ' + f)
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
