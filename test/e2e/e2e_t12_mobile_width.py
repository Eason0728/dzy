#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ⑫：375px 手機寬度實測（2026-10-17 全面審視補驗）。全部假名、全程 mock 後端、零真實網路。

三個容易「按鈕／標籤一多就撐出橫向捲軸」的畫面，用會換行的大量資料實際量 scrollWidth ≤ 375：
  ① #/audit-ops/fill（稽核填寫：19 項檢查＋長店名＋未完成說明）
  ② #/staff/clockmap（總部打卡對照：很多筆待確認，姓名／店名很長）
  ③ #/me/clock（店長打卡對照：同上，自己單位）
  ⑤ #/me/unit（2026-10-25 單位通訊錄多生日、地址：長地址、空值「—」）
  ⑦ #/me/team（2026-12-03 我的單位多「管理系統帳號」標籤＋未開通統計列＋「只看未開通」按鈕，375／320 寬）
  ⑥ #/staff/list（2026-12-22 同仁名單改版：手機一人一張卡＋全螢幕面板，375／320 寬按鈕不用滑；桌機表格＋右邊 360px 面板）
④（2026-10-18）登入前畫面：375 寬所有輸入框 computed font-size ≥16px（iPhone 不自動放大）、桌機 1280 寬也 16px（2026-12-23 主管同意，交辦要求輸入框 ≥16px；原本維持 15px）；
   #/claim 在 375×812 輸入框頂端 <450px（表單緊接照片下方，不沉到底），375×667 表單與按鈕完整可見、無橫向捲動。
另外量每個畫面裡所有元素的右緣都不超過視窗寬，抓得出是哪一顆撐出來。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import SHOTS, USERS, check, finish, start_server
from e2e_t9_staff_master import Mock9, UNIT_BRAND  # noqa: F401  （打卡對照的 mock 沿用 ⑨）

from playwright.sync_api import sync_playwright

PORT = 8803
W = 375
LONG = '測試超級無敵長姓名的同仁'


def overflow(page):
    """回 (scrollWidth, 右緣超出視窗的元素描述前 5 個)"""
    return page.evaluate("""() => {
      const w = window.innerWidth, out = [];
      const clipped = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== 'visible') return true; } return false; };
      const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : '') + (e.dataset && e.dataset.role ? '[' + e.dataset.role + ']' : '');
      for (const e of document.querySelectorAll('body *')) {
        const r = e.getBoundingClientRect();
        if (r.width > 0 && r.right > w + 1 && !clipped(e) && getComputedStyle(e).position !== 'fixed') out.push(name(e) + '<' + name(e.parentElement) + '@' + Math.round(r.right));
      }
      return [document.documentElement.scrollWidth, out.slice(0, 6)];
    }""")


def measure(page, label):
    sw, bad = overflow(page)
    check(sw <= W, '%s：scrollWidth %d ≤ %d（超出元素：%s）' % (label, sw, W, bad))


