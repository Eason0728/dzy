#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程部門第三批：加盟店費用、每月對帳單、單價表的畫面（3C）。後端是 eng_ext_backend.mjs 直接執行（真的 EngFee.gs）。
全程假資料、只連 127.0.0.1。手機 390 寬為主。
涵蓋：F1 費用清單、F2 新增費用（明細、草稿）、F3 費用詳情與簽回、F4 對帳單清單與產生、F5 對帳單詳情（確認／付款／撤回／作廢四個二次確認）、
列印版（草稿與作廢字樣）、CSV 下載、單價表、手機做工（不橫向捲動——金額表格與對帳單明細也一樣、可點≥44、字≥13、有星期、千分位）、
連點只送一次、?dryrun=1 不寫入、卡片工程部同仁與管理者看得到、財務與營運帳號看不到。
怎麼跑：全機 e2e 一次一組，要先確認沒有別組在跑，再用 python3 ~/dzy-mini-playbook/tools/bg-test.py start <名稱> -- 'python3 test/e2e/e2e_eng_fees.py' 背景跑。
現況（3F，2026-12-26）：這支寫好之後工程師與驗收員都沒有在瀏覽器裡實際跑過整支（前端的列印表格、CSV、錯誤標欄位目前只有 node 單元／對接測試驗過 HTML）；
選擇器與等待時間是照第二批那支的做法寫的，第一次跑有可能要微調。列印版表格欄位對齊（3F-S1）、錯誤標在欄位（3F-S5）也還沒有畫面級的檢查。"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eng_harness as H  # noqa: E402
from e2e_eng_repair import ExtEnv, no_hscroll, small_taps, small_fonts  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

FAILS = []
PASSES = [0]
NS = 'eng-fees/fees'
SS = 'eng-fees/stmts'
PS = 'eng-fees/prices'
_seq = [0]


def check(name, ok, extra=''):
    if ok:
        PASSES[0] += 1
        print('  ok  ' + name)
    else:
        FAILS.append(name)
        print('  FAIL ' + name + (' —— ' + str(extra)[:300] if extra else ''))


def nid(p):
    _seq[0] += 1
    return '%s-E2F%05d-AAAA' % (p, _seq[0])


def data(r):
    return r['data'] if 'data' in r else r


def seed(env):
    """種：單價表一個品項、站 A 兩筆費用（一筆已簽回、一筆等簽回）。回 (site, item_id, f_signed, f_open)。"""
    t = env.token('admin')
    me = data(env.api('engExtMe', {}, t))
    site = [x for x in me['sites'] if x['kind'] == 'store'][0]['site']
    r = env.api('engExtSetup', {'feature': 'fee'}, t)
    assert r.get('ok'), r
    iid = nid('EI')
    r = env.api('engPriceSave', {'id': iid, 'item_id': iid, 'name': '示範冷氣清洗', 'unit': '台', 'cat': '冷氣', 'price': 1200, 'eff_from': '2026-01-01', 'req_id': 'R-E2F-ITEM'}, t)
    assert r.get('ok'), r
    f1, f2 = nid('EF'), nid('EF')
    quote = env.raw('/__ext/doc', {})['id']
    r = env.api('engFeeSave', {'id': f1, 'site': site, 'title': '示範冷藏櫃維修', 'fee_on': '2026-12-05', 'lines': [{'item_id': iid, 'name': '示範冷氣清洗', 'unit': '台', 'qty': 2, 'price': 1500}, {'name': '示範管線', 'unit': '米', 'qty': 1.5, 'price': 999}], 'quote_files': [quote], 'req_id': 'R-E2F-F1'}, t)
    assert r.get('ok'), r
    g = data(r)
    signed = env.raw('/__ext/photo', {})['id']
    r = env.api('engFeeSign', {'id': f1, 'ver': g['ver'], 'signed_on': '2026-12-10', 'files': [signed], 'req_id': 'R-E2F-SIGN'}, t)
    assert r.get('ok'), r
    r = env.api('engFeeSave', {'id': f2, 'site': site, 'title': '示範水管維修', 'fee_on': '2026-12-20', 'lines': [{'name': '示範水管', 'unit': '式', 'qty': 1, 'price': 3000}], 'req_id': 'R-E2F-F2'}, t)
    assert r.get('ok'), r
    return site, iid, f1, f2