def main():
    httpd, base = start_server(PORT)
    mock = Mock9(base)
    os.makedirs(SHOTS, exist_ok=True)
    # 打卡對照：灌 14 筆待確認，姓名很長、按鈕／標籤會換行
    for i in range(14):
        n = 40 + i
        emp = 'DZY%03d' % n
        mock.staff.append({'emp_no': emp, 'name': LONG + str(i), 'status': 'active', 'unit': 'mzt-gf', 'brand': 'mzt', 'title': 'pt',
                           'hire_date': '2026-01-05', 'last_day': '', 'phone': '0912000%03d' % n,
                        'birthday': '' if i % 3 == 0 else '1990-02-03', 'address': '' if i % 3 == 0 else '新竹市測試區測試超級長的路名一段一百二十三巷四十五弄六號七樓之八'})
        mock.maps.append({'emp_no': emp, 'store_code': 'mztgf', 'emp_id': 'E%02d' % (30 + i), 'role': 'home', 'state': 'suggested', 'roster_active': True, 'last_punch': '2026-10-12'})
    # ⑥ 同仁名單：一位待確認＋改資料＋密碼鎖住、一位已停用（按鈕最多的兩種）
    mock.staff.append({'emp_no': 'DZY060', 'name': LONG + '待確認', 'status': 'active', 'unit': 'mzt-gf', 'brand': 'mzt', 'title': 'sm',
                       'p_brand': 'mzt', 'p_unit': 'mzt-gf', 'p_title': 'pt', 'reset_fail': 5, 'hire_date': '2026-01-05', 'last_day': '',
                       'phone': '0912000060', 'birthday': '1990-02-03', 'address': '新竹市測試區測試超級長的路名一段一百二十三巷四十五弄六號七樓之八'})
    mock.staff.append({'emp_no': 'DZY061', 'name': '測試已停用', 'status': 'disabled', 'unit': 'mzt-gf', 'brand': 'mzt', 'title': 'pt',
                       'hire_date': '2026-01-05', 'last_day': '', 'phone': '0912000061'})
    # ⑥ 還沒開通（unclaimed、單位職稱空白）的人：人資在面板也要看得到「改資料」（2026-12-26）
    mock.staff.append({'emp_no': 'DZY065', 'name': LONG + '未開通', 'status': 'unclaimed', 'unit': '', 'brand': '', 'title': '',
                       'hire_date': '', 'last_day': ''})
    # ⑥ 還沒開通但已有打卡對照的人（2026-12-28）：「改資料」多一句提醒。放總部單位，不影響 ⑦ 門市「我的單位」的人數
    mock.staff.append({'emp_no': 'DZY066', 'name': LONG + '有打卡', 'status': 'unclaimed', 'unit': 'dzy-hq', 'brand': 'dzy', 'title': 'hs',
                       'hire_date': '', 'last_day': ''})
    mock.maps.append({'emp_no': 'DZY066', 'store_code': 'hq', 'emp_id': 'E66', 'role': 'home', 'state': 'confirmed', 'roster_active': True, 'last_punch': '2026-10-12'})
    # ⑦ 我的單位：未開通／待確認／已退回各一位（長姓名），統計列＋帳號標籤要在 375／320 寬不撐出橫向捲動
    for n, stt in ((62, 'unclaimed'), (63, 'pending'), (64, 'rejected')):
        mock.staff.append({'emp_no': 'DZY%03d' % n, 'name': LONG + stt, 'status': stt, 'unit': 'mzt-gf', 'brand': 'mzt', 'title': 'pt',
                           'hire_date': '2026-01-05', 'last_day': '', 'phone': '0912000%03d' % n})
    # 營運稽核：店名加長、多加幾家
    stores = mock.audit_fixture['config']['stores']
    for i in range(6):
        stores.append({'code': 'long-%d' % i, 'name': '墨竹亭超級長的分店名稱測試第%d號店面' % i, 'order': 10 + i})
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def page_for(user, pw=None):
                pg = browser.new_context(viewport={'width': W, 'height': 800}).new_page()
                mock.install(pg)
                pg.goto(base + '/index.html')
                pg.fill('#login-username', user)
                pg.fill('#login-password', pw or USERS[user]['password'])
                pg.click('[data-role="submit"]')
                # 首頁載完才換網址，不然登入完成的導頁會蓋掉要去的分頁（同 ⑨）
                pg.wait_for_selector('[data-role="module-card"]', state='attached', timeout=10000)
                return pg

            # ① 會計：營運稽核填寫
            acct = page_for('acct')
            acct.goto(base + '/index.html#/audit-ops/fill')
            acct.wait_for_selector('#ops-store', timeout=10000)
            measure(acct, '① 稽核填寫（剛進來）')
            acct.select_option('#ops-store', index=acct.locator('#ops-store option').count() - 1)
            acct.wait_for_selector('.ops-item', timeout=10000)
            check(acct.locator('.ops-item').count() >= 19, '①稽核項目 ≥19：%d' % acct.locator('.ops-item').count())
            measure(acct, '① 稽核填寫（19 項展開，長店名）')
            # 全部標「未完成」＋追蹤，出現說明欄與標籤
            fails = acct.locator('.ops-item .ops-vbtn.sel-fail, .ops-item [data-v="fail"]')
            n = acct.locator('.ops-item .ops-vbtn').count()
            for i in range(0, n, 2):
                acct.locator('.ops-item .ops-vbtn').nth(i).click()
            tb = acct.locator('.ops-item .ops-tbtn')
            for i in range(tb.count()):
                tb.nth(i).click()
            measure(acct, '① 稽核填寫（多數項目已標記、追蹤）')

            # ② 管理者：總部打卡對照
            adm = page_for('admin')
            adm.goto(base + '/index.html#/staff/clockmap')
            adm.wait_for_selector('[data-role="cm-row"]', timeout=10000)
            check(adm.locator('[data-role="cm-row"]').count() >= 14, '②打卡對照筆數 ≥14：%d' % adm.locator('[data-role="cm-row"]').count())
            measure(adm, '② #/staff/clockmap')

            # ③ 店長：我的單位打卡對照
            lead = page_for('DZY010', 'e2e-lead-pw-10')
            lead.goto(base + '/index.html#/me/clock')
            lead.wait_for_selector('[data-role="cm-row"]', timeout=10000)
            check(lead.locator('[data-role="cm-row"]').count() >= 14, '③店長打卡對照筆數 ≥14：%d' % lead.locator('[data-role="cm-row"]').count())
            measure(lead, '③ #/me/clock')

            # ⑤（2026-10-25）店長：單位通訊錄多生日、地址兩欄，長地址不撐出橫向捲動（表格只在自己的框內捲）
            lead.goto(base + '/index.html#/me/unit')
            rows = lead.locator('[data-keep="me"] [data-role="unit-row"]')
            rows.first.wait_for(timeout=10000)
            check(rows.count() >= 18, '⑤單位通訊錄一人一張卡：%d' % rows.count())
            f = lambda name: lead.locator('[data-keep="me"] [data-role="unit-row"] [data-field="%s"]' % name)
            check(f('birthday').count() == rows.count() and f('address').count() == rows.count(), '⑤每張卡都有生日、地址')
            check(f('address').filter(has_text='—').count() >= 2 and f('birthday').filter(has_text='1990-02-03').count() >= 1, '⑤空值「—」、生日完整日期')
            check(lead.evaluate("[...document.querySelectorAll('[data-keep=\\'me\\'] [data-field=address]')].every(e=>e.getBoundingClientRect().right<=innerWidth)"), '⑤長地址在畫面內換行')
            measure(lead, '⑤ #/me/unit')
            lead.screenshot(path=os.path.join(SHOTS, 't12_me_unit_375.png'), full_page=True)

            # ⑥（2026-12-22 改版，取代 10/26 的「更多」）同仁名單手機版：搜尋、篩選標籤、黃色待確認卡、一人一張卡；
            #    點卡片開全螢幕面板，面板內三組按鈕都在畫面內不用滑；375／320 寬無橫向捲動；桌機維持表格＋右邊面板
            for vw in (W, 320):
                sp = adm if vw == W else page_for('admin')
                if vw != W:
                    sp.set_viewport_size({'width': 320, 'height': 800})
                sp.goto(base + '/index.html#/staff/list')
                sp.wait_for_selector('[data-role="pending-item"][data-emp="DZY060"]', timeout=10000)
                check(sp.evaluate("getComputedStyle(document.querySelector('.stf-table thead')).display") == 'none', '⑥%d 寬同仁名單不顯示表頭（卡片）' % vw)
                check(sp.locator('[data-role="rows"] [data-act]').count() == 0, '⑥%d 寬名單卡片上沒有動作按鈕（點卡片才開面板）' % vw)
                for act in ('confirm', 'reject'):
                    check(sp.locator('[data-role="pending-item"][data-emp="DZY060"] [data-act="%s"]' % act).is_visible(), '⑥%d 寬黃色待確認卡直接看得到 %s' % (vw, act))
                ob = sp.locator('#stf-other').bounding_box()
                check(sp.locator('#stf-other').is_visible() and ob['x'] >= 0 and ob['x'] + ob['width'] <= vw, '⑥%d 寬「其他篩選」叫得出來且在畫面內' % vw)
                sp.select_option('#stf-other', 'flags')
                sp.wait_for_selector('[data-role="filter-chip"]', timeout=5000)
                sp.select_option('#stf-other', '')
                check(sp.locator('#stf-q').get_attribute('placeholder') == ('搜尋同仁' if vw <= 420 else '搜尋（姓名、編號、手機）'), '⑥%d 寬搜尋框提示字' % vw)
                measure(sp, '⑥ #/staff/list %d 寬' % vw) if vw == W else check(sp.evaluate('document.documentElement.scrollWidth') <= 320, '⑥320 寬 scrollWidth ≤320')
                sp.screenshot(path=os.path.join(SHOTS, 't12_staff_list_%d.png' % vw), full_page=True)
                sp.locator('[data-role="rows"] tr[data-row="DZY060"] td.c-name').click()
                sp.wait_for_selector('[data-role="panel"][data-open="1"]')
                box = sp.locator('[data-role="panel"][data-open="1"]').bounding_box()
                check(box['x'] <= 1 and box['width'] >= vw - 2 and box['y'] <= 1, '⑥%d 寬資料面板全螢幕（x=%.0f w=%.0f）' % (vw, box['x'], box['width']))
                for grp in ('common', 'account', 'danger'):
                    check(sp.locator('[data-role="grp-%s"]' % grp).count() == 1, '⑥%d 寬面板有「%s」組' % (vw, grp))
                n_all, n_out = sp.evaluate("(()=>{const v=[...document.querySelectorAll('[data-role=panel] button')].filter(b=>b.offsetParent!==null);return [v.length,v.filter(b=>{const r=b.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length]})()")
                check(n_all >= 8 and n_out == 0, '⑥%d 寬面板按鈕都在畫面內不用滑：%d 顆可見、%d 顆超出' % (vw, n_all, n_out))
                for act in ('confirm', 'reject', 'edit', 'unlock', 'unclaim', 'line', 'leave', 'disable'):
                    check(sp.locator('[data-role="panel"] [data-act="%s"][data-emp="DZY060"]' % act).count() == 1, '⑥%d 寬面板看得到 %s' % (vw, act))
                check(sp.evaluate('document.documentElement.scrollWidth') <= vw, '⑥%d 寬面板開著沒有橫向捲動' % vw)
                sp.screenshot(path=os.path.join(SHOTS, 't12_staff_panel_%d.png' % vw), full_page=False)
                sp.locator('[data-role="panel"] button.stf-back').click()
                check(sp.locator('[data-role="panel"][data-open="1"]').count() == 0, '⑥%d 寬按「返回」關閉面板' % vw)
                # 還沒開通的人：面板有「改資料」（沒有確認／撤回認領），對話框只有組織欄＋說明，在這個寬度放得下
                sp.locator('[data-role="rows"] tr[data-row="DZY065"] td.c-name').click()
                sp.wait_for_selector('[data-role="panel"][data-open="1"]')
                check(sp.locator('[data-role="panel"] [data-act="edit"][data-emp="DZY065"]').count() == 1 and sp.locator('[data-role="panel"] [data-act="confirm"][data-emp="DZY065"]').count() == 0, '⑥%d 寬還沒開通的人面板有「改資料」、沒有「確認」' % vw)
                sp.locator('[data-role="panel"] [data-act="edit"][data-emp="DZY065"]').click()
                sp.wait_for_selector('.dialog', timeout=5000)
                dbox = sp.locator('.dialog').first.bounding_box()
                check(dbox['x'] >= 0 and dbox['x'] + dbox['width'] <= vw + 1, '⑥%d 寬未開通「改資料」對話框在畫面內（x=%.0f w=%.0f）' % (vw, dbox['x'], dbox['width']))
                check('這位同仁還沒開通' in sp.locator('.dialog').first.inner_text() and sp.locator('.dialog #ed-name').count() == 0 and sp.locator('.dialog #ed-phone').count() == 0 and sp.locator('.dialog #ed-unit').count() == 1, '⑥%d 寬未開通「改資料」只有組織欄與說明（沒有姓名、手機）' % vw)
                check(sp.evaluate('document.documentElement.scrollWidth') <= vw, '⑥%d 寬未開通「改資料」對話框開著沒有橫向捲動' % vw)
                sp.screenshot(path=os.path.join(SHOTS, 't12_staff_unclaimed_edit_%d.png' % vw), full_page=False)
                check(sp.locator('.dialog [data-role="unclaimed-clock-hint"]').count() == 0, '⑥%d 寬沒有打卡對照的未開通同仁不顯示打卡帳號提醒' % vw)
                sp.locator('.dialog button', has_text='取消').first.dispatch_event('click')
                sp.wait_for_selector('.dialog', state='detached', timeout=5000)
                sp.locator('[data-role="panel"] button.stf-back').click()
                # 還沒開通但已有打卡對照：多一句提醒（2026-12-28），長句在這個寬度要換行、不撐破對話框
                sp.locator('[data-role="rows"] tr[data-row="DZY066"] td.c-name').click()
                sp.wait_for_selector('[data-role="panel"][data-open="1"]')
                sp.locator('[data-role="panel"] [data-act="edit"][data-emp="DZY066"]').click()
                sp.wait_for_selector('.dialog', timeout=5000)
                hint = sp.locator('.dialog [data-role="unclaimed-clock-hint"]')
                check(hint.count() == 1 and hint.is_visible() and hint.inner_text().strip() == '他已經有打卡帳號；改到另一家有打卡的單位，打卡主店會跟著換過去（那家還沒有他的帳號就新開一個），原本那個改成支援。', '⑥%d 寬有打卡對照的未開通「改資料」顯示打卡帳號提醒' % vw)
                dbox = sp.locator('.dialog').first.bounding_box()
                hbox = hint.bounding_box()
                check(dbox['x'] >= 0 and dbox['x'] + dbox['width'] <= vw + 1 and hbox['x'] >= dbox['x'] and hbox['x'] + hbox['width'] <= dbox['x'] + dbox['width'] + 1,
                      '⑥%d 寬打卡帳號提醒在對話框內（提醒 x=%.0f w=%.0f；對話框 x=%.0f w=%.0f）' % (vw, hbox['x'], hbox['width'], dbox['x'], dbox['width']))
                check(sp.evaluate("(()=>{const d=document.querySelector('.dialog');return [d,...d.querySelectorAll('*')].filter(e=>e.tagName!=='SELECT'&&e.tagName!=='INPUT'&&e.clientWidth>0&&e.scrollWidth>e.clientWidth+1).length})()") == 0
                      and sp.evaluate('document.documentElement.scrollWidth') <= vw, '⑥%d 寬有提醒的對話框沒有橫向捲動' % vw)
                sp.screenshot(path=os.path.join(SHOTS, 't12_staff_unclaimed_clock_%d.png' % vw), full_page=False)
                sp.locator('.dialog button', has_text='取消').first.dispatch_event('click')
                sp.wait_for_selector('.dialog', state='detached', timeout=5000)
                sp.locator('[data-role="panel"] button.stf-back').click()
            dsk = browser.new_context(viewport={'width': 1384, 'height': 900}).new_page()
            mock.install(dsk)
            dsk.goto(base + '/index.html')
            dsk.fill('#login-username', 'admin'); dsk.fill('#login-password', USERS['admin']['password'])
            dsk.click('[data-role="submit"]')
            dsk.wait_for_selector('[data-role="module-card"]', state='attached', timeout=10000)
            dsk.goto(base + '/index.html#/staff/list')
            dsk.wait_for_selector('[data-role="pending-item"][data-emp="DZY060"]', timeout=10000)
            check(dsk.evaluate("getComputedStyle(document.querySelector('.stf-table thead')).display") != 'none'
                  and dsk.locator('[data-role="rows"] [data-act]').count() == 0
                  and dsk.locator('[data-role="rows"] .stf-dots').count() == dsk.locator('[data-role="rows"] tr[data-row]').count() >= 10,
                  '⑥桌機 1384 維持表格：有表頭、每列只有一個「⋯」、沒有動作按鈕')
            check(dsk.evaluate('document.documentElement.scrollWidth') <= 1384, '⑥桌機 1384 沒有橫向捲動')
            dsk.locator('[data-role="rows"] .stf-dots').first.click()
            dsk.wait_for_selector('[data-role="panel"][data-open="1"]')
            pb = dsk.locator('[data-role="panel"]').bounding_box()
            check(abs(pb['width'] - 360) <= 1, '⑥桌機 1384 資料面板寬 360px（%.0f）' % pb['width'])
            check(dsk.evaluate('document.documentElement.scrollWidth') <= 1384, '⑥桌機面板開著沒有橫向捲動')
            dsk.context.close()

            # ⑦（2026-12-03）店長「我的單位」：帳號標籤、統計列、只看未開通；375／320 寬都不橫向捲動
            for vw in (W, 320):
                tp = lead if vw == W else page_for('DZY010', 'e2e-lead-pw-10')
                if vw != W:
                    tp.set_viewport_size({'width': 320, 'height': 800})
                tp.goto(base + '/index.html#/me/team')
                # 2026-12-22 改版：上面是帶數字的標籤（在職／還沒開通／已離職），狀態只標不正常的；「本單位 N 位未開通」說明在點「還沒開通」標籤後出現
                tp.wait_for_selector('[data-role="team-seg"]', timeout=10000)
                check('還沒開通 3' in tp.inner_text('[data-role="team-seg"]'), '⑦%d 寬「還沒開通」標籤帶數字 3：%s' % (vw, tp.inner_text('[data-role="team-seg"]').replace('\n', ' ')))
                tags = tp.locator('[data-role="acct-tag"]')
                check(tags.count() == 3 and tags.filter(has_text='已開通').count() == 0 and '已開通' not in tp.inner_text('[data-role="team-rows"]'), '⑦%d 寬只有 3 位不正常的有狀態標籤、已開通的不寫（%d）' % (vw, tags.count()))
                if vw == W:
                    measure(tp, '⑦ #/me/team 全部')
                else:
                    check(tp.evaluate('document.documentElement.scrollWidth') <= 320, '⑦320 寬 scrollWidth ≤320')
                tp.click('[data-seg="unopened"]')
                tp.wait_for_selector('[data-role="unopened-bar"]', timeout=10000)
                txt = tp.inner_text('[data-role="unopened-count"]')
                check('本單位 3 位未開通' in txt and '未開通 1・待確認 1・已退回 1' in txt, '⑦%d 寬統計列：%s' % (vw, txt.replace('\n', ' ')))
                check(tp.locator('[data-role="team-row"]').count() == 3 and tp.locator('[data-seg="unopened"]').get_attribute('aria-pressed') == 'true', '⑦%d 寬點「還沒開通」→ 剩 3 位、標籤按下' % vw)
                if vw == W:
                    measure(tp, '⑦ #/me/team 只看未開通')
                else:
                    check(tp.evaluate('document.documentElement.scrollWidth') <= 320, '⑦320 寬只看未開通 scrollWidth ≤320')
                tp.screenshot(path=os.path.join(SHOTS, 't12_me_team_%d.png' % vw), full_page=True)

            # ④ 登入前畫面：輸入框字級（手機 ≥16px、桌機 15px）與表單位置
            for hero_seed in (0.1, 0.5, 0.9):  # 隨機挑照片的三張都測
                for route, label in (('', '登入'), ('#/claim', '#/claim'), ('#/forgot', '#/forgot')):
                    for (vw, vh) in ((375, 812), (375, 667)):
                        pg = browser.new_context(viewport={'width': vw, 'height': vh}).new_page()
                        mock.install(pg)
                        pg.add_init_script('Math.random=()=>%s' % hero_seed)
                        pg.goto(base + '/index.html' + route)
                        pg.wait_for_selector('.input', timeout=10000)
                        sizes = pg.evaluate("[...document.querySelectorAll('input,select,textarea')].filter(e=>e.type!=='hidden'&&e.type!=='checkbox').map(e=>parseFloat(getComputedStyle(e).fontSize))")
                        check(sizes and min(sizes) >= 16, '④%s %dx%d（照片%s）輸入框字級 ≥16：%s' % (label, vw, vh, hero_seed, sizes))
                        sw, bad = overflow(pg)
                        check(sw <= W, '④%s %dx%d 無橫向捲動：%d %s' % (label, vw, vh, sw, bad))
                        top = pg.evaluate("document.querySelector('.input').getBoundingClientRect().top")
                        if route == '#/claim' and vh == 812:
                            check(top < 450, '④#/claim 375x812（照片%s）輸入框頂端 %.0f < 450' % (hero_seed, top))
                        # 按鈕要在可捲動範圍內，且捲到底看得到
                        btn_ok = pg.evaluate("(()=>{const b=document.querySelector('[data-role=submit]')||document.querySelector('.login-card button');b.scrollIntoView();const r=b.getBoundingClientRect();return r.bottom<=innerHeight&&r.top>=0})()")
                        check(btn_ok, '④%s %dx%d 按鈕完整可見' % (label, vw, vh))
                        pg.context.close()
            desk = browser.new_context(viewport={'width': 1280, 'height': 800}).new_page()
            mock.install(desk)
            desk.goto(base + '/index.html')
            desk.wait_for_selector('.input', timeout=10000)
            dsizes = desk.evaluate("[...document.querySelectorAll('input,select,textarea')].filter(e=>e.type!=='hidden').map(e=>getComputedStyle(e).fontSize)")
            # 2026-12-23 主管同意由 15px 改 16px（交辦要求輸入框 ≥16px）；這裡量的是預設的新外觀（沒帶 ?ui=old）
            check(dsizes and all(x == '16px' for x in dsizes), '④桌機 1280 登入頁輸入框 16px：%s' % dsizes)
            # 登入後的輸入框（同仁名單搜尋等）手機也要 ≥16px
            for pgx, nm in ((adm, '管理者 #/staff'),):
                pgx.goto(base + '/index.html#/staff/list')   # 手機的 #/staff 是圖示頁（2026-12-23），量那一頁要寫到分頁
                pgx.wait_for_selector('[data-role="view-content"]', state='attached', timeout=10000)
                pgx.wait_for_timeout(500)
                s2 = pgx.evaluate("[...document.querySelectorAll('input,select,textarea')].filter(e=>e.type!=='hidden'&&e.type!=='checkbox'&&e.offsetParent!==null).map(e=>parseFloat(getComputedStyle(e).fontSize))")
                check(s2 and all(x >= 16 for x in s2), '④登入後 %s 375 寬輸入框字級 ≥16：%s' % (nm, s2))

            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