def main():
    env = ExtEnv(port=int(os.environ.get('ENG_E2E_PORT', '8787')), backend_port=int(os.environ.get('EXT_PORT', '8857'))).start()
    try:
        env.set_today('2027-01-12')          # 假時鐘：上個月＝2026-12
        site, iid, f1, f2 = seed(env)
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 390, 844)
            H.login(env, page, 'admin')

            print('== 管理者看得到卡片 ==')
            page.goto(env.base + '/index.html#/home')
            page.wait_for_timeout(1200)
            check('管理者首頁有「加盟店費用」卡片', page.locator('text=加盟店費用').count() >= 1)

            print('== F1 費用清單 ==')
            H.open_view(env, page, NS)
            txt = page.inner_text('.eng-root')
            check('F1 看得到兩筆費用與金額千分位、日期帶星期', '示範冷藏櫃維修' in txt and '示範水管維修' in txt and '3,000' in txt and re.search(r'12/5（[日一二三四五六]）', txt) is not None, txt[:300])
            check('F1 手機不橫向捲動、點選區 ≥44、字 ≥13', no_hscroll(page) and not small_taps(page) and not small_fonts(page), (small_taps(page), small_fonts(page)))
            check('F1 有「新增費用」與店、月份下拉', page.locator('[data-act="fe-new"]').count() >= 1 and page.locator('[data-act="fe-site"]').count() == 1)

            print('== F3 費用詳情：沒簽回、已簽回 ==')
            H.open_view(env, page, NS + '?id=' + f2)
            check('F3 等簽回：有「確認簽回」「修改」「作廢」', page.locator('[data-act="fe-sign"]').count() == 1 and page.locator('[data-act="fe-edit"]').count() == 1 and page.locator('[data-act="fe-void"]').count() == 1)
            H.open_view(env, page, NS + '?id=' + f1)
            txt = page.inner_text('.eng-root')
            check('F3 已簽回：明細金額、與單價表不同的橘字、合計 4,499', '3,000' in txt and '1,499' in txt and '4,499' in txt and '與單價表不同' in txt, txt[:400])
            check('F3 已簽回的沒有「修改」「確認簽回」', page.locator('[data-act="fe-edit"]').count() == 0 and page.locator('[data-act="fe-sign"]').count() == 0)
            check('F3 手機不橫向捲動（明細是兩行式，不是橫向表格）', no_hscroll(page) and not small_taps(page), small_taps(page))

            print('== F2 新增費用：明細、草稿、連點 ==')
            H.open_view(env, page, NS + '?form=fe-new')
            check('F2 手機不橫向捲動、−＋鈕 ≥44', no_hscroll(page) and not small_taps(page), small_taps(page))
            page.locator('[name="title"]').fill('示範招牌維修')
            page.wait_for_timeout(300)
            H.open_view(env, page, PS)
            H.open_view(env, page, NS + '?form=fe-new')
            check('F2 換頁再回來字還在', page.locator('[name="title"]').input_value() == '示範招牌維修')
            check('F2 沒選店、明細沒填：底部提示還缺什麼', '還' in page.inner_text('.eng-foot-n'))
            page.locator('[name="l0_name"]').fill('示範招牌')
            page.locator('[name="l0_unit"]').fill('式')
            page.locator('[name="l0_qty"]').fill('1')
            page.locator('[name="l0_price"]').fill('2000')
            check('F2 合計寫「存檔後由系統算出」（前端不算）', '存檔後由系統算出' in page.inner_text('.eng-root'))
            page.locator('.eng-root [data-name="site"] .eng-chip').first.click()
            page.wait_for_timeout(300)
            before = len(env.bodies)
            page.locator('[data-act="form-ok"]').dblclick()
            page.wait_for_selector('text=示範招牌維修', timeout=10000)
            saved = [b for b in env.bodies[before:] if b.get('action') == 'engFeeSave']
            check('F2 連點兩下只送一次', len(saved) == 1, len(saved))

            print('== F4 對帳單清單：產生（沒簽回的不列入）==')
            H.open_view(env, page, SS)
            check('F4 本月是 2027/1，預設看上個月 2026 年 12 月', '2026 年 12 月' in page.inner_text('.eng-root'))
            check('F4 手機不橫向捲動、點選區 ≥44', no_hscroll(page) and not small_taps(page), small_taps(page))
            before = len(env.bodies)
            page.locator('[data-act="st-gen"]').first.dblclick()
            page.wait_for_selector('text=新開', timeout=10000)
            gen = [b for b in env.bodies[before:] if b.get('action') == 'engStmtGenerate']
            check('F4 產生按鈕連點只送一次', len(gen) == 1, len(gen))
            txt = page.inner_text('.eng-root')
            check('F4 產生結果：站 A 一張草稿，4,499（沒簽回的 3,000 不列入）', '4,499' in txt and '草稿' in txt, txt[:400])

            print('== F5 對帳單詳情：確認（二次確認）==')
            t = env.token('admin')
            lst = data(env.api('engStmtList', {'month': '2026-12'}, t))
            sid = lst['rows'][0]['id']
            H.open_view(env, page, SS + '?id=' + sid)
            txt = page.inner_text('.eng-root')
            check('F5 草稿：頁面有「草稿，尚未確認」、明細、金額均含稅', '草稿，尚未確認' in txt and '金額均含稅' in txt and '4,499' in txt, txt[:300])
            check('F5 草稿：確認／重新整理／列印／作廢，沒有 CSV', all(page.locator('[data-act="%s"]' % a).count() >= 1 for a in ('st-confirm', 'st-refresh', 'st-print', 'st-void')) and page.locator('[data-act="st-csv"]').count() == 0)
            check('F5 手機不橫向捲動（對帳單明細：每項上下兩行，不是橫向表格）', no_hscroll(page) and not small_taps(page) and not small_fonts(page), (small_taps(page), small_fonts(page)))
            page.locator('[data-act="st-confirm"]').first.click()
            page.wait_for_selector('.eng-modal, [role="dialog"], .pf-confirm', timeout=5000)
            conf = page.inner_text('body')
            check('F5 二次確認的字有店名、2026 年 12 月、4,499 元', '2026 年 12 月' in conf and '4,499 元' in conf, conf[-300:])
            page.get_by_role('button', name=re.compile('取消')).first.click()
            page.wait_for_timeout(300)
            check('F5 按取消：沒有送出、狀態還是草稿', data(env.api('engStmtGet', {'id': sid}, t))['stmt']['state'] == 'draft')
            page.locator('[data-act="st-confirm"]').first.click()
            page.wait_for_selector('.eng-modal, [role="dialog"], .pf-confirm', timeout=5000)
            page.get_by_role('button', name=re.compile('確定|確認|好')).last.click()
            page.wait_for_selector('[data-act="st-pay"]', timeout=10000)
            check('F5 確認之後：有登錄付款、列印、CSV、作廢；沒有確認', page.locator('[data-act="st-csv"]').count() >= 1 and page.locator('[data-act="st-confirm"]').count() == 0)

            print('== 列印版與 CSV ==')
            page.emulate_media(media='print')
            # 列印用的是 body > #eng-print-root（按「列印」時才建），這裡只看畫面預覽的紙張版面：標題、表頭、合計
            txt = page.inner_text('.eng-print')
            check('列印版：抬頭、日期（星期）、合計、金額均含稅', '工程費用對帳單' in txt and '日期（星期）' in txt and '合計' in txt and '金額均含稅' in txt, txt[:300])
            page.emulate_media(media='screen')
            with page.expect_download() as dl:
                page.locator('[data-act="st-csv"]').first.click()
            name = dl.value.suggested_filename
            check('CSV 檔名 對帳單-<店名>-2026-12-v1.csv', name.startswith('對帳單-') and name.endswith('-2026-12-v1.csv'), name)
            body = open(dl.value.path(), 'rb').read()
            check('CSV 有 UTF-8 BOM', body[:3] == b'\xef\xbb\xbf')

            print('== 登錄付款、撤回付款（各有二次確認）==')
            page.locator('[data-act="st-pay"]').first.click()
            page.wait_for_selector('[name="paid_on"]', timeout=10000)
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector('.eng-modal, [role="dialog"], .pf-confirm', timeout=5000)
            check('付款的二次確認有 4,499 元', '4,499 元' in page.inner_text('body'))
            page.get_by_role('button', name=re.compile('確定|確認|好')).last.click()
            page.wait_for_selector('[data-act="st-unpay"]', timeout=10000)
            check('已付款：沒有「作廢」，只有「撤回付款」', page.locator('[data-act="st-void"]').count() == 0 and page.locator('text=請先撤回付款').count() >= 1)
            page.locator('[data-act="st-unpay"]').first.click()
            page.wait_for_selector('[name="reason"]', timeout=10000)
            check('撤回要原因：沒寫就提示', '還沒寫撤回的原因' in page.inner_text('.eng-foot-n'))
            page.locator('[name="reason"]').fill('示範：款項還沒到')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector('.eng-modal, [role="dialog"], .pf-confirm', timeout=5000)
            page.get_by_role('button', name=re.compile('確定|確認|好')).last.click()
            page.wait_for_selector('[data-act="st-pay"]', timeout=10000)

            print('== 作廢（二次確認）→ 列印版有「已作廢」、重開 rev 2 ==')
            page.locator('[data-act="st-void"]').first.click()
            page.wait_for_selector('[name="reason"]', timeout=10000)
            page.locator('[name="reason"]').fill('示範：金額要重算')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector('.eng-modal, [role="dialog"], .pf-confirm', timeout=5000)
            page.get_by_role('button', name=re.compile('確定|確認|好')).last.click()
            page.wait_for_selector('text=作廢原因', timeout=10000)
            check('作廢的畫面：只剩列印、頁首大字「已作廢」', page.locator('.eng-print-mark.is-void').count() == 1 and page.locator('[data-act="st-pay"]').count() == 0)
            H.open_view(env, page, SS + '?month=2026-12')
            page.locator('[data-act="st-gen"]').first.click()
            page.wait_for_selector('text=第 2 版', timeout=10000)
            check('重開：新的草稿第 2 版', '第 2 版' in page.inner_text('.eng-root'))

            print('== 單價表 ==')
            H.open_view(env, page, PS)
            txt = page.inner_text('.eng-root')
            check('單價表：品項、單價千分位、新增品項', '示範冷氣清洗' in txt and '1,200' in txt and page.locator('[data-act="pr-new"]').count() >= 1, txt[:200])
            check('單價表：手機不橫向捲動、點選區 ≥44、字 ≥13', no_hscroll(page) and not small_taps(page) and not small_fonts(page), (small_taps(page), small_fonts(page)))
            H.open_view(env, page, PS + '?id=' + iid)
            check('品項頁：有調價、改名稱、歷次單價、最近成交價', all(x in page.inner_text('.eng-root') for x in ('調價', '歷次單價', '最近 3 次實際成交價')))

            print('== 試跑模式 ==')
            page.goto(env.base + '/index.html?dryrun=1#/' + NS + '?form=fe-new')
            page.wait_for_selector('.eng-root', timeout=20000)
            check('試跑模式可以打開表單（讀取照常）', page.locator('[name="title"]').count() == 1)

            browser.close()

            print('== 工程部同仁看得到、財務與營運看不到 ==')
            for who, label, sees in (('eng1', '工程部同仁', True), ('fin', '財務帳號', False), ('ops', '營運帳號', False)):
                browser = p.chromium.launch()
                ctx, page = env.new_page(browser, 390, 844)
                H.login(env, page, who)
                page.goto(env.base + '/index.html#/home')
                page.wait_for_timeout(1200)
                check(label + '首頁%s「加盟店費用」卡片' % ('有' if sees else '沒有'), (page.locator('text=加盟店費用').count() >= 1) == sees)
                browser.close()
    finally:
        env.stop()
    print('\n通過 %d、失敗 %d' % (PASSES[0], len(FAILS)))
    for f in FAILS:
        print('  FAIL ' + f)
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
